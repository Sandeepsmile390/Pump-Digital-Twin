/* ============================================
   PumpTwin Canonical Telemetry & State Contracts
   Defines the single source of truth for one deterministic scenario
   ============================================ */

'use strict';

// ============================================
// 1. Canonical Telemetry Record (Inference Input)
//    - Observable only - no fault labels, no degradation truth
//    - Always in engineering units
//    - sensor_quality may contain flags from quality gate
// ============================================
function createCanonicalRecord(opts) {
  opts = opts || {};
  var baseDate = Date.UTC(2026, 11, 22, 9, 0, 0);
  
  // Mode schedule (from telemetry-sim.js)
  var modeSchedule = [
    { at: 0,   mode: 'normal' },
    { at: 110, mode: 'high_demand' },
    { at: 210, mode: 'normal' },
    { at: 300, mode: 'low_flow' },
    { at: 360, mode: 'normal' },
    { at: 430, mode: 'high_demand' }
  ];
  
  function modeAt(step) {
    var m = modeSchedule[0].mode;
    for (var k = 0; k < modeSchedule.length; k++) if (step >= modeSchedule[k].at) m = modeSchedule[k].mode;
    return m;
  }
  
  var step = opts.step || 0;
  var mode = modeAt(step);
  
  // Base operating point per mode (from telemetry-sim.js)
  var modeDefaults = {
    normal:      { spd: 0.62, flow: 52, valve: 78 },
    high_demand: { spd: 0.88, flow: 74, valve: 96 },
    low_flow:    { spd: 0.42, flow: 31, valve: 44 },
    off:         { spd: 0.0,  flow: 0,  valve: 20 },
    maintenance: { spd: 0.0,  flow: 0,  valve: 0 }
  }[mode] || modeDefaults.normal;
  
  // Wear progress (from evaluate.js truth)
  var faultStart = opts.faultStart || 150;
  var wear = 0;
  if (step > faultStart) wear = Math.min(1, (step - faultStart) / 250);
  
  // Ambient noise (gaussian)
  var rnd = opts.rnd || (function() {
    // Simple lcg for deterministic noise
    var seed = (opts.seed || 42) * 1000 + step;
    seed = (seed * 63689 + 143) % 1000000000;
    return (seed - 500000) / 1000000;  // -0.5..0.5 approx
  })();
  
  var ambient = 22 + rnd * 0.06;
  ambient = Math.max(14, Math.min(34, ambient));
  
  // RPM from speed fraction
  var rpm = modeDefaults.spd * 2900;
  
  // Flow with wear degradation
  var flow = modeDefaults.flow * (1 - wear * 0.10) + (rnd * 0.7);
  
  // Suction pressure
  var speedFrac = modeDefaults.spd;
  var suction = 150 + speedFrac * 40 + rnd * 1.6;
  
  // Head and discharge (from physics)
  var headKpa = (250 + 400 * speedFrac * speedFrac * (modeDefaults.valve / 100)) * (1 - wear * 0.06);
  var discharge = suction + headKpa + rnd * 2.2;
  
  // Vibration with wear
  var vib = 1.5 + speedFrac * 1.7 + wear * wear * 9.5 + Math.abs(rnd) * 0.16;
  
  // Bearing temperature
  var bearingT = 44 + speedFrac * 15 + (ambient - 22) * 0.25 + wear * 30 + rnd * 0.5;
  
  // Motor temperature
  var motorT = 56 + speedFrac * 22 + (ambient - 22) * 0.2 + wear * 7 + rnd * 0.5;
  
  // Motor current
  var current = (30 + speedFrac * 62) * (1 + wear * 0.09) + rnd * 0.6;
  
  // Voltage (mostly constant)
  var voltage = 404 + rnd * 1.4;
  
  // Valve position
  var valvePct = modeDefaults.valve;
  
  // Sensor quality flags - may include injected issues for evaluation
  var sensorQuality = ['ok'];
  if (opts.injectQuality) {
    if (step === 96) sensorQuality = ['stale'];
    if (step >= 240 && step < 252) sensorQuality = ['stuck'];
    if (step === 318) sensorQuality = ['missing'];
    if (step === 402) { 
      sensorQuality = ['out_of_range']; 
      discharge = 999;  // injected
    }
    if (step === 355) { 
      sensorQuality = ['noisy']; 
      discharge = discharge + 95;  // injected
    }
  }
  
  // Derived: differential pressure
  var diffPressure = discharge - suction;
  
  return {
    // Canonical fields (observation-only, no truth)
    timestamp: new Date(baseDate + step * 60000).toISOString(),
    asset_id: 'PUMP-A1',
    scenario_seed: opts.seed || 42,
    model_version: 'PumpTwin v1.0-enhanced',
    
    // Operating context
    operating_mode: mode,
    
    // Core telemetry (observations only)
    flow_m3h: Number(flow.toFixed(2)),
    suction_kpa: Number(suction.toFixed(1)),
    discharge_kpa: Number(discharge.toFixed(1)),
    vibration_mms: Number(vib.toFixed(3)),
    bearing_temp_c: Number(bearingT.toFixed(2)),
    motor_temp_c: Number(motorT.toFixed(2)),
    motor_current_a: Number(current.toFixed(2)),
    voltage_v: Number(voltage.toFixed(1)),
    speed_rpm: Math.round(rpm),
    valve_pct: valvePct,
    ambient_temp_c: Number(ambient.toFixed(1)),
    run_hours: Number((18240 + step * STEP_MIN / 60).toFixed(2)),
    starts_count: 412 + (step === 115 || step === 437 ? 1 : 0),
    sensor_quality: sensorQuality,
    
    // Derived (computed, never silently assumed upstream)
    diff_pressure_kpa: Number(diffPressure.toFixed(1)),
    
    // Inference metadata (carried through pipeline)
    step_index: step,
    tHours: Number(((step * 1) / 60).toFixed(2)),  // elapsed hours
    
    // Quality gate output (from quality.js)
    quality_ok: sensorQuality.indexOf('ok') >= 0,
    quality_flags: sensorQuality,
    trust_weight: sensorQuality.indexOf('ok') >= 0 ? 1 : 0
  };
}

