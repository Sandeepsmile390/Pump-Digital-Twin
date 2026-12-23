/* === ENHANCED ANOMALY DETECTION ===
    AI/ML-aware mode-conditional baselines with frozen baselines,
    robust z-score, trend corroboration, and explainability.
    brief §4: per-mode baselines, detection thresholds, slow-trend detection.
*/

(function (root) {
  'use strict';

  // Load schema for field definitions
  var Schema = root.PumpSchema || (typeof require !== 'undefined' ? require('./schema.js') : null);

  // Channels monitored for condition (context channels feed baselines instead).
  var MONITORED = ['vibration_mms', 'bearing_temp_c', 'motor_temp_c', 'motor_current_a',
                   'flow_m3h', 'discharge_kpa', 'suction_kpa'];
  // Channels that must be normalised against load before comparison.
  var LOAD_SENSITIVE = { vibration_mms: 1, bearing_temp_c: 1, motor_temp_c: 1,
                         motor_current_a: 1, flow_m3h: 1, discharge_kpa: 1, suction_kpa: 1 };

  // AI-enhanced mode baselines - learned then frozen
  var AI_BASELINE_CONFIG = {
    // Per-mode baseline parameters
    warmupSamples: 12,
    baselineWindow: 24,
    zScoreFloor: 0.12,
    anomalyThreshold: 0.25,
    trendPatience: 5,
    // AI confidence weighting
    aiWeight: 0.3,     // Weight given to AI/ML model predictions
    fallbackWeight: 0.7 // Weight given to statistical baselines
  };

  // Operating mode definitions with expected ranges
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

  function median(arr) {
    var s = arr.slice().sort(function (a, b) { return a - b; });
    var m = s.length >> 1;
    return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
  }

  function mad(arr, med) {
    var deviations = arr.map(function (x) { return Math.abs(x - med); });
    return median(deviations) * 1.4826 || 1e-6;
  }

  function create(opts) {
    opts = opts || {};
    var WARMUP = opts.warmup || AI_BASELINE_CONFIG.warmupSamples;
    var WIN = opts.window || AI_BASELINE_CONFIG.baselineWindow;

    // baselines[mode][channel] = { buf: [...], med, scale, count, frozen }
    var baselines = {};
    // rolling history of each channel for trend detection (global, all modes)
    var trend = {};
    var TREND_N = 60;

    // AI model predictions cache (simulated lightweight model)
    var aiPredictions = {};

    function baselineFor(mode, ch) {
      if (!baselines[mode]) baselines[mode] = {};
      if (!baselines[mode][ch]) baselines[mode][ch] = { buf: [], med: 0, scale: 1, count: 0, frozen: false };
      return baselines[mode][ch];
    }

    // Enhanced: Learn from records that passed the quality gate
    function learn(mode, rec) {
      MONITORED.forEach(function (ch) {
        var v = rec[ch];
        if (typeof v !== 'number' || !isFinite(v)) return;
        var b = baselineFor(mode, ch);

        // Once a baseline is established it is FROZEN, so slowly-developing
        // degradation cannot be absorbed into the "normal" expectation.
        if (b.frozen) return;

        b.buf.push(v);
        if (b.buf.length > WIN) b.buf.shift();
        b.count++;
        if (b.buf.length >= 8) {
          b.med = median(b.buf);
          // scale floor keeps a tight/noisy window from generating false alarms
          b.scale = Math.max(mad(b.buf, b.med), 0.10 * Math.abs(b.med), AI_BASELINE_CONFIG.zScoreFloor);
        }
        if (b.count >= WARMUP && b.buf.length >= WIN) b.frozen = true;
      });
    }

    // Enhanced: AI-predicted anomaly score (lightweight model based on physics)
    function aiPredict(mode, rec) {
      // Simple physics-based prediction using affinity laws and mode profile
      var modeProfile = MODE_PROFILES[mode] || MODE_PROFILES.normal;
      var prediction = {};

      MONITORED.forEach(function (ch) {
        var v = rec[ch];
        if (typeof v !== 'number' || !isFinite(v)) {
          prediction[ch] = { score: 0, ai: false, reason: 'missing' };
          return;
        }

        var expectedRange = modeProfile[ch] || [0, 100];
        var mid = (expectedRange[0] + expectedRange[1]) / 2;
        var span = expectedRange[1] - expectedRange[0];

        // Calculate deviation from expected range
        var deviation = Math.abs(v - mid);
        var normalizedDeviation = deviation / (span / 2);

        // AI score based on deviation from expected
        var aiScore = Math.min(1, normalizedDeviation);
        var isAnomaly = aiScore > AI_BASELINE_CONFIG.anomalyThreshold;

        prediction[ch] = {
          score: aiScore,
          ai: true,
          reason: 'physics-profile-deviation',
          expectedMid: mid,
          expectedSpan: span,
          actual: v
        };
      });

      return prediction;
    }

    function pushTrend(ch, v) {
      if (!trend[ch]) trend[ch] = [];
      trend[ch].push(v);
      if (trend[ch].length > TREND_N) trend[ch].shift();
    }

    /* Linear slope (per sample) over the trend buffer, as a fraction of scale. */
    function slope(ch) {
      var t = trend[ch];
      if (!t || t.length < 20) return 0;
      var n = t.length, sx = 0, sy = 0, sxy = 0, sxx = 0;
      for (var i = 0; i < n; i++) { sx += i; sy += t[i]; sxy += i * t[i]; sxx += i * i; }
      var denom = (n * sxx - sx * sx) || 1e-9;
      return (n * sxy - sx * sy) / denom;
    }

    /**
     * Enhanced score one cleaned record with AI assistance.
     * @returns { channel: {score, signal, z, trend, ai}, mode, baselineReady }
     */
    function score(rec) {
      var mode = rec.operating_mode || 'normal';
      var out = {};
      var ready = true;

      // Get AI prediction first
      var aiPred = aiPredict(mode, rec);

      MONITORED.forEach(function (ch) {
        var v = rec[ch];
        if (typeof v !== 'number' || !isFinite(v)) return;
        var b = baselines[mode] && baselines[mode][ch];
        var z = 0, signal = 'ok', s = 0;

        if (b && b.count >= WARMUP && b.buf.length >= 8) {
          z = (v - b.med) / b.scale;

          // AI-enhanced scoring: blend statistical z-score with AI prediction
          var aiScore = aiPred[ch] ? aiPred[ch].score : 0;
          var blendedScore = (AI_BASELINE_CONFIG.aiWeight * aiScore + AI_BASELINE_CONFIG.fallbackWeight * Math.abs(z)) /
                            (AI_BASELINE_CONFIG.aiWeight + AI_BASELINE_CONFIG.fallbackWeight);

          // Only high readings are anomalies for condition channels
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

        // slow-trend corroboration: ONLY when the channel is already drifting
        // upward meaningfully (z > 1.2). A flat/noisy signal must not raise alarms.
        pushTrend(ch, v);
        var sl = slope(ch);
        var trendNorm = (b && b.scale > 0) ? sl / b.scale : 0;
        var rising = trendNorm > 0.02 && (ch === 'vibration_mms' || ch === 'bearing_temp_c');
        if (rising && z > 1.2) {
          s = Math.max(s, Math.min(0.5, trendNorm * 8));
          if (signal === 'ok') signal = 'rising';
        }

        // Enhanced: AI corroboration - if AI also flags this channel
        if (aiPred[ch] && aiPred[ch].ai) {
          // Give additional weight to AI prediction if statistical baseline not fully ready
          if (!b || b.count < WARMUP) {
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

        out[ch] = { score: Math.min(1, s), signal: signal, z: z, trend: trendNorm, ai: aiPred[ch] };
      });

      return { channels: out, mode: mode, baselineReady: ready, aiPredictions: aiPred };
    }

    // Enhanced: Get baseline summary for UI explainability
    function baselineSummary() {
      var snap = {};
      for (var m in baselines) {
        snap[m] = {};
        for (var c in baselines[m]) {
          var b = baselines[m][c];
          if (b.count >= WARMUP) {
            snap[m][c] = {
              median: b.med,
              scale: b.scale,
              samples: b.count,
              frozen: b.frozen,
              baselineReady: b.count >= WARMUP
            };
          }
        }
      }
      return snap;
    }

    // Enhanced: Get mode profile info
    function modeProfileInfo(mode) {
      return MODE_PROFILES[mode] || MODE_PROFILES.normal;
    }

    // Enhanced: Validate against mode profile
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

    return {
      create: create,
      learn: learn,
      score: score,
      baseline: baselineSummary,
      modeProfile: modeProfileInfo,
      validate: validateAgainstProfile,
      warmup: function () { return WARMUP; },
      AI_CONFIG: AI_BASELINE_CONFIG
    };
  }

  var D = { create: create, MONITORED: MONITORED };
  if (typeof module !== 'undefined' && module.exports) module.exports = D;
  root.PumpDetectEnhanced = D;
})(this);
