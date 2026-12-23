/* Data-quality gate: marks stale, stuck, duplicate, out-of-order, out-of-range
   and implausible readings BEFORE they reach the inference path (brief §5). */
(function (root) {
  'use strict';
  var Schema = root.PumpSchema || (typeof require !== 'undefined' ? require('./schema.js') : null);

  function num(v) { return typeof v === 'number' && isFinite(v); }

  function create(opts) {
    opts = opts || {};
    var prev = null;          // last valid record
    var prevTs = null;        // greatest timestamp observed, including rejected records (ms)
    var history = {};         // field -> last N raw values (for stuck detection)
    var WIN = 4;              // stuck window: 4 identical samples on noisy channels
    var CADENCE_MS = (typeof opts.cadenceMs === 'number' && isFinite(opts.cadenceMs) && opts.cadenceMs > 0)
      ? opts.cadenceMs : 60000;   // default 1 minute in milliseconds; configurable for other feed cadences
    var REQUIRE_MODE = !!opts.requireMode;

    // Channels that are legitimately constant or quantised — never "stuck".
    var NO_STUCK = { valve_pct: 1, starts_count: 1, run_hours: 1, speed_rpm: 1,
                     ambient_temp_c: 1, voltage_v: 1 };

    // Per-sample slew limits within the same operating mode (flags unphysical spikes).
    var MAX_STEP = {
      discharge_kpa: 260,
      suction_kpa: 110,
      vibration_mms: 6.5,
      bearing_temp_c: 16,
      motor_temp_c: 18,
      motor_current_a: 42
    };

    function push(field, v) {
      if (!history[field]) history[field] = [];
      history[field].push(v);
      if (history[field].length > WIN) history[field].shift();
    }

    // Stuck = exactly the same value for the whole window AND the channel
    // should be fluctuating (high-frequency sensors only).
    function isStuck(field) {
      if (NO_STUCK[field]) return false;
      var h = history[field];
      if (!h || h.length < WIN) return false;
      return h.every(function (x) { return x === h[0]; });
    }

    // Stale = timestamp gap > 3x normal 1-minute cadence vs prev valid
    function isStale(ts, prevTs) {
      if (prevTs === null) return false;
      var diffMs = typeof ts === 'number' && typeof prevTs === 'number' ? ts - prevTs : 0;
      return diffMs > 3 * CADENCE_MS;
    }

    /** Validate one record. Returns { ok, flags, cleaned, trust, details } — never mutates input. */
    function check(rec) {
      var flags = [];
      var details = {};
      var cleaned = {};
      for (var k in rec) cleaned[k] = rec[k];

      function addFlag(flag, field) {
        if (flags.indexOf(flag) === -1) flags.push(flag);
        if (field) {
          if (!details[flag]) details[flag] = [];
          if (details[flag].indexOf(field) === -1) details[flag].push(field);
        }
      }

      // 1. declared sensor-quality flags coming from the source
      var declared = Array.isArray(rec.sensor_quality) ? rec.sensor_quality : ['ok'];
      declared.forEach(function (f) { if (f !== 'ok') addFlag(f); });

      // 1b. validate operating mode against schema enum (never infer mode from vibration)
      var allowedModes = Schema.FIELDS.operating_mode.values;
      if (rec.operating_mode !== undefined && rec.operating_mode !== null && allowedModes.indexOf(rec.operating_mode) === -1) {
        addFlag('implausible', 'operating_mode');
      } else if (REQUIRE_MODE && (rec.operating_mode === undefined || rec.operating_mode === null || rec.operating_mode === '')) {
        addFlag('missing', 'operating_mode');
      }

      // 2. timestamp ordering / duplicates
      var ts = Date.parse(rec.timestamp);
      if (isNaN(ts)) addFlag('implausible', 'timestamp');
      else {
        if (prevTs !== null && ts === prevTs) addFlag('duplicate', 'timestamp');
        else if (prevTs !== null && ts < prevTs) addFlag('out_of_order', 'timestamp');
        
        // 2b. Stale: timestamp gap > 3x normal 1-minute cadence
        if (isStale(ts, prevTs)) addFlag('stale', 'timestamp');
      }

      // 3. range + type checks on every numeric channel
      var running = !(rec.operating_mode === 'off' || rec.operating_mode === 'maintenance');
      var sameMode = prev && prev.operating_mode === rec.operating_mode;
      var steadyControl = sameMode &&
        num(rec.speed_rpm) && num(prev.speed_rpm) && Math.abs(rec.speed_rpm - prev.speed_rpm) < 220 &&
        num(rec.valve_pct) && num(prev.valve_pct) && Math.abs(rec.valve_pct - prev.valve_pct) < 15;

      Schema.NUMERIC.forEach(function (f) {
        var v = rec[f];
        var zeroAllowed = ['flow_m3h', 'speed_rpm', 'motor_current_a', 'vibration_mms', 'starts_count'].indexOf(f) !== -1;

        if (v === undefined || v === null) {
          // missing is only a problem if it should be present in this mode
          if (running || !zeroAllowed) addFlag('missing', f);
          return;
        }
        if (!num(v)) { addFlag('implausible', f); return; }
        if (!Schema.inRange(f, v)) addFlag('out_of_range', f);
        // "implausible" = value well below plausible floor while running
        if (running && f === 'speed_rpm' && v < 100) addFlag('implausible', f);
        if (running && f === 'motor_current_a' && v < 1) addFlag('implausible', f);
        if (running && f === 'flow_m3h' && v < 0.5) addFlag('implausible', f);

        // 4. stuck detection: identical value repeated across the window while running
        if (running) {
          push(f, v);
          if (isStuck(f)) addFlag('stuck', f);
        }

        // 5. slew-rate spike detection within the same steady operating mode
        if (running && steadyControl && MAX_STEP[f] !== undefined && num(prev[f])) {
          if (Math.abs(v - prev[f]) > MAX_STEP[f]) addFlag('noisy', f);
        }
      });

      // 6. cross-channel sanity: a running pump cannot have near-zero speed
      //    while reporting strong discharge pressure, and implausible head gaps
      //    are flagged. Threshold is generous — it catches dead sensors, not high duty.
      if (running) {
        if (num(rec.discharge_kpa) && num(rec.suction_kpa) &&
            rec.discharge_kpa > rec.suction_kpa + 760) {
          addFlag('implausible', 'discharge_kpa');
        }
        if (num(rec.speed_rpm) && rec.speed_rpm < 100 && num(rec.discharge_kpa) &&
            rec.discharge_kpa > rec.suction_kpa + 120) {
          addFlag('implausible', 'speed_rpm');
        }
      }

      // 7. everything checks out -> advance the reference window
      var OK = flags.length === 0;
      if (OK) {
        prev = cleaned;
      }
      // Advance the chronology reference even for a stale or otherwise rejected
      // record. Otherwise one long gap would make every later good record stale.
      // Never move it backwards for an out-of-order record.
      if (!isNaN(ts) && (prevTs === null || ts > prevTs)) prevTs = ts;

      return {
        ok: OK,
        flags: flags.length ? flags : ['ok'],
        details: details,
        cleaned: cleaned,
        // trust weight: how much this record may influence the model (0..1)
        trust: !OK ? 0 : (declared.indexOf('ok') !== -1 ? 1 : 0.5)
      };
    }

    return { check: check, reset: function () { prev = null; prevTs = null; history = {}; } };
  }

  var Q = { create: create };
  if (typeof module !== 'undefined' && module.exports) module.exports = Q;
  root.PumpQuality = Q;
})(this);