// ============================================
// 2. Twin State Snapshot (Engine Output)
//    - Carries timestamp, asset/scenario ID, operating mode, units
//    - Model version and scenario seed for reproducibility
//    - All inferred state (no ground truth)
// ============================================
function createTwinState(record, inferenceResult) {
  var maxAlarm = inferenceResult ? 
    (inferenceResult.detection ? 
      Object.keys(inferenceResult.detection.channels).reduce((max, ch) => {
        return Math.max(max, inferenceResult.detection.channels[ch].score || 0);
      }, 0) : 0) : 0;
  
  var topHypothesis = inferenceResult && inferenceResult.diagnosis &&
    inferenceResult.diagnosis.length > 0 ? 
    inferenceResult.diagnosis[0] : null;
  
  var rul = inferenceResult && inferenceResult.rul ? inferenceResult.rul : null;
  
  var whatIf = inferenceResult && inferenceResult.whatIf ? inferenceResult.whatIf : null;
  
  return {
    // Identification
    timestamp: record.timestamp,
    asset_id: record.asset_id,
    scenario_seed: record.scenario_seed,
    model_version: record.model_version,
    
    // Context
    operating_mode: record.operating_mode,
    tHours: record.tHours,
    step_index: record.step_index,
    
    // Quality state
    quality_ok: record.quality_ok,
    quality_flags: record.quality_flags,
    trust_weight: record.trust_weight,
    
    // Anomaly detection state
    any_anomaly: inferenceResult && inferenceResult.detection 
      ? inferenceResult.detection.anyAlarm : false,
    max_anomaly_score: maxAlarm,
    alarm_stage: maxAlarm >= 0.75 ? 'severe'
      : maxAlarm >= 0.5 ? 'moderate'
      : maxAlarm >= 0.25 ? 'early' : 'nominal',
    
    // Diagnosis (inferred, not ground truth)
    top_hypothesis: topHypothesis ? topHypothesis.id : null,
    top_confidence: topHypothesis ? topHypothesis.confidence : 0,
    all_hypotheses: inferenceResult && inferenceResult.diagnosis 
      ? inferenceResult.diagnosis.map(function(h) {
          return {
            id: h.id,
            label: h.label,
            component: h.component,
            score: h.score,
            rationale: h.rationale,
            confidence: h.confidence
          };
        }) : [],
    
    // Forecast (inferred, no measured RUL claimed)
    rul_hours: rul ? rul.overall : null,
    rul_confidence: rul ? rul.confidence : 0,
    rul_ruling_channel: rul ? rul.ruling : null,
    rul_reason: rul ? rul.reason : 'not-trending',
    
    // What-if scenarios (branches from this exact snapshot)
    what_if: whatIf ? {
      recommendation: whatIf.recommended || 'continue',
      score: whatIf.scenarios.reduce((a, b) => a.score < b.score ? a : b).score,
      scenarios: whatIf.scenarios.map(function(s) {
        return {
          id: s.id,
          label: s.label,
          projected_rul_hours: s.projectedRulHours,
          p_fail_24h: s.pFail24h,
          downtime_hours: s.downtimeHours,
          cost_units: s.costUnits,
          risk_after: s.riskAfter,
          summary: s.summary
        };
      })
    } : null,
    
    // Component-level twin state (from asset graph)
    component_conditions: inferenceResult && inferenceResult.graph ?
      (function() {
        var graph = inferenceResult.graph;
        var conditions = {};
        // The 6-component graph from graph.js
        var nodeIds = ['pump_assembly', 'hydraulic_path', 'bearing', 'motor', 'flow_path', 'sensors'];
        nodeIds.forEach(function(id) {
          if (graph[id]) {
            conditions[id] = {
              condition: graph[id].condition,     // 0..1, 1=healthy
              anomaly: graph[id].anomaly,        // 0..1 aggregated
              status: graph[id].status,          // 'healthy'|'degraded'|'fault'|'critical'
              evidence: (graph[id].evidence || []).map(function(e) {
                return { channel: e.channel, signal: e.signal, score: e.score };
              })
            };
          } else {
            conditions[id] = {
              condition: 1, anomaly: 0, status: 'healthy', evidence: []
            };
          }
        });
        return conditions;
      })() : {
      pump_assembly: { condition: 1, anomaly: 0, status: 'healthy', evidence: [] },
      hydraulic_path: { condition: 1, anomaly: 0, status: 'healthy', evidence: [] },
      bearing: { condition: 1, anomaly: 0, status: 'healthy', evidence: [] },
      motor: { condition: 1, anomaly: 0, status: 'healthy', evidence: [] },
      flow_path: { condition: 1, anomaly: 0, status: 'healthy', evidence: [] },
      sensors: { condition: 1, anomaly: 0, status: 'healthy', evidence: [] }
    }
  };
}

