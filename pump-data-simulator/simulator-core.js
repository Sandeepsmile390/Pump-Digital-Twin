/* Standalone external synthetic telemetry generator for PumpTwin.
   Lives OUTSIDE D:\Digital Twin\www\pump-simulation runtime.
   Emits versioned schema_version "1.0" packets with provenance "EXTERNAL SIMULATOR".
   Generated values are synthetic demonstration data — NEVER real hardware readings. */
(function (root, factory) {
  'use strict';
  var api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.PumpDataSimulator = api;
})(typeof window !== 'undefined' ? window : this, function () {
  'use strict';

  var SCHEMA_VERSION = '1.0';
  var PROVENANCE = 'EXTERNAL SIMULATOR';

  var UNITS = {
    flow_m3h: 'm³/h',
    suction_kpa: 'kPa',
    discharge_kpa: 'kPa',
    vibration_mms: 'mm/s',
    bearing_temp_c: '°C',
    motor_temp_c: '°C',
    fluid_temp_c: '°C',
    motor_current_a: 'A',
    voltage_v: 'V',
    speed_rpm: 'rpm',
    valve_pct: '% open',
    ambient_temp_c: '°C',
    pressure_ref: 'gauge'
  };

  var PUMP_PROFILES = {
    centrifugal: { ratedRpm: 2900, flowNom: 52, suctionKpa: 155, dischargeKpa: 430, currentA: 64 },
    piston:      { ratedRpm: 480,  flowNom: 32, suctionKpa: 140, dischargeKpa: 640, currentA: 58 },
    gear:        { ratedRpm: 1150, flowNom: 38, suctionKpa: 135, dischargeKpa: 520, currentA: 54 }
  };

  var SCENARIOS = {
    normal_bep: {
      id: 'normal_bep',
      label: 'Normal BEP',
      description: 'Healthy operation near best efficiency point with mild sensor noise.',
      groundTruth: { fault: 'none', label: 'Normal / Healthy', explanation: 'Flow, pressure, vibration, bearing temperature, and NPSH margin remain within nominal bands.' }
    },
    dead_head: {
      id: 'dead_head',
      label: 'Dead-Head Shutoff',
      description: 'Discharge valve closed (0% open), flow drops to zero, shutoff head and heat rise.',
      groundTruth: { fault: 'dead_head', label: 'Dead-Head Shutoff', explanation: 'Valve is closed (0% open), flow is ~0 m³/h while shaft speed stays up, discharge pressure holds near shutoff head, and bearing/fluid temperatures climb from churning losses.' }
    },
    suction_cavitation: {
      id: 'suction_cavitation',
      label: 'Suction Cavitation',
      description: 'Low suction pressure reduces NPSH margin below safe threshold with elevated vibration.',
      groundTruth: { fault: 'suction_starved', label: 'Suction Starvation / Cavitation', explanation: 'Suction pressure drops well below nominal (<85 kPa gauge), collapsing NPSH margin while flow/head drop and broadband vibration climbs.' }
    },
    bearing_overheat: {
      id: 'bearing_overheat',
      label: 'Bearing Overheat',
      description: 'Progressive bearing wear raising friction temperature and vibration.',
      groundTruth: { fault: 'bearing_wear', label: 'Bearing Wear / Overheat', explanation: 'Vibration climbs strongly alongside bearing temperature rise while suction pressure stays steady and motor current rises modestly.' }
    },
    noisy_sensor: {
      id: 'noisy_sensor',
      label: 'Noisy Sensor Fault',
      description: 'Healthy pump asset experiencing stale, stuck, missing, and spike sensor glitches.',
      groundTruth: { fault: 'sensor_fault', label: 'Sensor Fault (Healthy Pump)', explanation: 'Quality anomalies (stale gaps, stuck vibration channel, sudden pressure spikes, missing current) occur while the underlying operating point remains healthy.' }
    },
    motor_overload: {
      id: 'motor_overload',
      label: 'Motor Overload',
      description: 'Excess motor current, elevated winding temperature, and slight speed droop.',
      groundTruth: { fault: 'motor_overload', label: 'Motor Overload', explanation: 'Motor current and winding temperature surge with modest shaft speed droop and normal suction pressure.' }
    },
    impeller_degradation: {
      id: 'impeller_degradation',
      label: 'Impeller Degradation',
      description: 'Lost flow and differential head at constant speed from impeller wear/erosion.',
      groundTruth: { fault: 'impeller_degradation', label: 'Impeller Degradation', explanation: 'Flow and discharge head fall substantially at steady speed and open valve with normal suction pressure.' }
    },
    multi_fault_stress: {
      id: 'multi_fault_stress',
      label: 'Multi-Fault Stress',
      description: 'Combined bearing wear, suction drop, and impeller loss for alert/Telegram stress testing.',
      groundTruth: { fault: 'bearing_wear', label: 'Combined Fault Stress', explanation: 'Simultaneous bearing overheat, cavitation, and hydraulic degradation trigger critical alerts.' }
    }
  };

  function mulberry32(seed) {
    var a = seed | 0;
    return function () {
      a = a + 0x6D2B79F5 | 0;
      var t = Math.imul(a ^ a >>> 15, 1 | a);
      t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
      return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
  }
  function gauss(rnd) {
    return (rnd() + rnd() + rnd() + rnd() + rnd() + rnd() - 3) * 1.732;
  }
  function round(v, d) {
    var p = Math.pow(10, d);
    return Math.round(v * p) / p;
  }

  function createSession(opts) {
    opts = opts || {};
    var scenarioId = SCENARIOS[opts.scenario] ? opts.scenario : 'normal_bep';
    var pumpType = PUMP_PROFILES[opts.pumpType] ? opts.pumpType : 'centrifugal';
    var profile = PUMP_PROFILES[pumpType];
    var assetId = String(opts.assetId || 'SIM-PUMP-01');
    var seed = Number.isFinite(Number(opts.seed)) ? Number(opts.seed) : 42;
    var rnd = mulberry32(seed);
    var startMs = opts.startTimeMs || Date.now();
    var seq = 0;
    var faults = Object.assign({
      bearingWear: false,
      suctionDrop: false,
      impellerErosion: false,
      motorOverload: false,
      sensorJitter: false,
      deadHead: false
    }, opts.faults || {});
    var speedPct = Number.isFinite(Number(opts.speedPct)) ? Math.max(0, Math.min(120, Number(opts.speedPct))) : 80;
    var valvePct = Number.isFinite(Number(opts.valvePct)) ? Math.max(0, Math.min(100, Number(opts.valvePct))) : 80;
    var stuckVal = null;

    function nextSample(stepIdx, stepIntervalMs) {
      var i = stepIdx !== undefined ? stepIdx : seq;
      var dtMs = stepIntervalMs !== undefined ? stepIntervalMs : 1000;
      var ts = new Date(startMs + i * dtMs).toISOString();
      var ramp = Math.min(1, i / 45);
      var s = (speedPct / 100) * (scenarioId === 'motor_overload' || faults.motorOverload ? (1 - 0.06 * ramp) : 1);
      var valve = (scenarioId === 'dead_head' || faults.deadHead) ? 0 : valvePct;
      var mode = s < 0.05 ? 'off' : (valve < 15 ? 'low_flow' : (s > 0.9 ? 'high_demand' : 'normal'));

      var flow = profile.flowNom * s * (valve / 80);
      var suction = profile.suctionKpa - (1 - valve / 100) * 18 + gauss(rnd) * 1.4;
      var headKpa = (profile.dischargeKpa - profile.suctionKpa) * s * s;
      var discharge = suction + headKpa * (0.45 + 0.55 * (1 - valve / 100));
      var vib = 1.2 + s * 1.4 + gauss(rnd) * 0.14;
      var brgT = 40 + s * 14 + gauss(rnd) * 0.4;
      var motT = 50 + s * 20 + gauss(rnd) * 0.4;
      var flT = 28 + s * 8 + gauss(rnd) * 0.3;
      var current = 22 + profile.currentA * s * 0.8 + gauss(rnd) * 0.6;
      var voltage = 404 + gauss(rnd) * 1.2;
      var quality = ['ok'];
      var eventTag = null;
      var isCavitating = false;

      // Apply scenario signatures
      if (scenarioId === 'dead_head' || faults.deadHead) {
        flow = 0;
        discharge = suction + (profile.dischargeKpa - profile.suctionKpa) * 1.18 * s * s + gauss(rnd) * 1.5;
        brgT += 28 * ramp;
        flT += 36 * ramp;
        motT += 18 * ramp;
        vib += 2.2 * ramp;
        eventTag = 'dead_head';
      }
      if (scenarioId === 'multi_fault_stress') {
        vib += 6.2 * ramp;
        brgT += 32 * ramp;
        suction = Math.max(22, suction - 82 * (0.4 + 0.6 * ramp));
        flow *= (1 - 0.35 * ramp);
        discharge = suction + headKpa * (0.72 - 0.15 * ramp);
        isCavitating = suction < 85 && s > 0.25;
        eventTag = isCavitating ? 'cavitation' : 'bearing_overheat';
      }
      if (scenarioId === 'suction_cavitation' || faults.suctionDrop) {
        suction = Math.max(18, suction - 95 * (0.5 + 0.5 * ramp));
        flow *= (1 - 0.32 * ramp);
        discharge = suction + headKpa * (0.68 - 0.12 * ramp);
        vib += 3.6 * ramp;
        flT += 6 * ramp;
        isCavitating = suction < 85 && s > 0.25;
        eventTag = isCavitating ? 'cavitation' : eventTag;
      }
      if (scenarioId === 'bearing_overheat' || faults.bearingWear) {
        vib += 8.8 * ramp * ramp;
        brgT += 44 * ramp;
        motT += 9 * ramp;
        current *= (1 + 0.1 * ramp);
        eventTag = 'bearing_overheat';
      }
      if (scenarioId === 'motor_overload' || faults.motorOverload) {
        current += 46 * ramp;
        motT += 38 * ramp;
        brgT += 8 * ramp;
        vib += 1.4 * ramp;
        eventTag = 'motor_overload';
      }
      if (scenarioId === 'impeller_degradation' || faults.impellerErosion) {
        flow *= (1 - 0.42 * ramp);
        discharge = suction + headKpa * (1 - 0.38 * ramp);
        vib += 1.2 * ramp;
        eventTag = 'impeller_degradation';
      }
      if (s < 0.05) {
        flow = 0;
        discharge = suction;
        vib = 0.08 + Math.abs(gauss(rnd)) * 0.02;
        current = 0;
      }

      if (scenarioId === 'noisy_sensor' || faults.sensorJitter) {
        if (i % 18 === 10) {
          quality = ['noisy'];
          discharge += 320;
          vib += 7.5;
          eventTag = 'sensor_spike';
        } else if (i % 25 >= 15 && i % 25 < 20) {
          if (stuckVal === null) stuckVal = round(vib, 3);
          vib = stuckVal;
          quality = ['stuck'];
          eventTag = 'sensor_stuck';
        } else {
          stuckVal = null;
          vib += gauss(rnd) * 0.9;
        }
      }

      var rec = {
        schema_version: SCHEMA_VERSION,
        asset_id: assetId,
        pump_type: pumpType,
        timestamp: ts,
        sequence: seq++,
        provenance: PROVENANCE,
        scenario_label: SCENARIOS[scenarioId].label,
        operating_mode: mode,
        units: Object.assign({}, UNITS),
        flow_m3h: round(Math.max(0, flow), 2),
        suction_kpa: round(Math.max(15, suction), 1),
        discharge_kpa: round(Math.max(20, discharge), 1),
        vibration_mms: round(Math.max(0, vib), 3),
        bearing_temp_c: round(brgT, 2),
        motor_temp_c: round(motT, 2),
        fluid_temp_c: round(flT, 2),
        motor_current_a: round(Math.max(0, current), 2),
        voltage_v: round(voltage, 1),
        speed_rpm: Math.round(profile.ratedRpm * s),
        valve_pct: round(valve, 1),
        ambient_temp_c: 22.0,
        pressure_ref: 'gauge',
        is_cavitating: isCavitating,
        event_tag: eventTag,
        sensor_quality: quality
      };
      if ((scenarioId === 'noisy_sensor' || faults.sensorJitter) && i % 30 === 22) {
        delete rec.motor_current_a;
        rec.sensor_quality = ['missing'];
      }
      return rec;
    }

    function generateDataset(count, opts2) {
      opts2 = opts2 || {};
      var n = Math.max(1, Math.min(2000, Number(count) || 60));
      var intervalMs = opts2.stepIntervalMs || 60000;
      var records = [];
      for (var i = 0; i < n; i++) records.push(nextSample(i, intervalMs));
      return records;
    }

    function generateChallenge(count) {
      var recs = generateDataset(count || 90, { stepIntervalMs: 60000 });
      var stripped = recs.map(function (r) {
        var copy = Object.assign({}, r);
        delete copy.scenario_label;
        delete copy.event_tag;
        return copy;
      });
      var truth = SCENARIOS[scenarioId].groundTruth;
      return {
        format: 'pumptwin-challenge-v1',
        schema_version: SCHEMA_VERSION,
        provenance: PROVENANCE,
        challenge_id: 'CHL-' + scenarioId.toUpperCase() + '-' + seed,
        pump_type: pumpType,
        created_at: new Date(startMs).toISOString(),
        records: stripped,
        ground_truth: {
          fault: truth.fault,
          label: truth.label,
          explanation: truth.explanation
        }
      };
    }

    function generateCsv(count, opts2) {
      var rows = generateDataset(count || 60, opts2);
      var cols = ['timestamp', 'asset_id', 'pump_type', 'operating_mode', 'provenance', 'pressure_ref',
        'flow_m3h', 'suction_kpa', 'discharge_kpa', 'vibration_mms', 'bearing_temp_c',
        'motor_temp_c', 'fluid_temp_c', 'motor_current_a', 'voltage_v', 'speed_rpm', 'valve_pct',
        'ambient_temp_c', 'is_cavitating', 'event_tag'];
      var esc = function (v) {
        var s = v === null || v === undefined ? '' : String(v);
        return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
      };
      var lines = [cols.join(',')];
      rows.forEach(function (r) { lines.push(cols.map(function (c) { return esc(r[c]); }).join(',')); });
      return lines.join('\n');
    }

    function reset(newSeed) {
      if (Number.isFinite(Number(newSeed))) seed = Number(newSeed);
      rnd = mulberry32(seed);
      startMs = Date.now();
      seq = 0;
      stuckVal = null;
    }

    return {
      nextSample: nextSample,
      generateDataset: generateDataset,
      generateCsv: generateCsv,
      generateChallenge: generateChallenge,
      reset: reset,
      setAssetId: function (id) { if (id) assetId = String(id).trim().slice(0, 48); return assetId; },
      setScenario: function (id) { if (SCENARIOS[id]) scenarioId = id; return scenarioId; },
      setPumpType: function (t) { if (PUMP_PROFILES[t]) { pumpType = t; profile = PUMP_PROFILES[t]; } return pumpType; },
      setControls: function (c) {
        if (c && Number.isFinite(Number(c.speedPct))) speedPct = Math.max(0, Math.min(120, Number(c.speedPct)));
        if (c && Number.isFinite(Number(c.valvePct))) valvePct = Math.max(0, Math.min(100, Number(c.valvePct)));
      },
      setFaults: function (f) { Object.assign(faults, f || {}); },
      getConfig: function () { return { assetId: assetId, scenarioId: scenarioId, pumpType: pumpType, speedPct: speedPct, valvePct: valvePct, faults: Object.assign({}, faults), seq: seq }; }
    };
  }

  return {
    SCHEMA_VERSION: SCHEMA_VERSION,
    PROVENANCE: PROVENANCE,
    UNITS: UNITS,
    SCENARIOS: SCENARIOS,
    PUMP_PROFILES: PUMP_PROFILES,
    createSession: createSession
  };
});

