/* === TWINSTATE CANONICAL STATE MANAGER ===
    Manages the single source of truth for one deterministic scenario.
    brief §2-§5: timestamp, asset/scenario ID, operating mode, units,
    sensor-quality status, model version, and scenario seed.
    Preserves fault labels, degradation truth, and future values on
    evaluation-only path.
*/

(function (root) {
  'use strict';

  // ============================================
  // TwinState Class - Canonical State
  // ============================================
  class TwinState {
    constructor(opts = {}) {
      // ============================================
      // Identification (from canonical record)
      // ============================================
      this.timestamp = opts.timestamp || new Date().toISOString();
      this.assetId = opts.assetId || 'PUMP-A1';
      this.scenarioSeed = opts.scenarioSeed || 42;
      this.modelVersion = opts.modelVersion || 'PumpTwin v1.0-enhanced';

      // ============================================
      // Operating Context
      // ============================================
      this.operatingMode = opts.operatingMode || 'normal';
      this.tHours = opts.tHours !== undefined ? opts.tHours : 0;
      this.stepIndex = opts.stepIndex !== undefined ? opts.stepIndex : 0;

      // ============================================
      // Quality State (from quality gate ONLY - no inference input)
      // ============================================
      // These carry quality flag information but NO fault labels or
      // degradation truth from the simulator
      this.qualityOk = opts.qualityOk !== undefined ? opts.qualityOk : true;
      this.qualityFlags = opts.qualityFlags || ['ok'];
      this.trustWeight = opts.trustWeight !== undefined ? opts.trustWeight : 1;

      // ============================================
      // Anomaly Detection State (INFERRED - not ground truth)
      // ============================================
      // All inferred, no simulator truth involved
      this.anyAnomaly = opts.anyAnomaly !== undefined ? opts.anyAnomaly : false;
      this.maxAnomalyScore = opts.maxAnomalyScore !== undefined ? opts.maxAnomalyScore : 0;
      this.alarmStage = opts.alarmStage || 'nominal'; // nominal|early|moderate|severe

      this.topHypothesis = opts.topHypothesis || null; // e.g., 'bearing_wear'
      this.topConfidence = opts.topConfidence !== undefined ? opts.topConfidence : 0;
      this.allHypotheses = opts.allHypotheses || []; // Array of {id, label, score, rationale}

      // ============================================
      // Forecast State (INFERRED - no precise RUL claimed)
      // ============================================
      // NOTE: rulHours can be null = "not trending" - NOT "0 hours remaining"
      this.rulHours = opts.rulHours || null; // hours to limit, or null
      this.rulConfidence = opts.rulConfidence !== undefined ? opts.rulConfidence : 0;
      this.rulRulingChannel = opts.rulRulingChannel || null; // which sensor drove estimate
      this.rulReason = opts.rulReason || 'not-trending'; // projected|not-trending|at-limit

      // ============================================
      // What-If Scenario State (branches from exact snapshot)
      // ============================================
      this.whatIf = opts.whatIf || null; // {recommendation, scenarios, score}

      // ============================================
      // Component-Level Twin State (from asset graph)
      // ============================================
      // 6 components, each with condition, anomaly, status, evidence
      // Condition: 0..1 where 1 = healthy
      // This is purely inferred from telemetry - no measured data
      // ============================================
      this.componentConditions = opts.componentConditions || {
        pump_assembly: { condition: 1, anomaly: 0, status: 'healthy', evidence: [] },
        hydraulic_path: { condition: 1, anomaly: 0, status: 'healthy', evidence: [] },
        bearing: { condition: 1, anomaly: 0, status: 'healthy', evidence: [] },
        motor: { condition: 1, anomaly: 0, status: 'healthy', evidence: [] },
        flow_path: { condition: 1, anomaly: 0, status: 'healthy', evidence: [] },
        sensors: { condition: 1, anomaly: 0, status: 'healthy', evidence: [] }
      };

      // ============================================
      // State Integrity
      // ============================================
      // Validate state consistency on creation
      this._validate();
    }

    // ============================================
    // State Validation
    // ============================================
    _validate() {
      // Ensure alarm stage is valid
      const validStages = ['nominal', 'early', 'moderate', 'severe'];
      if (!validStages.includes(this.alarmStage)) {
        this.alarmStage = 'nominal';
      }

      // Ensure confidence is in valid range
      this.topConfidence = Math.max(0, Math.min(1, this.topConfidence || 0));

      // Ensure trust weight is in valid range
      this.trustWeight = Math.max(0, Math.min(1, this.trustWeight || 1));

      // Ensure rulConfidence is in valid range
      this.rulConfidence = Math.max(0, Math.min(1, this.rulConfidence || 0));
    }

    // ============================================
    // State Update Method
    // ============================================
    update(opts) {
      // Shallow merge - returns new TwinState instance
      // Preserves immutability for replay/history
      return new TwinState({
        // Identification
        timestamp: opts.timestamp || this.timestamp,
        assetId: opts.assetId || this.assetId,
        scenarioSeed: opts.scenarioSeed !== undefined ? opts.scenarioSeed : this.scenarioSeed,
        modelVersion: opts.modelVersion || this.modelVersion,

        // Context
        operatingMode: opts.operatingMode || this.operatingMode,
        tHours: opts.tHours !== undefined ? opts.tHours : this.tHours,
        stepIndex: opts.stepIndex !== undefined ? opts.stepIndex : this.stepIndex,

        // Quality (from quality gate only)
        qualityOk: opts.qualityOk !== undefined ? opts.qualityOk : this.qualityOk,
        qualityFlags: opts.qualityFlags || this.qualityFlags,
        trustWeight: opts.trustWeight !== undefined ? opts.trustWeight : this.trustWeight,

        // Anomaly (from inference only - no ground truth)
        anyAnomaly: opts.anyAnomaly !== undefined ? opts.anyAnomaly : this.anyAnomaly,
        maxAnomalyScore: opts.maxAnomalyScore !== undefined ? opts.maxAnomalyScore : this.maxAnomalyScore,
        alarmStage: opts.alarmStage || this.alarmStage,

        // Diagnosis (inferred)
        topHypothesis: opts.topHypothesis || this.topHypothesis,
        topConfidence: opts.topConfidence !== undefined ? opts.topConfidence : this.topConfidence,
        allHypotheses: opts.allHypotheses || this.allHypotheses,

        // RUL (inferred - no precise claim)
        rulHours: opts.rulHours !== undefined ? opts.rulHours : this.rulHours,
        rulConfidence: opts.rulConfidence !== undefined ? opts.rulConfidence : this.rulConfidence,
        rulRulingChannel: opts.rulRulingChannel || this.rulRulingChannel,
        rulReason: opts.rulReason || this.rulReason,

        // What-if (from state snapshot)
        whatIf: opts.whatIf || this.whatIf,

        // Component conditions (from asset graph)
        componentConditions: opts.componentConditions || this.componentConditions
      });
    }

    // ============================================
    // Serialize for UI/storage
    // ============================================
    toJSON() {
      return {
        // Identification
        timestamp: this.timestamp,
        assetId: this.assetId,
        scenarioSeed: this.scenarioSeed,
        modelVersion: this.modelVersion,

        // Context
        operatingMode: this.operatingMode,
        tHours: this.tHours,
        stepIndex: this.stepIndex,

        // Quality
        qualityOk: this.qualityOk,
        qualityFlags: this.qualityFlags,
        trustWeight: this.trustWeight,

        // Anomaly (inferred)
        anyAnomaly: this.anyAnomaly,
        maxAnomalyScore: this.maxAnomalyScore,
        alarmStage: this.alarmStage,

        // Diagnosis (inferred)
        topHypothesis: this.topHypothesis,
        topConfidence: this.topConfidence,

        // RUL (inferred - no precise claim)
        rulHours: this.rulHours, // null = not trending
        rulConfidence: this.rulConfidence,
        rulReason: this.rulReason,

        // What-if
        whatIf: this.whatIf,

        // Component conditions
        componentConditions: this.componentConditions
      };
    }

    // ============================================
    // Equality Check (for replay/history comparison)
    // ============================================
    equals(other) {
      if (!(other instanceof TwinState)) return false;
      return JSON.stringify(this) === JSON.stringify(other);
    }

    // ============================================
    // Get human-readable summary
    // ============================================
    getSummary() {
      const modeLabels = {
        normal: 'Normal',
        high_demand: 'High Demand',
        low_flow: 'Low Flow',
        off: 'Off',
        maintenance: 'Maintenance'
      };

      const modeLabel = modeLabels[this.operatingMode] || this.operatingMode;
      const rulText = this.rulHours !== null 
        ? `~${this.rulHours.toFixed(1)} h remaining` 
        : 'Not trending (below noise floor)';

      const anomalyText = this.anyAnomaly 
        ? `Anomaly detected (score: ${(this.maxAnomalyScore * 100).toFixed(1)}%)` 
        : 'Operating normally';

      const hypothesisText = this.topHypothesis 
        ? `Top hypothesis: ${this.topHypothesis} (${(this.topConfidence * 100).toFixed(1)}% confidence)` 
        : 'No significant anomaly';

      return `
        PumpTwin State ${this.stepIndex}
        Mode: ${modeLabel} (${this.tHours.toFixed(1)} h)
        ${anomalyText}
        ${hypothesisText}
        RUL: ${rulText}
        Quality: ${this.qualityOk ? 'OK' : this.qualityFlags.join(', ')}
        Status: ${this.alarmStage}
      `.trim();
    }
  }

  // ============================================
  // Factory Function for Convenience
  // ============================================
  function createTwinState(opts) {
    return new TwinState(opts);
  }

  // ============================================
  // Export
  // ============================================
  TwinState.createTwinState = createTwinState;

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = TwinState;
  } else {
    root.TwinState = TwinState;
  }

})(this);
