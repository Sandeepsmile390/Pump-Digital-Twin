/* Converts one validated sample evaluation into either an asset alert, a
   sensor-quality alert, or no alert. Raw rejected channels never become an
   inferred physical fault. */
(function (root) {
  'use strict';

  var FAULT_ACTIONS = {
    dead_head: {
      title: 'Dead-head / blocked discharge', severity: 'CRITICAL',
      suggestion: 'Verify the discharge path and valve position; reduce load and follow the site restart procedure.'
    },
    bearing_overheat: {
      title: 'Bearing overheat', severity: 'CRITICAL',
      suggestion: 'Reduce load or stop the pump if operating limits are exceeded; inspect lubrication, alignment, and bearing condition.'
    },
    mechanical_unbalance: {
      title: 'Severe vibration / mechanical unbalance', severity: 'CRITICAL',
      suggestion: 'Reduce load and inspect shaft alignment, coupling, impeller balance, and bearing condition.'
    },
    bearing_wear: {
      title: 'Bearing wear / race damage', severity: 'FAULT',
      suggestion: 'Inspect bearing lubrication, shaft alignment, and vibration spectrum before scheduling repair.'
    },
    motor_overload: {
      title: 'Motor overload / thermal stress', severity: 'FAULT',
      suggestion: 'Check phase currents, supply voltage, cooling, and process load against the motor nameplate.'
    },
    impeller_degradation: {
      title: 'Impeller / hydraulic degradation', severity: 'WARNING',
      suggestion: 'Compare the measured operating point with the pump curve and inspect the impeller and wear clearances.'
    },
    suction_starved: {
      title: 'Suction restriction / cavitation-like condition', severity: 'CRITICAL',
      suggestion: 'Check the suction strainer, inlet valve, source level, and NPSH conditions before continuing at high load.'
    },
    sensor_stuck: {
      title: 'Sensor quality fault: stuck channel', severity: 'WARNING',
      suggestion: 'Verify the affected sensor, wiring, and timestamps; do not treat this reading as an asset failure.'
    },
    sensor_spike: {
      title: 'Sensor quality fault: implausible spike', severity: 'WARNING',
      suggestion: 'Check sensor wiring and calibration, then confirm the reading against an independent measurement.'
    },
    sensor_fault: {
      title: 'Sensor quality fault', severity: 'WARNING',
      suggestion: 'Verify sensor health, calibration, units, and timestamps before interpreting asset condition.'
    }
  };

  function cleanTag(value) {
    return String(value || '').trim().toLowerCase().replace(/[\s-]+/g, '_');
  }

  function evaluate(input) {
    input = input || {};
    var rec = input.record || {};
    var quality = input.quality || {};
    var derived = input.derived || {};
    var diagnosis = input.diagnosis || null;
    var flags = Array.isArray(quality.flags) ? quality.flags.filter(function (f) { return f && f !== 'ok'; }) : [];
    var tag = cleanTag(rec.event_tag);
    var asset = String(rec.asset_id || 'SIM-PUMP-01');

    // A discrete trip signal is an independent protection state, even if a
    // separate analogue channel is under quarantine.
    if (rec.tripped === true) {
      return {
        type: 'asset', faultCode: 'trip', severity: 'TRIPPED',
        title: 'Pump trip: ' + String(rec.trip_reason || 'protection active'),
        suggestion: 'Keep the pump stopped; inspect the reported trip cause and follow the site restart procedure.',
        signature: asset + ':trip:TRIPPED'
      };
    }

    var sensorTag = tag === 'sensor_stuck' || tag === 'sensor_spike' || tag === 'sensor_fault';
    var qualityRejected = quality.ok === false || flags.length > 0;
    if (sensorTag || qualityRejected) {
      var sensorCode = sensorTag ? tag
        : (flags.indexOf('stuck') >= 0 ? 'sensor_stuck'
          : (flags.indexOf('implausible') >= 0 || flags.indexOf('out_of_range') >= 0 || flags.indexOf('noisy') >= 0
            ? 'sensor_spike' : 'sensor_fault'));
      var sensorAction = FAULT_ACTIONS[sensorCode];
      var flagKey = flags.slice().sort().join('+') || tag || 'quality';
      return {
        type: 'sensor', faultCode: sensorCode, severity: 'WARNING',
        title: sensorAction.title,
        suggestion: sensorAction.suggestion,
        signature: asset + ':sensor:' + flagKey + ':WARNING'
      };
    }

    var dx = diagnosis && diagnosis[0] ? diagnosis[0] : null;
    var dxTag = dx ? cleanTag(dx.id) : '';
    var faultCode = '';
    var flow = rec.flow_m3h;
    var rpm = rec.speed_rpm;
    var bearingTemp = rec.bearing_temp_c;
    var vibration = rec.vibration_mms;
    var motorTemp = rec.motor_temp_c;
    var current = rec.motor_current_a;
    var ratedCurrent = rec.rated_current_a;
    if (typeof flow === 'number' && flow <= 0.05 && typeof rpm === 'number' && rpm > 300) faultCode = 'dead_head';
    else if (typeof bearingTemp === 'number' && bearingTemp >= 95) faultCode = 'bearing_overheat';
    else if (typeof vibration === 'number' && vibration >= 11) faultCode = 'mechanical_unbalance';
    else if (typeof motorTemp === 'number' && motorTemp >= 110) faultCode = 'motor_overload';
    else if (typeof current === 'number' && typeof ratedCurrent === 'number' && ratedCurrent > 0 && current > ratedCurrent * 1.15) faultCode = 'motor_overload';
    else if (FAULT_ACTIONS[tag]) faultCode = tag;
    else if (FAULT_ACTIONS[dxTag]) faultCode = dxTag;
    var faultAction = faultCode ? FAULT_ACTIONS[faultCode] : null;
    var hasNpshMargin = typeof derived.npshMarginBar === 'number' && isFinite(derived.npshMarginBar);
    // A source cavitation flag is advisory; when a calculated margin is
    // available, suppress contradictory cavitation alerts above 0.15 bar.
    var cavitation = (hasNpshMargin && derived.npshMarginBar <= 0.15) ||
      (derived.isCavitating === true && !hasNpshMargin);
    var engineAlarm = !!input.engineAlarm;
    if (!cavitation && !faultAction && !engineAlarm) return { type: 'none' };

    var severity = cavitation || input.stage === 'severe' || (faultAction && faultAction.severity === 'CRITICAL') ? 'CRITICAL'
      : (input.stage === 'moderate' || (faultAction && faultAction.severity === 'FAULT') ? 'FAULT'
        : (faultAction ? faultAction.severity : 'WARNING'));
    var title = cavitation ? 'Cavitation / low NPSH margin'
      : (faultAction ? faultAction.title : (dx ? dx.label : 'Pump anomaly detected'));
    var suggestion = dx && Array.isArray(dx.checks) && dx.checks.length ? dx.checks[0]
      : (faultAction ? faultAction.suggestion : 'Review the supporting channels and verify the operating condition before taking action.');
    return {
      type: 'asset', faultCode: faultCode || (cavitation ? 'cavitation' : (dxTag || 'anomaly')),
      severity: severity,
      title: title,
      suggestion: suggestion,
      signature: asset + ':' + (faultCode || (cavitation ? 'cavitation' : (dxTag || 'anomaly'))) + ':' + severity
    };
  }

  var api = { evaluate: evaluate, FAULT_ACTIONS: FAULT_ACTIONS };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.PumpAlertPolicy = api;
})(this);
