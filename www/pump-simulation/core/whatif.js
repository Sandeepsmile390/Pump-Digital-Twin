/* Fault-aware counterfactual operating scenarios for decision support.
   These deterministic forecasts are model-based illustrations, not calibrated
   failure probabilities or engineering guarantees. */
(function (root) {
  'use strict';

  var HORIZON_HOURS = 24;
  var REPAIR_BY_FAULT = {
    bearing_wear: { label: 'Replace bearing', note: 'Eight-hour planned bearing replacement', downtime: 8, cost: 5 },
    motor_overload: { label: 'Inspect & rewind motor', note: 'Eight-hour electrical isolation and motor service', downtime: 8, cost: 6 },
    impeller_degradation: { label: 'Overhaul impeller', note: 'Eight-hour impeller and wear-ring overhaul', downtime: 8, cost: 5 },
    suction_starved: { label: 'Clear suction line', note: 'Eight-hour strainer cleaning and suction valve check', downtime: 8, cost: 3 }
  };

  function buildActions(topHypothesis) {
    var repair = REPAIR_BY_FAULT[topHypothesis] || null;
    var finalAction = repair
      ? { id: 'replace', label: repair.label, note: repair.note, load: 1, wear: 0.05, downtime: repair.downtime, cost: repair.cost }
      : { id: 'confirm_fault', label: 'Confirm fault before repair',
          note: 'Root cause is not established; inspect the relevant channels before selecting a component repair.',
          load: 1, wear: 1, downtime: 2, cost: 1 };
    return [
      { id: 'continue', label: 'Continue operating', note: 'Keep current duty', load: 1, wear: 1, downtime: 0, cost: 0 },
      { id: 'reduce_load', label: 'Reduce load ~20%', note: 'Lower speed and hydraulic duty', load: 0.8, wear: 0.55, downtime: 0, cost: 0 },
      { id: 'inspect', label: 'Inspect at next shift', note: 'Two-hour inspection window', load: 1, wear: 1, downtime: 2, cost: 1 },
      finalAction
    ];
  }

  var ACTIONS = buildActions('bearing_wear');

  function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }
  function finite(v, fallback) { return typeof v === 'number' && isFinite(v) ? v : fallback; }

  function forecast(ctx, action) {
    var startWear = clamp(finite(ctx.wear, 1 - finite(ctx.condition, 1)), 0, 1);
    var rate = Math.max(0, finite(ctx.ratePerHour, 0.004));
    var startRisk = clamp(finite(ctx.risk, 0), 0, 1);
    var startFlow = Math.max(0, finite(ctx.flowM3h, 0));
    var startHead = Math.max(0, finite(ctx.diffPressureKpa, 0));
    var startCurrent = Math.max(0, finite(ctx.motorCurrentA, 0));
    var startBearingTemp = finite(ctx.bearingTempC, finite(ctx.ambientTempC, 22));
    var ambient = finite(ctx.ambientTempC, 22);
    var wearNow = startWear;
    var replaced = false;
    var operatingHours = 0;
    var trajectory = [];

    for (var hour = 0; hour <= HORIZON_HOURS; hour++) {
      var inMaintenance = hour < action.downtime;
      if (action.id === 'replace' && hour >= action.downtime && !replaced) {
        wearNow = 0;
        replaced = true;
      }
      var loadFactor = inMaintenance ? 0 : action.load;
      if (hour > 0 && !inMaintenance) {
        if (hour > action.downtime) {
          wearNow = Math.min(1, wearNow + rate * action.wear);
          operatingHours++;
        }
      }
      var wearGrowth = Math.max(0, wearNow - startWear);
      var flow = inMaintenance ? 0 : startFlow * loadFactor * Math.max(0.35, 1 - wearGrowth * 0.40);
      var head = inMaintenance ? 0 : startHead * loadFactor * loadFactor * Math.max(0.35, 1 - wearGrowth * 0.34);
      var current = inMaintenance ? 0 : startCurrent * loadFactor * loadFactor * (1 + wearGrowth * 0.12);
      var bearingTemp = inMaintenance ? ambient : ambient + (startBearingTemp - ambient) * (0.55 + 0.45 * loadFactor) + wearGrowth * 30;
      var residualRisk = action.id === 'replace' && replaced ? 0.06 : startRisk;
      var riskIndex = clamp(residualRisk * 0.45 + wearNow * 0.55, 0, 1);
      var effectiveRate = rate * action.wear;
      var remainingRul = effectiveRate > 1e-8 ? Math.max(0, 1 - wearNow) / effectiveRate : null;

      trajectory.push({
        hour: hour,
        mode: inMaintenance ? 'maintenance' : 'running',
        healthPct: Math.round((1 - wearNow) * 100),
        wearFraction: wearNow,
        riskIndex: riskIndex,
        flowM3h: flow,
        diffPressureKpa: head,
        motorCurrentA: current,
        bearingTempC: bearingTemp,
        rulHours: remainingRul
      });
    }

    var end = trajectory[trajectory.length - 1];
    return {
      trajectory: trajectory,
      projectedRulHours: end.rulHours,
      riskIndex24h: end.riskIndex,
      downtimeHours: action.downtime,
      operatingHours: operatingHours,
      outcome24h: {
        healthPct: end.healthPct,
        wearFraction: end.wearFraction,
        flowM3h: end.flowM3h,
        diffPressureKpa: end.diffPressureKpa,
        motorCurrentA: end.motorCurrentA,
        bearingTempC: end.bearingTempC
      }
    };
  }

  function evaluate(ctx) {
    ctx = ctx || {};
    var actions = buildActions(ctx.topHypothesis);
    var scenarios = actions.map(function (action) {
      var result = forecast(ctx, action);
      var o = result.outcome24h;
      var summary = '24 h forecast: health ' + o.healthPct + '%, flow ' + o.flowM3h.toFixed(1) +
        ' m³/h, differential pressure ' + o.diffPressureKpa.toFixed(0) + ' kPa.';
      if (action.id === 'replace') summary += ' Includes ' + action.downtime + ' h maintenance, then resets modeled wear.';
      else if (action.id === 'inspect') summary += ' Includes ' + action.downtime + ' h stopped for inspection; inspection does not assume a repair.';
      else if (action.id === 'confirm_fault') summary += ' Includes a two-hour inspection; no component replacement or wear reset is assumed.';
      else if (action.id === 'reduce_load') summary += ' Lower speed reduces modeled flow and head while slowing wear.';
      else summary += ' Current operating duty and modeled wear rate continue.';

      return {
        id: action.id, label: action.label, note: action.note,
        projectedRulHours: result.projectedRulHours,
        riskIndex24h: result.riskIndex24h,
        downtimeHours: result.downtimeHours,
        operatingHours: result.operatingHours,
        costUnits: action.cost,
        outcome24h: result.outcome24h,
        trajectory: result.trajectory,
        summary: summary
      };
    });

    var healthy = finite(ctx.condition, 1) > 0.8 && (ctx.rulHours === null || ctx.rulHours === undefined || ctx.rulHours > 200);
    scenarios.forEach(function (s) {
      s.score = s.riskIndex24h + s.costUnits * 0.06 + s.downtimeHours / 200;
      if (healthy && s.id === 'replace') s.score += 0.5;
      if (healthy && s.id === 'inspect') s.score += 0.2;
    });
    var ranked = scenarios.slice().sort(function (a, b) { return a.score - b.score; });
    return {
      horizonHours: HORIZON_HOURS,
      scenarios: scenarios,
      ranked: ranked,
      recommended: ranked[0] ? ranked[0].id : 'continue',
      note: 'SIMULATED counterfactual forecast — compare outcomes; operator decides.'
    };
  }

  function evaluateCustom(ctx, params) {
    ctx = ctx || {};
    params = params || {};
    var speedRatio = clamp(finite(params.speedPct, 100) / 100, 0.5, 1.2);
    var flowRatio = clamp(finite(params.flowPct, 100) / 100, 0.5, 1.2);
    var ambientOverride = clamp(finite(params.ambientTempC, finite(ctx.ambientTempC, 22)), 10, 55);
    var loadFactor = speedRatio;
    // Physical wear scaling: mechanical/hydraulic stress grows super-linearly with speed & flow duty.
    var wearFactor = clamp(Math.pow(speedRatio, 2) * (0.5 + 0.5 * flowRatio), 0.25, 2.5);
    var snap = {
      wear: finite(ctx.wear, 1 - finite(ctx.condition, 1)),
      condition: finite(ctx.condition, 1),
      ratePerHour: Math.max(0, finite(ctx.ratePerHour, 0.004)),
      risk: finite(ctx.risk, 0),
      flowM3h: Math.max(0, finite(ctx.flowM3h, 0)) * flowRatio,
      diffPressureKpa: Math.max(0, finite(ctx.diffPressureKpa, 0)),
      motorCurrentA: Math.max(0, finite(ctx.motorCurrentA, 0)),
      bearingTempC: finite(ctx.bearingTempC, ambientOverride),
      ambientTempC: ambientOverride
    };
    var customAction = {
      id: 'custom',
      label: 'Custom scenario',
      note: 'Model counterfactual at ' + Math.round(speedRatio * 100) + '% speed, ' +
            Math.round(flowRatio * 100) + '% flow duty, ' + Math.round(ambientOverride) + ' °C ambient.',
      load: loadFactor,
      wear: wearFactor,
      downtime: 0,
      cost: 0
    };
    var result = forecast(snap, customAction);
    result.params = {
      speedPct: Math.round(speedRatio * 100),
      flowPct: Math.round(flowRatio * 100),
      ambientTempC: Math.round(ambientOverride * 10) / 10
    };
    result.loadFactor = Math.round(loadFactor * 1000) / 1000;
    result.wearFactor = Math.round(wearFactor * 1000) / 1000;
    result.provenance = 'MODEL COUNTERFACTUAL';
    return result;
  }

  var W = {
    evaluate: evaluate,
    evaluateCustom: evaluateCustom,
    forecast: forecast,
    ACTIONS: ACTIONS,
    buildActions: buildActions,
    HORIZON_HOURS: HORIZON_HOURS
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = W;
  root.PumpWhatIf = W;
})(this);
