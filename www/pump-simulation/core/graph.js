/* Asset graph: the pump is a small graph of components, not one opaque score.
   Each node carries its own state, evidence and condition estimate (brief §4). */
(function (root) {
  'use strict';

  var NODES = [
    { id: 'pump_assembly', label: 'Pump assembly',      role: 'Whole-unit integrity and duty match' },
    { id: 'hydraulic_path', label: 'Hydraulic path / impeller', role: 'Flow, head, efficiency' },
    { id: 'bearing',       label: 'Bearing subsystem',  role: 'Vibration and bearing heat' },
    { id: 'motor',         label: 'Electric motor',     role: 'Current, winding temperature, load' },
    { id: 'flow_path',     label: 'Suction & discharge', role: 'Inlet condition, discharge pressure, valve' },
    { id: 'sensors',       label: 'Sensors & data quality', role: 'Measurement trustworthiness' }
  ];

  // Map each telemetry channel to the component that owns its evidence.
  var CHANNEL_OWNER = {
    vibration_mms: 'bearing',
    bearing_temp_c: 'bearing',
    motor_temp_c: 'motor',
    motor_current_a: 'motor',
    voltage_v: 'motor',
    flow_m3h: 'hydraulic_path',
    speed_rpm: 'hydraulic_path',
    suction_kpa: 'flow_path',
    discharge_kpa: 'flow_path',
    valve_pct: 'flow_path',
    ambient_temp_c: 'sensors',
    run_hours: 'pump_assembly',
    starts_count: 'pump_assembly'
  };

  function create() {
    var state = {};
    NODES.forEach(function (n) {
      state[n.id] = {
        id: n.id, label: n.label, role: n.role,
        condition: 1.0,          // 0..1, 1 = healthy
        anomaly: 0,              // 0..1 aggregated anomaly for this component
        evidence: [],            // list of {channel, signal, score}
        status: 'healthy',
        lastUpdated: null
      };
    });
    return state;
  }

  /** Fold per-channel anomaly scores into component nodes. */
  function apply(state, channelScores, ts) {
    // reset evidence each pass, then re-add
    NODES.forEach(function (n) {
      state[n.id].evidence = [];
      state[n.id].anomaly = 0;
    });

    for (var ch in channelScores) {
      var owner = CHANNEL_OWNER[ch];
      if (!owner || !state[owner]) continue;
      var s = channelScores[ch];              // { score, signal }
      if (s.score > 0.05) {
        state[owner].evidence.push({ channel: ch, signal: s.signal, score: s.score });
      }
      // component anomaly = strongest evidence, with a small contribution from others
      state[owner].anomaly = Math.max(state[owner].anomaly, s.score);
    }

    NODES.forEach(function (n) {
      var node = state[n.id];
      node.condition = Math.max(0, 1 - node.anomaly);
      node.status = node.anomaly >= 0.75 ? 'critical'
                  : node.anomaly >= 0.5  ? 'fault'
                  : node.anomaly >= 0.25 ? 'degraded'
                  : 'healthy';
      node.lastUpdated = ts;
    });
    return state;
  }

  /** Surface data-quality failures directly on the sensors node. */
  function applyQuality(state, quality, ts) {
    if (!state.sensors) return state;
    var flags = (quality && Array.isArray(quality.flags) ? quality.flags : ['ok'])
      .filter(function (f) { return f !== 'ok'; });
    if (!flags.length) return state;
    var sev = flags.indexOf('stuck') !== -1 || flags.indexOf('out_of_range') !== -1 || flags.indexOf('missing') !== -1
      ? 0.85 : 0.6;
    state.sensors.anomaly = Math.max(state.sensors.anomaly, sev);
    state.sensors.condition = Math.max(0, 1 - state.sensors.anomaly);
    state.sensors.status = state.sensors.anomaly >= 0.75 ? 'critical' : 'fault';
    state.sensors.evidence = flags.map(function (flag) {
      var fields = quality.details && quality.details[flag] ? ' (' + quality.details[flag].join(', ') + ')' : '';
      return { channel: flag + fields, signal: sev >= 0.75 ? 'high' : 'elevated', score: sev };
    });
    state.sensors.lastUpdated = ts;
    return state;
  }

  var Graph = { NODES: NODES, CHANNEL_OWNER: CHANNEL_OWNER, create: create, apply: apply, applyQuality: applyQuality };
  if (typeof module !== 'undefined' && module.exports) module.exports = Graph;
  root.PumpGraph = Graph;
})(this);