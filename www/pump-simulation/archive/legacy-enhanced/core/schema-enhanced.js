/* === ENHANCED SCHEMA WITH TYPE VALIDATION ===
    Comprehensive telemetry schema with proper type checking,
    range validation, and prop-type-like validation for all parameters.
    brief §5: Data schema with 12 fields, units, ranges, and quality flags.
*/

(function (root) {
  'use strict';

  // ============================================
  // Field Definitions with Validation Rules
  // ============================================

  var FIELDS = {
    // Core identity fields
    timestamp: {
      type: 'datetime',
      unit: 'ISO-8601 UTC',
      required: true,
      validate: function(v) {
        return typeof v === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/.test(v);
      },
      errorMessage: 'Invalid timestamp format. Expected ISO-8601 UTC string.'
    },
    asset_id: {
      type: 'string',
      unit: '',
      required: true,
      validate: function(v) {
        return typeof v === 'string' && v.length > 0 && v.length <= 50;
      },
      errorMessage: 'Invalid asset_id. Expected non-empty string (max 50 chars).'
    },
    operating_mode: {
      type: 'enum',
      unit: '',
      required: true,
      values: ['off', 'normal', 'high_demand', 'low_flow', 'maintenance'],
      validate: function(v) {
        return typeof v === 'string' && FIELDS.operating_mode.values.indexOf(v) !== -1;
      },
      errorMessage: 'Invalid operating_mode. Expected one of: off, normal, high_demand, low_flow, maintenance.'
    },

    // Operational channels
    flow_m3h: {
      type: 'flow',
      unit: 'm³/h',
      min: 0,
      max: 140,
      normal: [28, 78],
      validate: function(v) {
        return typeof v === 'number' && isFinite(v) && v >= 0 && v <= 140;
      },
      errorMessage: 'Invalid flow_m3h. Expected number between 0 and 140 m³/h.'
    },
    suction_kpa: {
      type: 'pressure',
      unit: 'kPa',
      min: 15,
      max: 320,
      normal: [95, 210],
      validate: function(v) {
        return typeof v === 'number' && isFinite(v) && v >= 15 && v <= 320;
      },
      errorMessage: 'Invalid suction_kpa. Expected number between 15 and 320 kPa.'
    },
    discharge_kpa: {
      type: 'pressure',
      unit: 'kPa',
      min: 40,
      max: 820,
      normal: [150, 480],
      validate: function(v) {
        return typeof v === 'number' && isFinite(v) && v >= 40 && v <= 820;
      },
      errorMessage: 'Invalid discharge_kpa. Expected number between 40 and 820 kPa.'
    },
    vibration_mms: {
      type: 'vibration',
      unit: 'mm/s',
      min: 0,
      max: 40,
      normal: [0.6, 3.4],
      validate: function(v) {
        return typeof v === 'number' && isFinite(v) && v >= 0 && v <= 40;
      },
      errorMessage: 'Invalid vibration_mms. Expected number between 0 and 40 mm/s.'
    },
    bearing_temp_c: {
      type: 'temperature',
      unit: '°C',
      min: -20,
      max: 140,
      normal: [32, 62],
      validate: function(v) {
        return typeof v === 'number' && isFinite(v) && v >= -20 && v <= 140;
      },
      errorMessage: 'Invalid bearing_temp_c. Expected number between -20 and 140 °C.'
    },
    motor_temp_c: {
      type: 'temperature',
      unit: '°C',
      min: -20,
      max: 160,
      normal: [38, 86],
      validate: function(v) {
        return typeof v === 'number' && isFinite(v) && v >= -20 && v <= 160;
      },
      errorMessage: 'Invalid motor_temp_c. Expected number between -20 and 160 °C.'
    },
    motor_current_a: {
      type: 'current',
      unit: 'A',
      min: 0,
      max: 140,
      normal: [33, 92],
      validate: function(v) {
        return typeof v === 'number' && isFinite(v) && v >= 0 && v <= 140;
      },
      errorMessage: 'Invalid motor_current_a. Expected number between 0 and 140 A.'
    },
    voltage_v: {
      type: 'voltage',
      unit: 'V',
      min: 330,
      max: 460,
      normal: [395, 415],
      validate: function(v) {
        return typeof v === 'number' && isFinite(v) && v >= 330 && v <= 460;
      },
      errorMessage: 'Invalid voltage_v. Expected number between 330 and 460 V.'
    },
    speed_rpm: {
      type: 'speed',
      unit: 'rpm',
      min: 0,
      max: 3200,
      normal: [1150, 2980],
      validate: function(v) {
        return typeof v === 'number' && isFinite(v) && v >= 0 && v <= 3200;
      },
      errorMessage: 'Invalid speed_rpm. Expected number between 0 and 3200 rpm.'
    },
    valve_pct: {
      type: 'percentage',
      unit: '% open',
      min: 0,
      max: 100,
      normal: [35, 100],
      validate: function(v) {
        return typeof v === 'number' && isFinite(v) && v >= 0 && v <= 100;
      },
      errorMessage: 'Invalid valve_pct. Expected number between 0 and 100 %.'
    },
    ambient_temp_c: {
      type: 'temperature',
      unit: '°C',
      min: -10,
      max: 55,
      normal: [12, 36],
      validate: function(v) {
        return typeof v === 'number' && isFinite(v) && v >= -10 && v <= 55;
      },
      errorMessage: 'Invalid ambient_temp_c. Expected number between -10 and 55 °C.'
    },
    run_hours: {
      type: 'accumulated',
      unit: 'h',
      min: 0,
      max: 200000,
      normal: [0, 60000],
      validate: function(v) {
        return typeof v === 'number' && isFinite(v) && v >= 0 && v <= 200000;
      },
      errorMessage: 'Invalid run_hours. Expected number between 0 and 200000 h.'
    },
    starts_count: {
      type: 'count',
      unit: 'count',
      min: 0,
      max: 100000,
      normal: [0, 4000],
      validate: function(v) {
        return Number.isInteger(v) || (typeof v === 'number' && isFinite(v)) && v >= 0 && v <= 100000;
      },
      errorMessage: 'Invalid starts_count. Expected non-negative integer.'
    },
    sensor_quality: {
      type: 'flags',
      unit: '',
      required: true,
      validate: function(v) {
        return Array.isArray(v) && v.every(function(f) {
          return typeof f === 'string' && QUALITY_FLAGS.indexOf(f) !== -1;
        });
      },
      errorMessage: 'Invalid sensor_quality. Expected array of valid quality flags.'
    }
  };

  // Quality flags definition
  var QUALITY_FLAGS = ['ok', 'missing', 'stale', 'stuck', 'noisy', 'out_of_range', 'implausible', 'duplicate', 'out_of_order'];

  // ============================================
  // Derived Channels
  // ============================================

  var DERIVED = {
    diff_pressure_kpa: {
      from: ['discharge_kpa', 'suction_kpa'],
      unit: 'kPa',
      formula: 'discharge_kpa - suction_kpa',
      compute: function(rec) {
        if (rec.discharge_kpa !== undefined && rec.suction_kpa !== undefined) {
          return rec.discharge_kpa - rec.suction_kpa;
        }
        return null;
      }
    },
    flow_rel: {
      unit: 'ratio',
      note: 'flow relative to the mode-conditional expectation',
      compute: function(rec) {
        if (rec.operating_mode && rec.flow_m3h !== undefined) {
          var modeNorm = getModeNormal(rec.operating_mode, 'flow_m3h');
          if (modeNorm) return rec.flow_m3h / modeNorm;
        }
        return null;
      }
    }
  };

  // ============================================
  // Helper Functions
  // ============================================

  // Get normal range for a channel in a specific mode
  function getModeNormal(mode, channel) {
    var modeDefaults = {
      normal: { flow_m3h: 53, suction_kpa: 155, discharge_kpa: 310, vibration_mms: 2.0,
                bearing_temp_c: 47, motor_temp_c: 62, motor_current_a: 62, speed_rpm: 2065,
                valve_pct: 68, ambient_temp_c: 24 },
      high_demand: { flow_m3h: 74, suction_kpa: 180, discharge_kpa: 380, vibration_mms: 3.2,
                     bearing_temp_c: 70, motor_temp_c: 85, motor_current_a: 110, speed_rpm: 2552,
                     valve_pct: 92, ambient_temp_c: 26 },
      low_flow: { flow_m3h: 35, suction_kpa: 140, discharge_kpa: 280, vibration_mms: 1.5,
                  bearing_temp_c: 42, motor_temp_c: 55, motor_current_a: 45, speed_rpm: 1650,
                  valve_pct: 38, ambient_temp_c: 22 },
      off: { flow_m3h: 0, suction_kpa: 100, discharge_kpa: 100, vibration_mms: 0.1,
             bearing_temp_c: 28, motor_temp_c: 30, motor_current_a: 0, speed_rpm: 0,
             valve_pct: 20, ambient_temp_c: 22 },
      maintenance: { flow_m3h: 0, suction_kpa: 0, discharge_kpa: 0, vibration_mms: 0,
                     bearing_temp_c: 0, motor_temp_c: 0, motor_current_a: 0, speed_rpm: 0,
                     valve_pct: 0, ambient_temp_c: 22 }
    };

    var modeData = modeDefaults[mode];
    return modeData ? modeData[channel] : null;
  }

  // Validate a complete record against the schema
  function validateRecord(rec) {
    var errors = [];
    var cleaned = {};

    // Check required fields
    for (var field in FIELDS) {
      var fieldDef = FIELDS[field];

      // Required field check
      if (fieldDef.required && (rec[field] === undefined || rec[field] === null)) {
        errors.push({
          field: field,
          message: fieldDef.errorMessage || 'Required field missing.'
        });
        continue; // Skip further validation if required and missing
      }

      // Skip validation for optional fields that are undefined
      if (rec[field] === undefined || rec[field] === null) {
        if (!fieldDef.required) {
          // Set default or mark as missing
          cleaned[field] = null;
          continue;
        }
        // Already added error above for required fields
        continue;
      }

      // Type and value validation
      if (!fieldDef.validate(rec[field])) {
        errors.push({
          field: field,
          message: fieldDef.errorMessage || 'Invalid value for ' + field
        });
        // Still add to cleaned with null for downstream processing
        cleaned[field] = null;
        continue;
      }

      // Store cleaned value
      cleaned[field] = rec[field];
    }

    // Compute derived channels
    if (DERIVED.diff_pressure_kpa.compute) {
      var dp = DERIVED.diff_pressure_kpa.compute(cleaned);
      if (dp !== null) cleaned.diff_pressure_kpa = dp;
    }

    if (DERIVED.flow_rel.compute) {
      var fr = DERIVED.flow_rel.compute(cleaned);
      if (fr !== null) cleaned.flow_rel = fr;
    }

    return {
      valid: errors.length === 0,
      errors: errors,
      cleaned: cleaned,
      qualityFlags: rec?.sensor_quality || ['ok']
    };
  }

  // Validate individual field
  function validateField(field, value) {
    var fieldDef = FIELDS[field];
    if (!fieldDef) return { valid: false, error: 'Unknown field: ' + field };

    if (!fieldDef.validate(value)) {
      return {
        valid: false,
        error: fieldDef.errorMessage || 'Invalid value for ' + field
      };
    }

    return { valid: true, value: value };
  }

  // Get schema description
  function describeSchema() {
    return NUMERIC.map(function(k) {
      var f = FIELDS[k];
      return {
        field: k,
        unit: f.unit,
        min: f.min,
        max: f.max,
        normal: f.normal,
        type: f.type
      };
    });
  }

  // Get all quality flags
  function getQualityFlags() {
    return QUALITY_FLAGS;
  }

  // ============================================
  // Numeric Fields List (for backwards compatibility)
  // ============================================

  var NUMERIC = ['flow_m3h', 'suction_kpa', 'discharge_kpa', 'vibration_mms', 'bearing_temp_c',
                 'motor_temp_c', 'motor_current_a', 'voltage_v', 'speed_rpm', 'valve_pct',
                 'ambient_temp_c', 'run_hours', 'starts_count'];

  // ============================================
  // Schema Export
  // ============================================

  var Schema = {
    FIELDS: FIELDS,
    QUALITY_FLAGS: QUALITY_FLAGS,
    DERIVED: DERIVED,
    NUMERIC: NUMERIC,
    MVP_CHANNELS: ['timestamp', 'asset_id', 'operating_mode', 'speed_rpm', 'flow_m3h',
      'discharge_kpa', 'vibration_mms', 'bearing_temp_c', 'motor_current_a', 'sensor_quality'],
    validateRecord: validateRecord,
    validateField: validateField,
    describeSchema: describeSchema,
    getQualityFlags: getQualityFlags,
    inRange: function(field, value) {
      var f = FIELDS[field];
      if (!f) return true;
      if (typeof value !== 'number' || !isFinite(value)) return false;
      if (f.min !== undefined && value < f.min) return false;
      if (f.max !== undefined && value > f.max) return false;
      return true;
    }
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = Schema;
  root.PumpSchemaEnhanced = Schema;

})(this);
