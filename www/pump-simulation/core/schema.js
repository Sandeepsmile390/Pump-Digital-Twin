/* PumpTwin telemetry schema: field units, valid ranges and quality rules.
   Ranges are configurable SIMULATOR placeholders, not engineering limits. */
(function (root) {
  'use strict';

  var FIELDS = {
    timestamp:        { type: 'datetime', unit: 'ISO-8601 UTC', required: true },
    asset_id:         { type: 'string',   unit: '',              required: true },
    operating_mode:   { type: 'enum',     unit: '',              required: true,
                        values: ['off', 'normal', 'high_demand', 'low_flow', 'maintenance'] },
    flow_m3h:         { unit: 'm³/h',   min: 0,   max: 140, normal: [28, 78] },
    suction_kpa:      { unit: 'kPa',    min: 15,  max: 320, normal: [95, 210] },
    discharge_kpa:    { unit: 'kPa',    min: 40,  max: 820, normal: [150, 480] },
    vibration_mms:    { unit: 'mm/s',   min: 0,   max: 40,  normal: [0.6, 3.4] },
    bearing_temp_c:   { unit: '°C',     min: -20, max: 140, normal: [32, 62] },
    motor_temp_c:     { unit: '°C',     min: -20, max: 160, normal: [38, 86] },
    fluid_temp_c:     { unit: '°C',     min: -20, max: 200, normal: [15, 55] },
    pressure_ref:     { type: 'enum',   unit: '', values: ['gauge', 'absolute'] },
    motor_current_a:  { unit: 'A',      min: 0,   max: 140, normal: [33, 92] },
    voltage_v:        { unit: 'V',      min: 330, max: 460, normal: [395, 415] },
    speed_rpm:        { unit: 'rpm',    min: 0,   max: 3200, normal: [1150, 2980] },
    valve_pct:        { unit: '% open', min: 0,   max: 100, normal: [35, 100] },
    ambient_temp_c:   { unit: '°C',     min: -10, max: 55,  normal: [12, 36] },
    run_hours:        { unit: 'h',      min: 0,   max: 200000, normal: [0, 60000] },
    starts_count:     { unit: 'count',  min: 0,   max: 100000, normal: [0, 4000] },
    sensor_quality:   { type: 'flags',  unit: '',  required: true }
  };

  // Sensor-quality flags the ingestion layer can raise.
  var QUALITY_FLAGS = ['ok', 'missing', 'stale', 'stuck', 'noisy', 'out_of_range', 'implausible', 'duplicate', 'out_of_order'];

  // Derived channels are computed, never silently assumed to exist upstream.
  var DERIVED = {
    diff_pressure_kpa: { from: ['discharge_kpa', 'suction_kpa'], unit: 'kPa',
                         formula: 'discharge_kpa - suction_kpa' },
    flow_rel:          { unit: 'ratio', note: 'flow relative to the mode-conditional expectation' }
  };

  var NUMERIC = ['flow_m3h', 'suction_kpa', 'discharge_kpa', 'vibration_mms', 'bearing_temp_c',
                 'motor_temp_c', 'motor_current_a', 'voltage_v', 'speed_rpm', 'valve_pct',
                 'ambient_temp_c', 'run_hours', 'starts_count'];

  // Minimal record used for the inference feature path (brief §5).
  var MVP_CHANNELS = ['timestamp', 'asset_id', 'operating_mode', 'speed_rpm', 'flow_m3h',
                      'discharge_kpa', 'vibration_mms', 'bearing_temp_c', 'motor_current_a',
                      'sensor_quality'];

  function inRange(field, value) {
    var f = FIELDS[field];
    if (!f) return true;
    if (typeof value !== 'number' || !isFinite(value)) return false;
    if (f.min !== undefined && value < f.min) return false;
    if (f.max !== undefined && value > f.max) return false;
    return true;
  }

  var Schema = {
    FIELDS: FIELDS,
    QUALITY_FLAGS: QUALITY_FLAGS,
    DERIVED: DERIVED,
    NUMERIC: NUMERIC,
    MVP_CHANNELS: MVP_CHANNELS,
    inRange: inRange,
    describe: function () {
      return NUMERIC.map(function (k) {
        var f = FIELDS[k];
        return { field: k, unit: f.unit, min: f.min, max: f.max, normal: f.normal };
      });
    }
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = Schema;
  root.PumpSchema = Schema;
})(this);