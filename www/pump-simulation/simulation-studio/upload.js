/* Client-side CSV / JSON telemetry parser, column mapper, and schema validator.
   Works identically in browser and Node (pure parsing helpers exported). */
(function (root, factory) {
  'use strict';
  var api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.PumpTelemetryUpload = api;
})(typeof window !== 'undefined' ? window : this, function () {
  'use strict';

  var TARGET_FIELDS = [
    'timestamp', 'operating_mode', 'flow_m3h', 'suction_kpa', 'discharge_kpa',
    'vibration_mms', 'bearing_temp_c', 'motor_temp_c', 'motor_current_a',
    'voltage_v', 'speed_rpm', 'valve_pct', 'ambient_temp_c'
  ];

  var ALIASES = {
    timestamp: ['timestamp', 'time', 'ts', 'date', 'datetime'],
    operating_mode: ['operating_mode', 'mode', 'state'],
    flow_m3h: ['flow_m3h', 'flow', 'flow_rate', 'q', 'flow_m3'],
    suction_kpa: ['suction_kpa', 'suction', 'p_in', 'inlet_kpa', 'ps'],
    discharge_kpa: ['discharge_kpa', 'discharge', 'p_out', 'outlet_kpa', 'pd'],
    vibration_mms: ['vibration_mms', 'vibration', 'vib', 'vib_rms'],
    bearing_temp_c: ['bearing_temp_c', 'bearing_temp', 't_brg', 'brg_temp'],
    motor_temp_c: ['motor_temp_c', 'motor_temp', 't_motor', 'winding_temp'],
    motor_current_a: ['motor_current_a', 'current', 'motor_current', 'amps', 'i_motor'],
    voltage_v: ['voltage_v', 'voltage', 'volts'],
    speed_rpm: ['speed_rpm', 'rpm', 'speed', 'n_rpm'],
    valve_pct: ['valve_pct', 'valve', 'valve_open', 'throttle'],
    ambient_temp_c: ['ambient_temp_c', 'ambient', 't_amb']
  };

  function parseCsv(text) {
    // RFC-4180 aware CSV parser (handles quoted commas and escaped "" double quotes)
    var src = String(text || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
    var rowsRaw = [], row = [], cur = '', inQ = false;
    for (var i = 0; i < src.length; i++) {
      var ch = src[i];
      if (inQ) {
        if (ch === '"' && src[i + 1] === '"') { cur += '"'; i++; }
        else if (ch === '"') inQ = false;
        else cur += ch;
      } else if (ch === '"') {
        inQ = true;
      } else if (ch === ',') {
        row.push(cur.trim()); cur = '';
      } else if (ch === '\n') {
        row.push(cur.trim()); cur = '';
        if (row.some(function (cell) { return cell !== ''; })) rowsRaw.push(row);
        row = [];
      } else {
        cur += ch;
      }
    }
    row.push(cur.trim());
    if (row.some(function (cell) { return cell !== ''; })) rowsRaw.push(row);
    if (rowsRaw.length < 2) return { headers: [], rows: [] };
    var headers = rowsRaw[0];
    var rows = [];
    for (var r = 1; r < rowsRaw.length; r++) {
      var vals = rowsRaw[r];
      var obj = {};
      headers.forEach(function (h, j) { obj[h] = vals[j] !== undefined ? vals[j] : ''; });
      rows.push(obj);
    }
    return { headers: headers, rows: rows };
  }

  function parseInput(text, filename) {
    var trimmed = String(text || '').trim();
    if (!trimmed) return { headers: [], rows: [] };
    if (/\.json$/i.test(filename || '') || trimmed[0] === '[' || trimmed[0] === '{') {
      var parsed = JSON.parse(trimmed);
      var rows = Array.isArray(parsed) ? parsed : (Array.isArray(parsed.records) ? parsed.records : [parsed]);
      var headers = rows.length ? Object.keys(rows[0]) : [];
      return { headers: headers, rows: rows };
    }
    return parseCsv(trimmed);
  }

  function autoMap(headers) {
    var map = {};
    var lower = {};
    (headers || []).forEach(function (h) { lower[h.toLowerCase().trim()] = h; });
    TARGET_FIELDS.forEach(function (field) {
      var list = ALIASES[field] || [field];
      for (var i = 0; i < list.length; i++) {
        if (lower[list[i]]) { map[field] = lower[list[i]]; break; }
      }
    });
    return map;
  }

  function normalizeRows(rows, colMap, assetId, opts) {
    opts = opts || {};
    var baseMs = Date.UTC(2026, 0, 1, 0, 0, 0);
    var numericSet = {
      flow_m3h: 1, suction_kpa: 1, discharge_kpa: 1, vibration_mms: 1,
      bearing_temp_c: 1, motor_temp_c: 1, motor_current_a: 1, voltage_v: 1,
      speed_rpm: 1, valve_pct: 1, ambient_temp_c: 1
    };
    var defaultProv = opts.provenance || 'UPLOADED';
    var contract = (typeof window !== 'undefined' && window.PumpDataContract) ? window.PumpDataContract : null;
    return (rows || []).slice(0, 2000).map(function (row, idx) {
      var rec = {
        schema_version: '1.0',
        asset_id: assetId || 'UPLOAD-1',
        operating_mode: 'normal',
        sensor_quality: ['ok'],
        provenance: defaultProv
      };
      var units = (row && row.units && typeof row.units === 'object') ? row.units : null;
      TARGET_FIELDS.forEach(function (field) {
        var src = colMap[field];
        if (!src || row[src] === undefined || row[src] === '') return;
        if (numericSet[field]) {
          var n = Number(row[src]);
          if (Number.isFinite(n)) {
            if (contract && units && units[field]) {
              var conv = contract.convertValue(field, n, units[field]);
              if (conv && conv.ok) n = conv.value;
            }
            rec[field] = n;
          }
        } else {
          rec[field] = String(row[src]).trim();
        }
      });
      if (!rec.timestamp || isNaN(Date.parse(rec.timestamp))) {
        rec.timestamp = new Date(baseMs + idx * 60000).toISOString();
      }
      // Preserve missing channels as null instead of inventing fake voltage/ambient/valve defaults.
      if (rec.run_hours === undefined) rec.run_hours = Math.round((idx / 60) * 100) / 100;
      if (rec.starts_count === undefined) rec.starts_count = 1;
      return rec;
    });
  }

  function sampleCsv() {
    var lines = ['timestamp,operating_mode,flow_m3h,suction_kpa,discharge_kpa,vibration_mms,bearing_temp_c,motor_temp_c,motor_current_a,voltage_v,speed_rpm,valve_pct,ambient_temp_c'];
    var base = Date.UTC(2026, 11, 23, 8, 0, 0);
    for (var i = 0; i < 60; i++) {
      var wear = i > 24 ? (i - 24) / 36 : 0;
      lines.push([
        new Date(base + i * 60000).toISOString(),
        'normal',
        (52 - wear * 4 + Math.sin(i * 0.7) * 0.4).toFixed(2),
        (174 + Math.cos(i * 0.5) * 1.2).toFixed(1),
        (540 + Math.sin(i * 0.4) * 1.8).toFixed(1),
        (2.4 + wear * wear * 6.8 + Math.sin(i * 1.1) * 0.1).toFixed(3),
        (53 + wear * 22 + Math.cos(i * 0.6) * 0.3).toFixed(2),
        (69 + wear * 4 + Math.sin(i * 0.5) * 0.3).toFixed(2),
        (68 + wear * 4 + Math.cos(i * 0.8) * 0.4).toFixed(2),
        404,
        1798,
        78,
        22.0
      ].join(','));
    }
    return lines.join('\n');
  }

  return {
    TARGET_FIELDS: TARGET_FIELDS,
    parseCsv: parseCsv,
    parseInput: parseInput,
    autoMap: autoMap,
    normalizeRows: normalizeRows,
    sampleCsv: sampleCsv
  };
});

