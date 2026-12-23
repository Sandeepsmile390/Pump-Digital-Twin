/* Deterministic telemetry simulator for controlled pump fault scenarios.
   Emits { records: [...], truth: [...] }.
   truth is NEVER merged into a record — it lives in a parallel array that the
   inference path does not read (brief §2, §5: no leakage). */
(function (root) {
  'use strict';

  function mulberry32(a) {
    return function () {
      a |= 0; a = a + 0x6D2B79F5 | 0;
      var t = Math.imul(a ^ a >>> 15, 1 | a);
      t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
      return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
  }
  function gauss(rnd) {
    var u = (rnd() + rnd() + rnd() + rnd() + rnd() + rnd() - 3);
    return u * 1.732;
  }
  function round(v, d) { var p = Math.pow(10, d); return Math.round(v * p) / p; }

  var STEPS = 480;
  var STEP_MIN = 1;

  function simulate(opts) {
    opts = opts || {};
    var seed = opts.seed === undefined ? 42 : opts.seed;
    var faultStart = opts.faultStart === undefined ? 150 : opts.faultStart;
    var faultDuration = opts.faultDuration === undefined ? 250 : opts.faultDuration;
    var faultType = opts.faultType || 'bearing_wear';
    var allowedFaults = ['none', 'bearing_wear', 'motor_overload', 'impeller_degradation', 'suction_starved'];
    if (allowedFaults.indexOf(faultType) === -1) throw new Error('Unknown fault type: ' + faultType);
    var dropouts = opts.sensorDropouts !== false;
    var rnd = mulberry32(seed);

    var schedule = opts.modeSchedule || [
      { at: 0,   mode: 'normal' },
      { at: 110, mode: 'high_demand' },
      { at: 210, mode: 'normal' },
      { at: 300, mode: 'low_flow' },
      { at: 360, mode: 'normal' },
      { at: 430, mode: 'high_demand' }
    ];
    function modeAt(i) {
      var m = schedule[0].mode;
      for (var k = 0; k < schedule.length; k++) if (i >= schedule[k].at) m = schedule[k].mode;
      return m;
    }

    var records = [], truth = [];
    var baseDate = Date.UTC(2026, 11, 22, 9, 0, 0);
    var runHours = 18240, starts = 412;
    var ambient = 22.0;
    var stuckVib = null;

    for (var i = 0; i < STEPS; i++) {
      var mode = modeAt(i);
      if (i === 115 || i === 437) starts += 1;

      var wear = 0;
      if (faultType !== 'none' && i > faultStart) wear = Math.min(1, (i - faultStart) / faultDuration);

      var m = {
        normal:      { spd: 0.62, flow: 52, valve: 78 },
        high_demand: { spd: 0.88, flow: 74, valve: 96 },
        low_flow:    { spd: 0.42, flow: 31, valve: 44 },
        off:         { spd: 0.0,  flow: 0,  valve: 20 },
        maintenance: { spd: 0.0,  flow: 0,  valve: 0 }
      }[mode] || { spd: 0.62, flow: 52, valve: 78 };

      ambient += (gauss(rnd) * 0.06);
      ambient = Math.max(14, Math.min(34, ambient));

      var stopped = (mode === 'off' || mode === 'maintenance');
      var rpm = stopped ? 0 : 2900 * m.spd;
      var speedFrac = m.spd;

      var bearingWear = faultType === 'bearing_wear' ? wear : 0;
      var flow = m.flow * (1 - bearingWear * 0.10) + gauss(rnd) * 0.7;
      var suction = 150 + speedFrac * 40 + gauss(rnd) * 1.6;
      var headKpa = (250 + 400 * m.spd * m.spd * (m.valve / 100)) * (1 - bearingWear * 0.06);
      var discharge = suction + headKpa + gauss(rnd) * 2.2;

      var vib = 1.5 + speedFrac * 1.7 + bearingWear * bearingWear * 9.5 + gauss(rnd) * 0.16;
      var bearingT = 44 + speedFrac * 15 + (ambient - 22) * 0.25 + bearingWear * 30 + gauss(rnd) * 0.5;
      var motorT = 56 + speedFrac * 22 + (ambient - 22) * 0.2 + bearingWear * 7 + gauss(rnd) * 0.5;
      var current = (30 + speedFrac * 62) * (1 + bearingWear * 0.09) + gauss(rnd) * 0.6;
      var voltage = 404 + gauss(rnd) * 1.4;

      // Fault signatures are intentionally distinct so diagnosis can be
      // evaluated against more than one bearing-only trajectory.
      if (faultType === 'motor_overload') {
        current += 45 * wear;
        motorT += 34 * wear;
        rpm *= 1 - 0.06 * wear;
        flow *= 1 - 0.04 * wear;
      } else if (faultType === 'impeller_degradation') {
        flow *= 1 - 0.40 * wear;
        headKpa *= 1 - 0.38 * wear;
        discharge = suction + headKpa + gauss(rnd) * 1.0;
        vib += 0.9 * wear;
      } else if (faultType === 'suction_starved') {
        suction -= 68 * wear;
        flow *= 1 - 0.35 * wear;
        headKpa *= 1 - 0.20 * wear;
        discharge = suction + headKpa + gauss(rnd) * 1.0;
        vib += 2.0 * wear;
        bearingT += 6 * wear;
      }

      if (stopped) {
        flow = 0; suction = 100 + gauss(rnd); discharge = suction + gauss(rnd);
        vib = 0.15 + Math.abs(gauss(rnd)) * 0.05;
        bearingT = 28 + (ambient - 22) * 0.3 + gauss(rnd) * 0.3;
        motorT = 30 + (ambient - 22) * 0.4 + gauss(rnd) * 0.4;
        current = 0; rpm = 0;
      }

      var rec = {
        timestamp: new Date(baseDate + i * STEP_MIN * 60000 + (dropouts && i >= 96 ? 4 * 60000 : 0)).toISOString(),
        asset_id: 'PUMP-A1',
        operating_mode: mode,
        flow_m3h: round(flow, 2),
        suction_kpa: round(suction, 1),
        discharge_kpa: round(discharge, 1),
        vibration_mms: round(vib, 3),
        bearing_temp_c: round(bearingT, 2),
        motor_temp_c: round(motorT, 2),
        motor_current_a: round(current, 2),
        voltage_v: round(voltage, 1),
        speed_rpm: Math.round(rpm),
        valve_pct: m.valve,
        ambient_temp_c: round(ambient, 1),
        run_hours: round(runHours + i * (STEP_MIN / 60), 2),
        starts_count: starts,
        sensor_quality: ['ok']
      };

      var injected = 'ok';
      if (dropouts) {
        if (i === 96) {
          rec.sensor_quality = ['stale'];
          rec.vibration_mms = records[95].vibration_mms;
          rec.bearing_temp_c = records[95].bearing_temp_c;
          injected = 'stale';
        }
        if (i >= 240 && i < 252) {
          if (stuckVib === null) stuckVib = rec.vibration_mms;
          rec.vibration_mms = stuckVib;
          rec.sensor_quality = ['stuck'];
          injected = 'stuck';
        } else { stuckVib = null; }
        if (i === 318) { rec.sensor_quality = ['missing']; delete rec.motor_current_a; injected = 'missing'; }
        if (i === 402) { rec.bearing_temp_c = 999; rec.sensor_quality = ['out_of_range']; injected = 'out_of_range'; }
        if (i === 355) { rec.sensor_quality = ['noisy']; rec.discharge_kpa = rec.discharge_kpa + 550; injected = 'noisy'; }
      }

      truth.push({
        step: i, timestamp: rec.timestamp,
        fault_type: wear > 0 ? faultType : 'none',
        fault_start_step: faultStart,
        wear_fraction: round(wear, 4),
        health_stage: wear === 0 ? 'healthy' : wear < 0.35 ? 'early' : wear < 0.7 ? 'moderate' : 'severe',
        injected_quality: injected
      });

      records.push(rec);
    }

    return { records: records, truth: truth };
  }

  var Sim = {
    simulate: simulate,
    STEPS: STEPS,
    STEP_MIN: STEP_MIN,
    FAULT_TYPES: ['bearing_wear', 'motor_overload', 'impeller_degradation', 'suction_starved'],
    healthyBaseline: function (seed) { return simulate({ seed: seed || 7, faultType: 'none', faultStart: 99999, sensorDropouts: false }); }
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = Sim;
  root.TelemetrySim = Sim;
})(this);