// ============================================
// 3. Deterministic What-if Branch
//    - Snapshots exact state, branches from one condition
//    - Identical inputs → identical outputs
// ============================================
function createWhatIfBranch(stateSnapshot, actionId) {
  // Evaluate what-if from the exact snapshot state
  var effectMap = {
    continue:   { rateMul: 1.00, reset: false, downtime: 0,   cost: 0,   risk: 1.00 },
    reduce_load:{ rateMul: 0.55, reset: false, downtime: 0,   cost: 0,   risk: 0.62 },
    inspect:    { rateMul: 0.85, reset: false, downtime: 2,   cost: 1,   risk: 0.70 },
    replace:    { rateMul: 0.05, reset: true,  downtime: 8,   cost: 5,   risk: 0.10 }
  };
  
  var effect = effectMap[actionId] || effectMap.continue;
  var rate = stateSnapshot.rul_hours > 0 
    ? (1 - stateSnapshot.component_conditions.bearing.condition) / stateRunnableRUL(stateSnapshot)
    : 0.004;
  
  var newRate = rate * effect.rateMul;
  var projectedRul = newRate > 1e-6 ? (1 - stateSnapshot.component_conditions.bearing.condition) / newRate : null;
  
  // Failure probability within 24h (exponential survival)
  var pFail24 = effect.reset ? 0.01 : 
    projectedRul !== null ? Math.min(0.99, 1 - Math.exp(-24 / Math.max(1, projectedRul))) : null;
  
  var riskAfter = Math.max(0.02, Math.min(1, effect.risk * (stateSnapshot.max_anomaly_score || 0.5)));
  
  var summary;
  if (effect.reset) {
    summary = 'Bearing replaced — degradation resets. ~' + effect.downtime + ' h downtime, new RUL roughly back to full life.';
  } else if (actionId === 'inspect') {
    summary = 'Confirms the true bearing condition in ~' + effect.downtime + ' h. Failure risk stays elevated until the inspection completes.';
  } else if (actionId === 'reduce_load') {
    summary = 'Load cut ~20% roughly halves the wear rate; projected RUL extends to about ' + 
      (projectedRul !== null ? projectedRul.toFixed(0) : '—') + ' h.';
  } else {
    summary = 'Wear continues at the current rate; projected time-to-limit ' + 
      (projectedRul !== null ? projectedRul.toFixed(0) : (stateSnapshot.rul_hours ? stateSnapshot.rul_hours.toFixed(0) : '—')) + ' h.';
  }
  
  var healthy = stateSnapshot.component_conditions.bearing.condition > 0.8 && 
                (stateSnapshot.rul_hours === null || stateSnapshot.rul_hours > 200);
  
  var scenarios = [
    { id: 'continue',   label: 'Continue operating',        note: 'No change to duty' },
    { id: 'reduce_load', label: 'Reduce load ~20%',         note: 'Throttle / lower speed' },
    { id: 'inspect',    label: 'Inspect at next shift',     note: 'Vibration / thermal check' },
    { id: 'replace',    label: 'Replace bearing',           note: 'Planned corrective work' }
  ];
  
  scenarios.forEach(function(s) {
    s.score = s.riskAfter + s.costUnits * 0.06 + s.downtimeHours / 200;
    if (healthy && s.id === 'replace') s.score += 0.5;
    if (healthy && s.id === 'inspect') s.score += 0.2;
  });
  
  var ranked = scenarios.slice().sort(function(a, b) { return a.score - b.score; });
  
  return {
    action_branch: actionId,
    snapshot_state: {
      rul_hours: stateSnapshot.rul_hours,
      condition: stateSnapshot.component_conditions.bearing.condition,
      anomaly: stateSnapshot.max_anomaly_score,
      mode: stateSnapshot.operating_mode
    },
    scenarios: scenarios,
    ranked: ranked,
    recommended: ranked[0] ? ranked[0].id : 'continue',
    note: 'SIMULATED projection — compare scenarios; operator decides.'
  };
}

