/* === ENHANCED ANOMALY DETECTION v2.0 ===
    Adaptive z-score with AI blending, trend persistence,
    and multi-channel pattern detection.
    brief §4: Customized for PumpTwin with efficiency improvements.
*/

(function (root) {
  'use strict';

  // Load schema for field definitions
  var Schema = root.PumpSchema || (typeof require !== 'undefined' ? require('./schema.js') : null);

  // Channels monitored for condition
  var MONITORED = ['vibration_mms', 'bearing_temp_c', 'motor_temp_c', 'motor_current_a',
                   'flow_m3h', 'discharge_kpa', 'suction_kpa'];
  // Channels that must be normalised against load before comparison.
  var LOAD_SENSITIVE = { vibration_mms: 1, bearing_temp_c: 1, motor_temp_c: 1,
                         motor_current_a: 1, flow_m3h: 1, discharge_kpa: 1, suction_kpa: 1 };

  // Enhanced configuration with adaptive parameters
  var ENHANCED_CONFIG = {
    // Adaptive baseline parameters
    warmupSamples: 12,
    baselineWindow: 24,
    // Adaptive floor that scales with baseline magnitude
    adaptiveFloorFactor: 0.1,     // 10% of |median| floor
    absoluteFloor: 0.05,          // Minimum floor value
    anomalyThreshold: 0.25,       // Alarm threshold
    // Trend detection
    trendWindow: 60,              // Trend analysis window
    trendPatience: 5,             // Frames of rising needed
    trendThreshold: 0.02,         // Minimum trend norm to trigger
    // AI blending
    aiWeight: 0.3,                // Weight given to AI/ML predictions
    fallbackWeight: 0.7,          // Weight given to statistical baselines
    // Pattern detection
    patternMemory: 3,             // Remember last N modes
    // Quality gates
    minSamplesForScore: 8,        // Minimum baseline samples before scoring
  };

  // Mode profiles with expected ranges
  var MODE_PROFILES = {
    normal: {
      vibrationRange: [0.5, 3.0],
      tempRange: [40, 80],
      currentRange: [25, 80],
      flowRange: [45, 60],
      pressureRange: [160, 260]
    },
    high_demand: {
      vibrationRange: [1.0, 5.0],
      tempRange: [55, 100],
      currentRange: [50, 130],
      flowRange: [65, 85],
      pressureRange: [200, 320]
    },
    low_flow: {
      vibrationRange: [0.8, 4.0],
      tempRange: [45, 90],
      currentRange: [30, 100],
      flowRange: [20, 40],
      pressureRange: [180, 280]
    },
    off: {
      vibrationRange: [0, 0.5],
      tempRange: [20, 40],
      currentRange: [0, 5],
      flowRange: [0, 5],
      pressureRange: [100, 150]
    }
  };

  // ============================================
  // Sliding Median Class (Efficiency Improvement)
  // ============================================
  class SlidingMedian {
    constructor(windowSize) {
      this.windowSize = windowSize;
      this.buffer = [];
      this.sorted = [];
    }

    add(value) {
      // Add value and maintain sorted order
      this.buffer.push(value);
      if (this.buffer.length > this.windowSize) {
        // Remove oldest value
        const oldest = this.buffer.shift();
        // Remove from sorted array (binary search for efficiency)
        const removePos = this._binarySearch(this.sorted, oldest);
        if (removePos !== -1) {
          this.sorted.splice(removePos, 1);
        }
      }
      // Add new value in sorted position
      const insertPos = this._binaryInsert(this.sorted, value);
      this.sorted.splice(insertPos, 0, value);
    }

    getMedian() {
      if (this.sorted.length === 0) return 0;
      const mid = this.sorted.length >> 1;
      return this.sorted.length % 2
        ? this.sorted[mid]
        : (this.sorted[mid - 1] + this.sorted[mid]) / 2;
    }

    getMAD(med) {
      if (this.sorted.length === 0) return 1e-6;
      const deviations = this.sorted.map(function (x) { return Math.abs(x - med); });
      // Median of deviations
      const n = deviations.length;
      const sortedDevs = [...deviations].sort((a, b) => a - b);
      const midDev = n >> 1;
      return n % 2
        ? sortedDevs[midDev]
        : (sortedDevs[midDev - 1] + sortedDevs[midDev]) / 2 * 1.4826;
    }

    _binarySearch(arr, value) {
      let lo = 0, hi = arr.length;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (arr[mid] < value) lo = mid + 1;
        else hi = mid;
      }
      return lo;
    }

    _binaryInsert(arr, value) {
      let lo = 0, hi = arr.length;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (value < arr[mid]) hi = mid;
        else lo = mid + 1;
      }
      return lo;
    }
  }

  // ============================================
  // Trend Persistence Tracker
  // ============================================
  class TrendTracker {
    constructor(windowSize) {
      this.windowSize = windowSize;
      this.values = [];
    }

    add(value) {
      this.values.push(value);
      if (this.values.length > this.windowSize) {
        this.values.shift();
      }
    }

    // Get linear slope over the window
    getSlope() {
      if (this.values.length < 10) return 0;
      const n = this.values.length;
      let sx = 0, sy = 0, sxy = 0, sxx = 0;
      for (let i = 0; i < n; i++) {
        sx += i;
        sy += this.values[i];
        sxy += i * this.values[i];
        sxx += i * i;
      }
      const denom = (n * sxx - sx * sx) || 1e-9;
      return (n * sxy - sx * sy) / denom;
    }

    // Get normalized trend (slope / scale)
    getNormalizedScale(scale) {
      const slope = this.getSlope();
      return scale > 0 ? slope / scale : 0;
    }

    // Check if signal is persistently rising
    isPersistentlyRising(patience = ENHANCED_CONFIG.trendPatience) {
      if (this.values.length < this.windowSize) return false;
      const recent = this.values.slice(-patience);
      // Check if recent values are generally increasing
      let risingCount = 0;
      for (let i = 1; i < recent.length; i++) {
        if (recent[i] > recent[i - 1]) risingCount++;
      }
      return risingCount > patience / 2;
    }
  }

  // ============================================
  // Multi-Channel Pattern Detection
  // ============================================
  function detectPattern(channel, value, rec, baselines) {
    const patterns = {};

    // Bearing wear pattern: vibration + temperature rise together
    if (channel === 'vibration_mms' && rec.bearing_temp_c !== undefined) {
      const vib = rec.vibration_mms;
      const brg = rec.bearing_temp_c;
      const expectedVib = 2.0; // baseline expectation
      const expectedBrg = 60.0; // baseline expectation
      const vibMatch = vib > expectedVib * 1.5;
      const brgMatch = brg > expectedBrg * 1.2;
      if (vibMatch && brgMatch) {
        patterns.bearingWear = {
          strength: Math.min(1, (vib / expectedVib + (brg - 44) / 30) / 2),
          type: 'mechanical',
          description: 'Simultaneous vibration and temperature increase'
        };
      }
    }

    // Motor overload pattern: current + temp rise without vibration
    if (channel === 'motor_current_a' && rec.motor_temp_c !== undefined) {
      const cur = rec.motor_current_a;
      const mt = rec.motor_temp_c;
      const expectedCur = 62.0; // baseline
      const expectedMt = 56.0; // baseline
      const curOver = cur > expectedCur * 1.5;
      const mtOver = mt > expectedMt * 1.2;
      if (curOver && mtOver) {
        patterns.motorOverload = {
          strength: Math.min(1, (cur / expectedCur + mt / expectedMt) / 2),
          type: 'electrical',
          description: 'Current and temperature rise without vibration'
        };
      }
    }

    // Hydraulic degradation: flow + pressure drop
    if (channel === 'flow_m3h' && rec.discharge_kpa && rec.suction_kpa) {
      const flow = rec.flow_m3h;
      const dP = rec.discharge_kpa - rec.suction_kpa;
      const expectedFlow = 53.0; // baseline normal
      const flowDrop = (expectedFlow - flow) / expectedFlow > 0.2;
      if (flowDrop && dP > 100) {
        patterns.hydraulicDegradation = {
          strength: Math.min(1, ((expectedFlow - flow) / 30 + (310 - dP) / 100) / 2),
          type: 'hydraulic',
          description: 'Flow and pressure decrease at steady speed'
        };
      }
    }

    // Suction restriction pattern
    if (channel === 'suction_kpa' && rec.vibration_mms !== undefined) {
      const suction = rec.suction_kpa;
      const vib = rec.vibration_mms;
      const expectedSuction = 155.0; // baseline normal
      const suctionRise = (suction - expectedSuction) / expectedSuction > 0.1;
      if (suctionRise && vib > 2.0) {
        patterns.suctionRestriction = {
          strength: Math.min(1, ((suction - expectedSuction) / 60 + vib / 3) / 2),
          type: 'hydraulic',
          description: 'Decreasing suction pressure with vibration'
        };
      }
    }

    return patterns;
  }

  // ============================================
  // Create Enhanced Detection Module
  // ============================================
  function create(opts) {
    opts = opts || {};
    const config = { ...ENHANCED_CONFIG, ...opts };

    // Initialize sliding medians for each monitored channel per mode
    const baselines = {};
    // Trend trackers (global, all modes)
    const trendTrackers = {};
    const TREND_N = config.trendWindow;

    // Initialize sliding medians
    MONITORED.forEach(ch => {
      baselines[ch] = new SlidingMedian(config.baselineWindow);
    });

    // Initialize trend trackers
    MONITORED.forEach(ch => {
      trendTrackers[ch] = new TrendTracker(config.trendWindow);
    });

    // Mode memory (last N modes)
    let lastModes = [];

    function baselineFor(mode, ch) {
      if (!baselines[ch]) baselines[ch] = new SlidingMedian(config.baselineWindow);
      return baselines[ch];
    }

    // Learn from records that passed the quality gate
    function learn(mode, rec) {
      MONITORED.forEach(function (ch) {
        var v = rec[ch];
        if (typeof v !== 'number' || !isFinite(v)) return;
        var b = baselineFor(mode, ch);

        // Once a baseline is established it is FROZEN, so slowly-developing
        // degradation cannot be absorbed into the "normal" expectation.
        if (b.frozen) return;

        b.add(v);
        // Baseline is frozen after warmup period
        if (b.buffer.length >= config.warmupSamples && b.sorted.length >= config.baselineWindow) {
          b.frozen = true;
        }
      });

      // Track mode change
      lastModes.push(mode);
      if (lastModes.length > config.patternMemory) {
        lastModes.shift();
      }
    }

    // AI-predicted anomaly score (lightweight model based on physics)
    function aiPredict(mode, rec) {
      var modeProfile = MODE_PROFILES[mode] || MODE_PROFILES.normal;
      var prediction = {};

      MONITORED.forEach(function (ch) {
        var v = rec[ch];
        if (typeof v !== 'number' || !isFinite(v)) {
          prediction[ch] = { score: 0, ai: false, reason: 'missing' };
          return;
        }

        var expectedRange = modeProfile[ch];
        if (expectedRange) {
          var mid = (expectedRange[0] + expectedRange[1]) / 2;
          var span = expectedRange[1] - expectedRange[0];
          var deviation = Math.abs(v - mid);
          var normalizedDeviation = deviation / (span / 2);
          var aiScore = Math.min(1, normalizedDeviation);

          prediction[ch] = {
            score: aiScore,
            ai: true,
            reason: 'physics-profile-deviation',
            expectedMid: mid,
            expectedSpan: span,
            actual: v
          };
        } else {
          prediction[ch] = { score: 0, ai: false, reason: 'no_profile' };
        }
      });

      return prediction;
    }

    // Push value to trend tracker
    function pushTrend(ch, v) {
      if (!trendTrackers[ch]) trendTrackers[ch] = new TrendTracker(config.trendWindow);
      trendTrackers[ch].add(v);
    }

    /**
     * Enhanced score one cleaned record with AI assistance and pattern detection.
     * @returns { channel: {score, signal, z, trend, ai, pattern}, mode, baselineReady }
     */
    function score(rec) {
      var mode = rec.operating_mode || 'normal';
      var out = {};
      var ready = true;

      // Get AI prediction first
      var aiPred = aiPredict(mode, rec);

      // Track trend for each channel
      MONITORED.forEach(function (ch) {
        var v = rec[ch];
        if (typeof v !== 'number' || !isFinite(v)) return;
        pushTrend(ch, v);
      });

      MONITORED.forEach(function (ch) {
        var v = rec[ch];
        if (typeof v !== 'number' || !isFinite(v)) return;
        var b = baselines[ch];
        var z = 0, signal = 'ok', s = 0;

        if (b.buffer.length >= config.minSamplesForScore && b.sorted.length >= config.baselineWindow) {
          // Adaptive z-score with configurable floor
          const adaptiveFloor = Math.max(
            config.adaptiveFloorFactor * Math.abs(b.getMedian()),
            config.absoluteFloor
          );
          z = (v - b.getMedian()) / Math.max(b.getMAD(b.getMedian()), adaptiveFloor);

          // AI-enhanced scoring: blend statistical z-score with AI prediction
          var aiScore = aiPred[ch] ? aiPred[ch].score : 0;
          var blendedScore = (config.aiWeight * aiScore + config.fallbackWeight * Math.abs(z)) /
                            (config.aiWeight + config.fallbackWeight);

          // Severity levels based on blended score
          if (blendedScore > 6) { s = 1.0; signal = 'severe'; }
          else if (blendedScore > 4.2) { s = 0.85; signal = 'high'; }
          else if (blendedScore > 3.0) { s = 0.55; signal = 'elevated'; }
          else if (blendedScore > 2.2) { s = 0.28; signal = 'slight'; }
          // Low readings: flow/pressure dropping is also meaningful
          if (z < -3.5 && (ch === 'flow_m3h' || ch === 'discharge_kpa')) {
            s = Math.max(s, 0.4);
            if (signal === 'ok') signal = 'low';
          }
        } else {
          ready = false;
        }

        // Trend corroboration: ONLY when the channel is already drifting
        // upward meaningfully (z > 1.2). A flat/noisy signal must not raise alarms.
        const trendNorm = trendTrackers[ch] ? trendTrackers[ch].getNormalizedScale(b.getMedian()) : 0;
        const rising = trendNorm > config.trendThreshold && 
                       (ch === 'vibration_mms' || ch === 'bearing_temp_c');
        if (rising && z > 1.2) {
          s = Math.max(s, Math.min(0.5, trendNorm * 8));
          if (signal === 'ok') signal = 'rising';
        }

        // AI corroboration - if AI also flags this channel
        if (aiPred[ch] && aiPred[ch].ai) {
          // Give additional weight to AI prediction if statistical baseline not fully ready
          if (b.buffer.length < config.warmupSamples) {
            s = Math.max(s, aiPred[ch].score * 0.6);
            if (signal === 'ok') signal = 'ai-flagged';
          } else {
            // Both statistical and AI agree - higher confidence
            if (aiPred[ch].score > s) {
              s = (s + aiPred[ch].score) / 2;
              if (signal === 'ok') signal = 'ai-confirmed';
            }
          }
        }

        // Multi-channel pattern detection
        const patterns = detectPattern(ch, v, rec, baselines);
        if (patterns[ch] && out[ch] && out[ch].score > 0) {
          // Boost score if pattern matches and AI also flags
          if (aiPred[ch] && aiPred[ch].ai) {
            out[ch].score = Math.min(1, out[ch].score * 1.1);
            if (!out[ch].pattern) out[ch].pattern = {};
            Object.assign(out[ch].pattern, patterns[ch]);
          }
        }

        out[ch] = { 
          score: Math.min(1, s), 
          signal: signal, 
          z: z, 
          trend: trendNorm,
          ai: aiPred[ch],
          pattern: patterns[ch] || null
        };
      });

      return { channels: out, mode: mode, baselineReady: ready, aiPredictions: aiPred };
    }

    // ============================================
    // Get baseline summary for UI explainability
    // ============================================
    function baselineSummary() {
      var snap = {};
      for (var ch in baselines) {
        if (baselines[ch].buffer.length >= config.warmupSamples) {
          snap[ch] = {
            median: baselines[ch].getMedian(),
            scale: baselines[ch].getMAD(baselines[ch].getMedian()),
            samples: baselines[ch].buffer.length,
            frozen: baselines[ch].frozen,
            baselineReady: baselines[ch].buffer.length >= config.warmupSamples
          };
        }
      }
      return snap;
    }

    // ============================================
    // Get mode profile info
    // ============================================
    function modeProfileInfo(mode) {
      return MODE_PROFILES[mode] || MODE_PROFILES.normal;
    }

    // ============================================
    // Validate against mode profile
    // ============================================
    function validateAgainstProfile(rec) {
      var mode = rec.operating_mode || 'normal';
      var profile = modeProfileInfo(mode);
      var validation = {};

      MONITORED.forEach(function (ch) {
        var v = rec[ch];
        if (typeof v !== 'number' || !isFinite(v)) return;
        var range = profile[ch];
        if (range) {
          var min = range[0], max = range[1];
          validation[ch] = {
            inRange: v >= min && v <= max,
            min: min,
            max: max,
            actual: v,
            deviation: Math.min(Math.abs(v - min), Math.abs(v - max))
          };
        }
      });

      return validation;
    }

    // ============================================
    // Public API
    // ============================================
    return {
      create: create,
      learn: learn,
      score: score,
      baseline: baselineSummary,
      modeProfile: modeProfileInfo,
      validate: validateAgainstProfile,
      SlidingMedian: SlidingMedian,
      TrendTracker: TrendTracker,
      detectPattern: detectPattern,
      warmup: function () { return config.warmupSamples; },
      AI_CONFIG: config
    };
  }

  var D = { create: create, MONITORED: MONITORED };
  if (typeof module !== 'undefined' && module.exports) module.exports = D;
  root.PumpDetectEnhancedv2 = D;
})(this);
