/* Versioned Telemetry Data Contract & Source Adapters (schema_version "1.0").
   Shared by: user baseline/dataset uploads, external simulator SSE/ingest, and future hardware gateways.
   Never invents missing channels or replaces invalid/NaN values with fake numbers. */
(function (root, factory) {
  'use strict';
  var api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.PumpDataContract = api;
})(typeof window !== 'undefined' ? window : this, function () {
  'use strict';

  var SCHEMA_VERSION = '1.0';
  var PROVENANCE = {
    UNAVAILABLE: 'UNAVAILABLE',
    BASELINE: 'BASELINE DATA',
    REPLAY: 'DATASET REPLAY',
    EXTERNAL_SIM: 'EXTERNAL SIMULATOR',
    HARDWARE: 'HARDWARE'
  };

  var CHANNELS = [
    'flow_m3h', 'suction_kpa', 'discharge_kpa', 'vibration_mms',
    'bearing_temp_c', 'motor_temp_c', 'fluid_temp_c',
    'motor_current_a', 'voltage_v', 'speed_rpm', 'valve_pct', 'ambient_temp_c'
  ];

  var DEFAULT_UNITS = {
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

  var RANGES = {
    flow_m3h: { min: 0, max: 500 },
    suction_kpa: { min: -101.325, max: 2000 },
    discharge_kpa: { min: -101.325, max: 10000 },
    vibration_mms: { min: 0, max: 100 },
    bearing_temp_c: { min: -40, max: 250 },
    motor_temp_c: { min: -40, max: 250 },
    fluid_temp_c: { min: -40, max: 220 },
    motor_current_a: { min: 0, max: 1000 },
    voltage_v: { min: 0, max: 15000 },
    speed_rpm: { min: 0, max: 10000 },
    valve_pct: { min: 0, max: 100 },
    ambient_temp_c: { min: -50, max: 80 }
  };

  var UNIT_CONVERTERS = {
    flow_m3h: {
      'm3/h': function (v) { return v; }, 'm³/h': function (v) { return v; },
      'l/min': function (v) { return v * 0.06; }, 'lpm': function (v) { return v * 0.06; },
      'm3/s': function (v) { return v * 3600; }, 'm³/s': function (v) { return v * 3600; }
    },
    pressure_kpa: {
      'kpa': function (v) { return v; },
      'bar': function (v) { return v * 100; },
      'pa': function (v) { return v / 1000; },
      'psi': function (v) { return v * 6.894757; }
    },
    temp_c: {
      'c': function (v) { return v; }, '°c': function (v) { return v; },
      'k': function (v) { return v - 273.15; },
      'f': function (v) { return (v - 32) * (5 / 9); }, '°f': function (v) { return (v - 32) * (5 / 9); }
    },
    speed_rpm: {
      'rpm': function (v) { return v; },
      'rad/s': function (v) { return v * 30 / Math.PI; }
    }
  };

  var ALLOWED_PROVENANCE = [
    PROVENANCE.UNAVAILABLE, PROVENANCE.BASELINE, PROVENANCE.REPLAY,
    PROVENANCE.EXTERNAL_SIM, PROVENANCE.HARDWARE
  ];

  function finite(v) {
    return typeof v === 'number' && Number.isFinite(v);
  }

  function normalizeProvenance(raw, fallback) {
    var s = String(raw || '').trim().toUpperCase();
    if (s === 'BASELINE DATA' || s === 'BASELINE') return PROVENANCE.BASELINE;
    if (s === 'DATASET REPLAY' || s === 'REPLAY' || s === 'UPLOADED') return PROVENANCE.REPLAY;
    if (s === 'EXTERNAL SIMULATOR' || s === 'EXTERNAL (SSE)' || s === 'SIMULATED (SSE)') return PROVENANCE.EXTERNAL_SIM;
    if (s === 'HARDWARE' || s === 'PLC' || s === 'OPC-UA' || s === 'MQTT') return PROVENANCE.HARDWARE;
    if (s === 'UNAVAILABLE') return PROVENANCE.UNAVAILABLE;
    return ALLOWED_PROVENANCE.indexOf(fallback) >= 0 ? fallback : PROVENANCE.HARDWARE;
  }

  function convertValue(channel, value, unitStr) {
    if (!unitStr) return { ok: true, value: value };
    var u = String(unitStr).trim().toLowerCase();
    var group = channel === 'flow_m3h' ? 'flow_m3h'
      : (channel === 'suction_kpa' || channel === 'discharge_kpa') ? 'pressure_kpa'
      : (channel === 'bearing_temp_c' || channel === 'motor_temp_c' || channel === 'fluid_temp_c' || channel === 'ambient_temp_c') ? 'temp_c'
      : channel === 'speed_rpm' ? 'speed_rpm' : null;
    if (!group) return { ok: true, value: value };
    var fn = UNIT_CONVERTERS[group][u];
    if (!fn) return { ok: false, error: 'Unsupported unit "' + unitStr + '" for ' + channel };
    return { ok: true, value: fn(value) };
  }

  function validateRecord(raw, opts) {
    opts = opts || {};
    var errors = [];
    var warnings = [];
    var flags = [];
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      return { ok: false, errors: ['Telemetry payload must be an object'], warnings: [], flags: ['implausible'], record: null };
    }
    var prov = normalizeProvenance(raw.provenance || opts.provenance, opts.fallbackProvenance || PROVENANCE.HARDWARE);
    var units = raw.units && typeof raw.units === 'object' ? raw.units : {};
    var pressureRef = String(raw.pressure_ref || units.pressure_ref || opts.pressureRef || 'gauge').toLowerCase() === 'absolute'
      ? 'absolute' : 'gauge';

    var tsStr = raw.timestamp !== undefined ? String(raw.timestamp).trim() : null;
    var tsMs = tsStr ? Date.parse(tsStr) : NaN;
    if (!tsStr || !Number.isFinite(tsMs)) {
      if (prov === PROVENANCE.BASELINE) {
        tsStr = null;
        tsMs = null;
        warnings.push('Static baseline record has no timestamp.');
      } else {
        errors.push('Missing or invalid ISO-8601 timestamp');
        flags.push('implausible');
      }
    } else {
      if (opts.prevTimestampMs !== undefined && opts.prevTimestampMs !== null) {
        if (tsMs === opts.prevTimestampMs) { flags.push('duplicate'); errors.push('Duplicate timestamp'); }
        else if (tsMs < opts.prevTimestampMs) { flags.push('out_of_order'); errors.push('Out-of-order timestamp'); }
      }
    }

    var record = {
      schema_version: String(raw.schema_version || SCHEMA_VERSION),
      asset_id: raw.asset_id ? String(raw.asset_id).slice(0, 64) : (opts.assetId || null),
      pump_type: ['centrifugal', 'piston', 'gear'].indexOf(String(raw.pump_type || '').toLowerCase()) >= 0
        ? String(raw.pump_type).toLowerCase() : null,
      timestamp: tsStr,
      sequence: Number.isFinite(Number(raw.sequence)) ? Number(raw.sequence) : null,
      provenance: prov,
      pressure_ref: pressureRef,
      operating_mode: raw.operating_mode ? String(raw.operating_mode).slice(0, 32) : null,
      scenario_label: raw.scenario_label ? String(raw.scenario_label).slice(0, 64) : null,
      event_tag: raw.event_tag ? String(raw.event_tag).slice(0, 64) : null,
      is_cavitating: typeof raw.is_cavitating === 'boolean' ? raw.is_cavitating : null,
      tripped: typeof raw.tripped === 'boolean' ? raw.tripped : null,
      trip_reason: raw.trip_reason ? String(raw.trip_reason).slice(0, 120) : null,
      units: Object.assign({}, DEFAULT_UNITS, { pressure_ref: pressureRef }),
      sensor_quality: Array.isArray(raw.sensor_quality) ? raw.sensor_quality.map(String) : ['ok']
    };

    var available = [];
    var missing = [];
    var converted = {};

    CHANNELS.forEach(function (ch) {
      var val = raw[ch];
      if (val === undefined || val === null || val === '') {
        record[ch] = null;
        missing.push(ch);
        return;
      }
      var num = Number(val);
      if (!finite(num)) {
        record[ch] = null;
        missing.push(ch);
        errors.push('Invalid numeric value for ' + ch + ': ' + String(val));
        if (flags.indexOf('implausible') === -1) flags.push('implausible');
        return;
      }
      var u = units[ch];
      var conv = convertValue(ch, num, u);
      if (!conv.ok) {
        record[ch] = null;
        missing.push(ch);
        errors.push(conv.error);
        if (flags.indexOf('implausible') === -1) flags.push('implausible');
        return;
      }
      if (u && conv.value !== num) converted[ch] = String(u) + '→' + DEFAULT_UNITS[ch];
      var rng = RANGES[ch];
      if (rng && (conv.value < rng.min || conv.value > rng.max)) {
        errors.push(ch + ' out of range (' + conv.value + ' not in [' + rng.min + ', ' + rng.max + '])');
        if (flags.indexOf('out_of_range') === -1) flags.push('out_of_range');
        record[ch] = null;
        missing.push(ch);
        return;
      }
      record[ch] = conv.value;
      available.push(ch);
    });

    // Preserve declared non-ok source quality flags
    record.sensor_quality.forEach(function (f) {
      if (f && f !== 'ok' && flags.indexOf(f) === -1) flags.push(f);
    });

    if (available.length === 0) {
      errors.push('No valid telemetry channels supplied');
    }

    var quality = {
      ok: errors.length === 0 && flags.every(function (f) { return f === 'ok'; }),
      flags: flags.length ? flags : ['ok'],
      availableChannels: available,
      missingChannels: missing,
      convertedUnits: converted
    };
    record.channel_availability = {};
    CHANNELS.forEach(function (ch) { record.channel_availability[ch] = available.indexOf(ch) >= 0; });

    return {
      ok: errors.length === 0,
      errors: errors,
      warnings: warnings,
      flags: quality.flags,
      quality: quality,
      timestampMs: tsMs,
      record: record
    };
  }

  function escapeCsvCell(val) {
    var s = val === null || val === undefined ? '' : String(val);
    if (/[",\r\n]/.test(s)) return '"' + s.replace(/"/g, '""') + '"';
    return s;
  }

  function exportSessionCsv(records) {
    var cols = [
      'timestamp', 'provenance', 'schema_version', 'asset_id', 'pump_type', 'sequence',
      'operating_mode', 'pressure_ref', 'quality_flags', 'available_count',
      'flow_m3h', 'suction_kpa', 'discharge_kpa', 'vibration_mms',
      'bearing_temp_c', 'motor_temp_c', 'fluid_temp_c',
      'motor_current_a', 'voltage_v', 'speed_rpm', 'valve_pct', 'ambient_temp_c',
      'event_tag', 'est_hydraulic_power_kw', 'est_shaft_power_kw', 'est_npsh_margin_bar', 'est_health_pct'
    ];
    var unitRow = cols.map(function (c) {
      if (c === 'suction_kpa' || c === 'discharge_kpa') return 'kPa (see pressure_ref)';
      return DEFAULT_UNITS[c] || '';
    });
    var lines = [cols.map(escapeCsvCell).join(','), unitRow.map(escapeCsvCell).join(',')];
    (records || []).forEach(function (entry) {
      var rec = entry.record || entry;
      var der = entry.derived || {};
      var qFlags = (entry.quality && entry.quality.flags ? entry.quality.flags : rec.sensor_quality || ['ok']).join('|');
      var availCount = CHANNELS.filter(function (ch) { return finite(rec[ch]); }).length;
      lines.push([
        rec.timestamp, rec.provenance, rec.schema_version || SCHEMA_VERSION, rec.asset_id, rec.pump_type, rec.sequence,
        rec.operating_mode, rec.pressure_ref || 'gauge', qFlags, availCount,
        rec.flow_m3h, rec.suction_kpa, rec.discharge_kpa, rec.vibration_mms,
        rec.bearing_temp_c, rec.motor_temp_c, rec.fluid_temp_c,
        rec.motor_current_a, rec.voltage_v, rec.speed_rpm, rec.valve_pct, rec.ambient_temp_c,
        rec.event_tag, der.hydraulicPowerKw, der.shaftPowerKw, der.npshMarginBar, der.healthPct
      ].map(escapeCsvCell).join(','));
    });
    return lines.join('\n');
  }

  function parseCsvRows(text) {
    var lines = String(text || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n').filter(function (l) { return l.trim().length > 0; });
    if (lines.length < 2) return [];
    function split(line) {
      var out = [], cur = '', inQ = false;
      for (var i = 0; i < line.length; i++) {
        var c = line[i];
        if (c === '"') {
          if (inQ && line[i + 1] === '"') { cur += '"'; i++; }
          else inQ = !inQ;
        } else if (c === ',' && !inQ) {
          out.push(cur.trim()); cur = '';
        } else { cur += c; }
      }
      out.push(cur.trim());
      return out;
    }
    var headers = split(lines[0]).map(function (h) { return h.toLowerCase().trim(); });
    var rows = [];
    for (var r = 1; r < lines.length; r++) {
      var vals = split(lines[r]);
      var obj = {};
      headers.forEach(function (h, i) { if (h) obj[h] = vals[i] !== undefined ? vals[i] : ''; });
      rows.push(obj);
    }
    return rows;
  }

  function detectChallenge(parsed) {
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    if (parsed.ground_truth && Array.isArray(parsed.records) && parsed.records.length > 0) {
      return {
        challengeId: String(parsed.challenge_id || 'CHALLENGE-1'),
        provenance: normalizeProvenance(parsed.provenance, PROVENANCE.REPLAY),
        pumpType: parsed.pump_type || null,
        records: parsed.records,
        groundTruth: parsed.ground_truth
      };
    }
    return null;
  }

  return {
    SCHEMA_VERSION: SCHEMA_VERSION,
    PROVENANCE: PROVENANCE,
    CHANNELS: CHANNELS,
    DEFAULT_UNITS: DEFAULT_UNITS,
    RANGES: RANGES,
    validateRecord: validateRecord,
    normalizeProvenance: normalizeProvenance,
    escapeCsvCell: escapeCsvCell,
    exportSessionCsv: exportSessionCsv,
    parseCsvRows: parseCsvRows,
    detectChallenge: detectChallenge
  };
});

