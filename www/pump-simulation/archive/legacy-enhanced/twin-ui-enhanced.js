/* === ENHANCED TWIN UI ===
    Integrated replay controller with twin panels, AI diagnostics,
    and full inference pipeline coordination.
    Works with all enhanced core modules.
*/

(function (root) {
  'use strict';

  // Dependencies
  var PumpEngine = root.PumpEngineEnhanced || (typeof require !== 'undefined' ? require('./core/engine-enhanced.js') : null);
  var PumpQuality = root.PumpQuality;
  var PumpDetect = root.PumpDetectEnhanced || (typeof require !== 'undefined' ? require('./core/detect-enhanced.js') : null);
  var PumpDiagnose = root.PumpDiagnoseEnhanced || (typeof require !== 'undefined' ? require('./core/diagnose-enhanced.js') : null);
  var PumpRUL = root.PumpRUL;
  var PumpWhatIf = root.PumpWhatIf;
  var PumpSchemaEnhanced = root.PumpSchemaEnhanced || (typeof require !== 'undefined' ? require('./core/schema-enhanced.js') : null);

  // Default configuration
  var DEFAULT_CONFIG = {
    enableAI: true,
    enableWhatIf: true,
    enableRUL: true,
    baselineWarmup: 12,
    rulWindow: 60,
    alarmThreshold: 0.25
  };

  function create(config) {
    config = config || DEFAULT_CONFIG;

    // Initialize engine
    var engine = PumpEngine ? PumpEngine.create() : null;
    var quality = PumpQuality ? PumpQuality.create() : null;

    // State
    var isReplaying = false;
    var currentStep = 0;
    var totalSteps = 0;
    var replayRecords = [];
    var groundTruth = [];
    var playbackSpeed = 1; // minutes per step
    var autoPlay = true;
    var paused = false;

    // Initialize with telemetry data
    function init(records, truth) {
      replayRecords = records || [];
      groundTruth = truth || [];
      totalSteps = replayRecords.length;

      // Reset engine for fresh run
      if (engine) engine.reset();
      if (quality) quality.reset();

      currentStep = 0;
      isReplaying = false;
      paused = false;

      // Warm up baselines with initial records
      warmUpBaselines();
    }

    // Warm up baselines before replay starts
    function warmUpBaselines() {
      var warmupCount = Math.min(DEFAULT_CONFIG.baselineWarmup, totalSteps);
      for (var i = 0; i < warmupCount; i++) {
        var rec = replayRecords[i];
        if (rec) {
          // Run quality gate
          if (quality) quality.check(rec);
          // Learn detection baselines
          if (PumpDetect && PumpDetect.create) {
            var det = PumpDetect.create({ warmup: DEFAULT_CONFIG.baselineWarmup });
            det.learn(rec.operating_mode || 'normal', rec);
          }
          // Learn RUL baselines
          if (PumpRUL && PumpRUL.create) {
            var rul = PumpRUL.create();
          }
        }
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
    }

    // Stop replay
    function stopReplay() {
      isReplaying = false;
      paused = false;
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

      // Process record through engine
      var result = engine ? engine.step(rec) : null;

      // Update UI state
      currentStep++;

      // Auto-advance if not paused
      if (isReplaying && !paused && currentStep < totalSteps) {
        setTimeout(nextStep, 100); // Small delay for UI update
      }

      return result;
    }

    // Get current step result
    function getCurrentResult() {
      if (engine) {
        var state = engine.snapshot();
        return {
          step: currentStep,
          record: replayRecords[currentStep - 1],
          result: state,
          mode: state.mode,
          anyAlarm: state.detection ? state.detection.anyAlarm : false,
          maxAlarm: state.detection ? state.detection.maxAlarm : 0,
          stage: state.stage,
          summary: state.summary,
          wear: state.wear || 0,
          rul: state.rul ? state.rul.overall : null,
          confidence: state.rul ? state.rul.confidence : 0
        };
      }
      return null;
    }

    // Get diagnosis information
    function getDiagnosis() {
      if (!engine || !engine.step) return null;

      var result = getCurrentResult();
      if (!result || !result.result) return null;

      var diag = result.result.diagnosis;
      if (!diag) return { topHypothesis: null, confidence: 0 };

      // Return top hypothesis with explainability
      return {
        topHypothesis: diag[0] ? {
          id: diag[0].id,
          label: diag[0].label,
          component: diag[0].component,
          score: diag[0].score,
          confidence: diag[0].confidence,
          rationale: diag[0].rationale,
          aiExplain: diag[0].aiExplain,
          patternType: diag[0].patternType,
          patternStrength: diag[0].patternStrength
        } : null,
        allHypotheses: diag.map(function(h) {
          return {
            id: h.id,
            label: h.label,
            component: h.component,
            score: h.score,
            confidence: h.confidence,
            rationale: h.rationale,
            aiExplain: h.aiExplain,
            patternStrength: h.patternStrength,
            patternType: h.patternType
          };
        })
      };
    }

    // Get RUL information
    function getRULInfo() {
      if (!engine) return null;

      var result = getCurrentResult();
      if (!result || !result.result) return { overall: null, confidence: 0, perChannel: {} };

      var rul = result.result.rul;
      var wear = result.result.wear || 0;

      return {
        overall: rul ? rul.overall : null,
        confidence: rul ? rul.confidence : 0,
        ruling: rul ? rul.ruling : null,
        reason: rul ? rul.reason : 'unknown',
        perChannel: rul && rul.perChannel ? Object.keys(rul.perChannel).map(function(ch) {
          return {
            channel: ch,
            rulHours: rul.perChannel[ch] && rul.perChannel[ch].rulHours,
            confidence: rul.perChannel[ch] && rul.perChannel[ch].confidence,
            reason: rul.perChannel[ch] && rul.perChannel[ch].reason
          };
        }) : [],
        wearFraction: wear,
        remainingHours: rul ? rul.overall : null
      };
    }

    // What-if scenario analysis
    function analyzeWhatIf() {
      if (!engine || !PumpWhatIf || !PumpWhatIf.evaluate) return { scenarios: [], recommended: 'continue' };

      var result = getCurrentResult();
      if (!result || !result.result) return { scenarios: [], recommended: 'continue' };

      var cond = result.result.graph && result.result.graph.pump_assembly
        ? result.result.graph.pump_assembly.condition : 1;

      var rate = (result.result.rul && result.result.rul.overall && result.result.rul.overall > 0)
        ? (1 - cond) / result.result.rul.overall : 0.004;

      var topHypothesis = result.result.diagnosis && result.result.diagnosis[0]
        ? result.result.diagnosis[0].id : null;

      var ctx = {
        rulHours: result.result.rul ? result.result.rul.overall : null,
        ratePerHour: rate,
        wear: 1 - cond,
        risk: result.result.detection ? result.result.detection.maxAlarm : 0,
        condition: cond,
        topHypothesis: topHypothesis
      };

      try {
        var whatIfResult = PumpWhatIf.evaluate(ctx);
        return {
          scenarios: whatIfResult.scenarios,
          ranked: whatIfResult.ranked,
          recommended: whatIfResult.recommended || 'continue',
          note: whatIfResult.note || 'SIMULATED projection'
        };
      } catch (e) {
        return { scenarios: [], recommended: 'continue', note: 'What-if error: ' + e.message };
      }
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

      var state = engine.snapshot();
      var det = PumpDetect ? PumpDetect.create() : null;

      return {
        sampleCount: state.samples || 0,
        mode: state.mode || 'normal',
        baselineReady: state.baseline ? Object.keys(state.baseline).length > 0 : false,
        detectionMaxAlarm: state.detectionMaxAlarm || 0,
        wearFraction: state.wear || 0,
        qualityFlags: state.lastGood ? state.lastGood.sensor_quality || ['ok'] : ['ok'],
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

  // Export
  if (typeof module !== 'undefined' && module.exports) module.exports = create;
  root.PumpTwinUI = create;

})(this);