// ============================================
// 4. RUL Helper (from state snapshot)
// ============================================
function stateRunnableRUL(state) {
  // Return the RUL hours from state, or default
  return state.rul_hours || 50;  // default 50h if not available
}

// ============================================
// 5. Scenario ID & Seed Management
// ============================================
var ScenarioManager = {
  // Current active scenario
  currentSeed: 42,
  currentScenario: 'seed-42-normal-wear',
  
  // Set scenario with seed (deterministic)
  setScenario: function(seed, faultStart, injectQuality) {
    this.currentSeed = seed;
    this.currentScenario = 'seed-' + seed + '-fault' + (faultStart || 150) + '-quality' + (injectQuality ? 'yes' : 'no');
    return this.currentScenario;
  },
  
  // Get canonical record for current scenario
  getRecord: function(step, opts) {
    return createCanonicalRecord({
      seed: this.currentSeed,
      step: step,
      faultStart: opts && opts.faultStart,
      injectQuality: opts && opts.injectQuality
    });
  },
  
  // Get twin state for current scenario at given step
  getTwinState: function(record, inferenceResult) {
    return createTwinState(record, inferenceResult);
  },
  
  // Create what-if branch from current state
  getWhatIfBranch: function(actionId) {
    // Would need actual state snapshot - placeholder
    return createWhatIfBranch({}, actionId);
  }
};

// Export contracts
module.exports = {
  createCanonicalRecord: createCanonicalRecord,
  createTwinState: createTwinState,
  createWhatIfBranch: createWhatIfBranch,
  stateRunnableRUL: stateRunnableRUL,
  ScenarioManager: ScenarioManager
};
