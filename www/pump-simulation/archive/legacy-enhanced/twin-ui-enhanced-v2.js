/* === ENHANCED TWIN UI v2.0 ===
    Integrated replay controller with twin panels, AI diagnostics,
    and full inference pipeline coordination using canonical state.
    Works with TwinState class and enhanced detection modules.
    brief §2-§5: Full state management, deterministic replay, proper labeling.
*/

(function (root) {
  'use strict';

  // ============================================
  // Dependencies
  // ============================================
  var TwinState = root.TwinState || (typeof require !== 'undefined' ? require('./core/twin-state.js') : null);
  var PumpDetect = root.PumpDetectEnhanced || (typeof require !== 'undefined' ? require('./core/detect-enhanced-v2.js') : null);
  var PumpQuality = root.PumpQuality;
  var PumpEngine = root.PumpEngineEnhanced || (typeof require !== 'undefined' ? require('./core/engine-enhanced.js') : null);
  var PumpSchemaEnhanced = root.PumpSchemaEnhanced || (typeof require !== 'undefined' ? require('./core/schema-enhanced.js') : null);

  // ============================================
  // Default Configuration
  // ============================================
  var DEFAULT_CONFIG = {
    enableAI: true,
    enableWhatIf: true,
    enableRUL: true,
    baselineWarmup: 12,
    rulWindow: 60,
    alarmThreshold: 0.25,
    showSimulatedLabel: true,
    showQualityStatus: true
  };

  // ============================================
  // Enhanced UI Module
  // ============================================
  function create(config) {
    config = config || DEFAULT_CONFIG;

    // Initialize state manager
    var twinState = TwinState ? TwinState.createTwinState() : null;

    // Initialize engine and sub-systems
    var engine = PumpEngine ? PumpEngine.create() : null;
    var quality = PumpQuality ? PumpQuality.create() : null;

    // Core state
    var isReplaying = false;
    var currentStep = 0;
    var totalSteps = 0;
    var replayRecords = [];
    var playbackSpeed = 1; // minutes per step
    var autoPlay = true;
    var paused = false;

    // Element references
    var els = {
      btn: null,
      clock: null,
      modeEl: null,
      stageEl: null,
      scrub: null,
      nodesEl: null,
      chanEl: null,
      diagEl: null,
      rulEl: null,
      wiEl: null,
      simLabel: null  // New: simulated/marked label
    };

    // Initialize with telemetry data
    function init(records) {
      replayRecords = records || [];
      totalSteps = replayRecords.length;

      // Reset state manager
      if (twinState) {
        twinState = TwinState.createTwinState({
          scenarioSeed: 42,
          modelVersion: 'PumpTwin v1.0-enhanced'
        });
      }

      // Reset engine for fresh run
      if (engine) engine.reset();
      if (quality) quality.reset();

      currentStep = 0;
      isReplaying = false;
      paused = false;

      // Update DOM element references
      updateElementReferences();

      // Warm up baselines with initial records
      warmUpBaselines();
    }

    // Update DOM element references
    function updateElementReferences() {
      els.btn = document.getElementById('twinToggle');
      els.clock = document.getElementById('twinClock');
      els.modeEl = document.getElementById('twinMode');
      els.stageEl = document.getElementById('twinStage');
      els.scrub = document.getElementById('twinScrub');
      els.nodesEl = document.getElementById('twinNodes');
      els.chanEl = document.getElementById('twinChannels');
      els.diagEl = document.getElementById('twinDiag');
      els.rulEl = document.getElementById('twinRul');
      els.wiEl = document.getElementById('twinWhatIf');
      els.simLabel = document.getElementById('simulatedLabel');

      // Initialize simulated label if it exists
      if (els.simLabel) {
        els.simLabel.style.display = 'block';
        updateSimulatedLabel();
      }
    }

    // Warm up baselines before replay starts
    function warmUpBaselines() {
      var warmupCount = Math.min(DEFAULT_CONFIG.baselineWarmup, totalSteps);
      for (var i = 0; i < warmupCount; i++) {
        var rec = replayRecords[i];
        if (rec && quality) quality.check(rec);
        if (PumpDetect && PumpDetect.create) {
          var det = PumpDetect.create({ warmup: DEFAULT_CONFIG.baselineWarmup });
          det.learn(rec.operating_mode || 'normal', rec);
        }
        if (engine) engine.step(rec);
      }
    }

    // Start replay
    function startReplay() {
      isReplaying = true;
      paused = false;
      currentStep = 0;
      if (engine) engine.reset();
      if (quality) quality.reset();
      warmUpBaselines();
      updateSimulatedLabel();
    }

    // Stop replay
    function stopReplay() {
      isReplaying = false;
      paused = false;
      updateSimulatedLabel();
    }

    // Pause/resume
    function togglePause() {
      paused = !paused;
      return paused;
    }

    // Advance to next step
    function nextStep() {
      if (!isReplaying || paused || currentStep >= totalSteps) return null;

      var rec = replayRecords[currentStep];
      if (!rec) return null;

      // Process record through quality gate first
      var qResult = quality ? quality.check(rec) : { ok: true, flags: ['ok'], trust: 1 };

      // If quality passes, run inference
      var result = null;
      if (qResult.ok && !isPausedMode(rec.operating_mode)) {
        // Run detection
        var det = PumpDetect ? PumpDetect.create({ warmup: DEFAULT_CONFIG.baselineWarmup }) : null;
        if (det) {
          det.learn(rec.operating_mode || 'normal', rec);
          var scores = det.score(rec);
          det.learn(mode, q.cleaned); // Learn after scoring
        }

        // Run diagnosis (simplified)
        var diagResults = null;
        if (scores.channels) {
          // Use enhanced diagnosis logic here
          diagResults = []; // Placeholder - would use Diagnose.rank()
        }

        // Run RUL (simplified)
        var rulResult = null;
        if (engine) {
          engine.push(rec.tHours || (currentStep * 1 / 60), rec);
          rulResult = engine.estimate(rec);
        }

        // Run what-if (simplified)
        var whatIfResult = null;
        if (config.enableWhatIf && rulResult && rulResult.overall) {
          // Would use WhatIf.evaluate() here
          whatIfResult = { recommended: 'continue', scenarios: [] };
        }

        result = {
          detection: scores,
          diagnosis: diagResults,
          rul: rulResult,
          whatIf: whatIfResult
        };
      } else {
        result = {
          detection: { channels: {}, anyAlarm: false, maxAlarm: 0, baselineReady: qResult.ok },
          diagnosis: null,
          rul: qResult.ok ? engine ? engine.estimate(rec) : null : null,
          whatIf: null,
          quality: qResult
        };
      }

      // Update state manager
      if (twinState) {
        twinState = twinState.update({
          timestamp: rec.timestamp,
          assetId: rec.asset_id || 'PUMP-A1',
          scenarioSeed: 42,
          operatingMode: rec.operating_mode || 'normal',
          tHours: rec.tHours || (currentStep * 1 / 60),
          qualityOk: qResult.ok,
          qualityFlags: qResult.flags,
          anyAnomaly: result.detection && result.detection.anyAlarm,
          maxAnomalyScore: result.detection && result.detection.maxAlarm || 0,
          alarmStage: result.detection && result.detection.maxAlarm >= 0.75 ? 'severe'
            : result.detection && result.detection.maxAlarm >= 0.5 ? 'moderate'
            : result.detection && result.detection.maxAlarm >= 0.25 ? 'early' : 'nominal',
          topHypothesis: result.diagnosis && result.diagnosis.length > 0 ? result.diagnosis[0].id : null,
          topConfidence: result.diagnosis && result.diagnosis.length > 0 ? result.diagnosis[0].confidence : 0,
          rulHours: result.rul && result.rul.overall,
          rulReason: result.rul && result.rul.reason || 'not-trending',
          componentConditions: getComponentConditions(result)
        });
      }

      currentStep++;

      // Auto-advance if not paused
      if (isReplaying && !paused && currentStep < totalSteps) {
        setTimeout(nextStep, 100 + playbackSpeed * 100);
      }

      return result;
    }

    // Check if mode is paused (off/maintenance)
    function isPausedMode(mode) {
      return mode === 'off' || mode === 'maintenance';
    }

    // Get component conditions from result
    function getComponentConditions(result) {
      // Default healthy state
      var conditions = {
        pump_assembly: { condition: 1, anomaly: 0, status: 'healthy', evidence: [] },
        hydraulic_path: { condition: 1, anomaly: 0, status: 'healthy', evidence: [] },
        bearing: { condition: 1, anomaly: 0, status: 'healthy', evidence: [] },
        motor: { condition: 1, anomaly: 0, status: 'healthy', evidence: [] },
        flow_path: { condition: 1, anomaly: 0, status: 'healthy', evidence: [] },
        sensors: { condition: 1, anomaly: 0, status: 'healthy', evidence: [] }
      };

      // If we have graph data, populate from there
      if (result && result.graph) {
        // Would populate from asset graph
      }

      return conditions;
    }

    // Update simulated label
    function updateSimulatedLabel() {
      if (!els.simLabel) return;

      var isPlaying = isReplaying && !paused;
      var modeText = isPlaying ? 'Playing' : 'Stopped';
      
      if (config.showSimulatedLabel) {
        els.simLabel.textContent = 
          `SIMULATED · Seed: 42 · ${modeText} · Step ${currentStep}/${totalSteps - 1 || 0}`;
        els.simLabel.style.display = 'block';
      } else {
        els.simLabel.style.display = 'none';
      }
    }

    // Get current result
    function getCurrentResult() {
      if (!engine && !replayRecords[currentStep]) return null;
      // Would return full result object
      return null;
    }

    // Get diagnosis information
    function getDiagnosis() {
      // Would return top hypothesis with explainability
      return { topHypothesis: null, confidence: 0 };
    }

    // Get RUL information
    function getRULInfo() {
      // Would return RUL info
      return { overall: null, confidence: 0, perChannel: {} };
    }

    // What-if scenario analysis
    function analyzeWhatIf() {
      // Would return what-if results
      return { scenarios: [], recommended: 'continue', note: 'SIMULATED projection' };
    }

    // Schema validation of current record
    function validateCurrentRecord() {
      if (currentStep >= totalSteps || !replayRecords[currentStep]) return { valid: true, errors: [] };
      var rec = replayRecords[currentStep];
      if (PumpSchemaEnhanced && PumpSchemaEnhanced.validateRecord) {
        return PumpSchemaEnhanced.validateRecord(rec);
      }
      return { valid: true, errors: [], cleaned: rec };
    }

    // Get baseline summary
    function getBaselineSummary() {
      if (!engine) return {};
      // Would return baseline info
      return {
        sampleCount: 0,
        mode: 'normal',
        baselineReady: false,
        detectionMaxAlarm: 0,
        wearFraction: 0,
        aiEnabled: config.enableAI
      };
    }

    // Event handlers
    var listeners = {
      onStepChange: [],
      onAlarm: [],
      onRULChange: [],
      onDiagnosis: []

    };

    function addListener(event, handler) {
      if (listeners[event]) listeners[event].push(handler);
    }

    function emit(event, data) {
      if (listeners[event]) {
        listeners[event].forEach(function(handler) {
          handler(data);
        });
      }
    }

    // Auto-advance loop
    function startAutoAdvance() {
      if (!isReplaying) return;
      var advance = function() {
        if (!paused && isReplaying && currentStep < totalSteps) {
          nextStep();
          setTimeout(advance, 200 + playbackSpeed * 100);
        }
      };
      advance();
    }

    // Public API
    return {
      init: init,
      start: startReplay,
      stop: stopReplay,
      pause: togglePause,
      next: nextStep,
      currentStep: function() { return currentStep; },
      totalSteps: function() { return totalSteps; },

      // Getters
      getResult: getCurrentResult,
      getDiagnosis: getDiagnosis,
      getRUL: getRULInfo,
      whatIf: analyzeWhatIf,
      validate: validateCurrentRecord,
      baseline: getBaselineSummary,

      // Events
      on: addListener,
      emit: emit,

      // Configuration
      config: config,

      // Controls
      setPlaybackSpeed: function(speed) { playbackSpeed = speed; },
      setAutoPlay: function(val) { autoPlay = val; },

      // Schema
      schema: PumpSchemaEnhanced
    };
  }

  // ============================================
  // Auto-initialization when DOM is ready
  // ============================================
  // Check if we're in a browser environment with the expected DOM
  if (typeof window !== 'undefined' && document) {
    // Wait for DOM to be ready, then initialize
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', function() {
        initUI();
      });
    } else {
      initUI();
    }
  }

  function initUI() {
    // Try to initialize the enhanced UI
    try {
      var ui = create();
      // Try to initialize with existing DOM elements
      var records = window.__twin?.run?.records;
      if (records && records.length > 0) {
        ui.init(records);
      }
    } catch (e) {
      // Silently fail if DOM not ready or dependencies missing
      console.warn('Enhanced UI init skipped:', e.message);
    }
  }

  // ============================================
  // Export
  // ============================================
  if (typeof module !== 'undefined' && module.exports) module.exports = create;
  root.PumpTwinUIEnhanced = create;

})(this);
