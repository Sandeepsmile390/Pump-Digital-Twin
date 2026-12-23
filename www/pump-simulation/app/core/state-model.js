/* Canonical PumpTwin Runtime State Model.
   Strictly separates:
   1. source metadata (provenance, connectionState, channelAvailability)
   2. measuredState (raw validated sensor readings — null when missing/unavailable)
   3. derivedState (physics/twin model estimates — explicitly tagged MODEL ESTIMATE)
   4. visualSmoothing (display-only interpolation, never alters measured values)
   5. sessionBuffer (bounded history for trends & CSV/JSON export) */
(function (root) {
  'use strict';

  var UNITS = {
    rpmToRadS: function (rpm) { return rpm * Math.PI / 30; },
    radSToRpm: function (radS) { return radS * 30 / Math.PI; },
    lpmToM3s: function (lpm) { return lpm / 60000; },
    m3sToLpm: function (m3s) { return m3s * 60000; },
    m3hToLpm: function (m3h) { return m3h * (1000 / 60); },
    lpmToM3h: function (lpm) { return lpm * 0.06; },
    barToPa: function (bar) { return bar * 1e5; },
    paToBar: function (pa) { return pa / 1e5; },
    kpaToBar: function (kpa) { return kpa / 100; },
    gaugeKpaToAbsKpa: function (kpa) { return kpa + 101.325; },
    kwToW: function (kw) { return kw * 1000; },
    wToKw: function (w) { return w / 1000; },
    cToK: function (c) { return c + 273.15; },
    kToC: function (k) { return k - 273.15; }
  };

  function emptyMeasured() {
    return {
      timestamp: null,
      sequence: null,
      operating_mode: null,
      pressure_ref: 'gauge',
      flow_m3h: null,
      suction_kpa: null,
      discharge_kpa: null,
      vibration_mms: null,
      bearing_temp_c: null,
      motor_temp_c: null,
      fluid_temp_c: null,
      motor_current_a: null,
      voltage_v: null,
      speed_rpm: null,
      valve_pct: null,
      ambient_temp_c: null,
      is_cavitating: null,
      tripped: null,
      trip_reason: null,
      event_tag: null,
      scenario_label: null,
      sensor_quality: []
    };
  }

  function create() {
    var Contract = root.PumpDataContract || null;
    var state = {
      source: {
        provenance: Contract ? Contract.PROVENANCE.UNAVAILABLE : 'UNAVAILABLE',
        connectionState: 'disconnected', // 'disconnected' | 'connecting' | 'connected' | 'stale' | 'error'
        errorMessage: null,
        assetId: null,
        pumpType: null,
        scenarioLabel: null,
        isStaticBaseline: false,
        lastSampleTs: null,
        lastSampleMs: null,
        lastReceivedPerfMs: null,
        sequence: null,
        qualityFlags: ['unavailable'],
        availableChannels: [],
        missingChannels: Contract ? Contract.CHANNELS.slice() : [],
        convertedUnits: {}
      },
      measuredState: emptyMeasured(),
      derivedState: {
        source: 'UNAVAILABLE', // 'MEASURED' | 'MODEL ESTIMATE' | 'UNAVAILABLE'
        flowLpm: null,
        dischargeBar: null,
        suctionBar: null,
        eff: null,
        rpm: null,
        omegaRadS: 0,
        bearingTempC: null,
        motorTempC: null,
        fluidTempC: null,
        hydraulicPowerKw: null,
        shaftPowerKw: null,
        electricalPowerKw: null,
        npshAvailableM: null,
        npshRequiredM: null,
        npshMarginBar: null,
        isCavitating: null,
        deadHead: false,
        healthPct: null,
        assetStatus: 'UNAVAILABLE', // 'NORMAL' | 'WARNING' | 'CRITICAL' | 'TRIPPED' | 'UNAVAILABLE'
        starterState: 'STOPPED'     // 'STOPPED' | 'STARTING' | 'RUNNING' | 'TRIPPED' | 'LOCKED'
      },
      sessionBuffer: [],
      trendBuffer: [],
      maxSessionSamples: 600,
      maxTrendWindowMs: 60000
    };

    function applySample(record, quality, tsMs, nowPerfMs) {
      var m = emptyMeasured();
      Object.keys(m).forEach(function (k) {
        if (record[k] !== undefined) m[k] = record[k];
      });
      state.measuredState = m;
      state.source.provenance = record.provenance || 'HARDWARE';
      state.source.assetId = record.asset_id || state.source.assetId;
      state.source.pumpType = record.pump_type || state.source.pumpType;
      state.source.scenarioLabel = record.scenario_label || null;
      state.source.lastSampleTs = record.timestamp || null;
      state.source.lastSampleMs = Number.isFinite(tsMs) ? tsMs : null;
      state.source.lastReceivedPerfMs = nowPerfMs !== undefined ? nowPerfMs : (typeof performance !== 'undefined' ? performance.now() : Date.now());
      state.source.sequence = record.sequence !== undefined ? record.sequence : state.source.sequence;
      state.source.qualityFlags = quality && quality.flags ? quality.flags.slice() : ['ok'];
      state.source.availableChannels = quality && quality.availableChannels ? quality.availableChannels.slice() : [];
      state.source.missingChannels = quality && quality.missingChannels ? quality.missingChannels.slice() : [];
      state.source.convertedUnits = quality && quality.convertedUnits ? Object.assign({}, quality.convertedUnits) : {};
      state.source.errorMessage = null;
      if (state.source.provenance === 'BASELINE DATA') {
        state.source.connectionState = 'connected';
        state.source.isStaticBaseline = true;
      } else {
        state.source.connectionState = 'connected';
        state.source.isStaticBaseline = false;
      }
      state.sessionBuffer.push({ record: record, quality: quality || { flags: ['ok'] }, derived: null });
      if (state.sessionBuffer.length > state.maxSessionSamples) state.sessionBuffer.shift();
      return state.measuredState;
    }

    function pushTrendPoint(point, nowMs) {
      var t = nowMs !== undefined ? nowMs : Date.now();
      state.trendBuffer.push(Object.assign({ tMs: t }, point));
      var cutoff = t - state.maxTrendWindowMs;
      while (state.trendBuffer.length && state.trendBuffer[0].tMs < cutoff) {
        state.trendBuffer.shift();
      }
      if (state.trendBuffer.length > 240) state.trendBuffer.shift();
    }

    function markStale(reason) {
      if (state.source.connectionState === 'disconnected') return;
      state.source.connectionState = 'stale';
      state.source.errorMessage = reason || 'Feed stopped — displaying last valid sample as historical/stale.';
      if (state.source.qualityFlags.indexOf('stale') === -1) {
        state.source.qualityFlags = state.source.qualityFlags.filter(function (f) { return f !== 'ok'; });
        state.source.qualityFlags.push('stale');
      }
    }

    function clearSource() {
      state.source.provenance = 'UNAVAILABLE';
      state.source.connectionState = 'disconnected';
      state.source.errorMessage = null;
      state.source.assetId = null;
      state.source.scenarioLabel = null;
      state.source.isStaticBaseline = false;
      state.source.lastSampleTs = null;
      state.source.lastSampleMs = null;
      state.source.lastReceivedPerfMs = null;
      state.source.sequence = null;
      state.source.qualityFlags = ['unavailable'];
      state.source.availableChannels = [];
      state.source.missingChannels = Contract ? Contract.CHANNELS.slice() : [];
      state.source.convertedUnits = {};
      state.measuredState = emptyMeasured();
      state.trendBuffer.length = 0;
    }

    function attachDerivedToLast(derived) {
      if (!state.sessionBuffer.length) return;
      state.sessionBuffer[state.sessionBuffer.length - 1].derived = {
        hydraulicPowerKw: derived.hydraulicPowerKw,
        shaftPowerKw: derived.shaftPowerKw,
        npshMarginBar: derived.npshMarginBar,
        healthPct: derived.healthPct
      };
    }

    return {
      state: state,
      applySample: applySample,
      pushTrendPoint: pushTrendPoint,
      markStale: markStale,
      clearSource: clearSource,
      attachDerivedToLast: attachDerivedToLast,
      UNITS: UNITS
    };
  }

  var api = { create: create, UNITS: UNITS, emptyMeasured: emptyMeasured };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.PumpStateModel = api;
})(this);
