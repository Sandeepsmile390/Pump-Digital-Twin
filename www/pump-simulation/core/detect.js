/* Mode-aware hybrid anomaly detection.
   Combines:
   1. Per-mode frozen robust baselines (median/MAD) with ambient-compensated
      thermal channels and physically calibrated scale floors.
   2. Per-mode two-sided CUSUM (cumulative sum) sequential change-point detection
      to catch subtle sustained drifts far earlier than point-wise z-scores.
   3. Per-mode linear trend corroboration (isolated per operating mode so shift
      changes never pollute trend slopes).
   4. Lightweight multivariate energy score (RMS directional z across channels)
      plus physics-consistent residual features for explainability. */
(function (root) {
  'use strict';

  var MONITORED = ['vibration_mms', 'bearing_temp_c', 'motor_temp_c', 'motor_current_a',
                   'flow_m3h', 'discharge_kpa', 'suction_kpa'];

  // Per-channel fault direction (+1 high bad, -1 low bad, 0 both)
  var FAULT_DIR = {
    vibration_mms: 1,
    bearing_temp_c: 1,
    motor_temp_c: 1,
    motor_current_a: 1,
    flow_m3h: -1,
    discharge_kpa: -1,
    suction_kpa: -1
  };

  // Sensor-precision scale floors (prevents tight 12-sample warmup windows from
  // triggering false alarms while remaining far more sensitive than 10% floors).
  var SCALE_FLOOR = {
    vibration_mms: 0.24,
    bearing_temp_c: 0.9,
    motor_temp_c: 0.9,
    motor_current_a: 1.2,
    flow_m3h: 1.2,
    discharge_kpa: 5.5,
    suction_kpa: 3.4
  };

  function finite(v) { return typeof v === 'number' && isFinite(v); }
  function median(arr) {
    var s = arr.slice().sort(function (a, b) { return a - b; });
    var m = s.length >> 1;
    return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
  }
  function mad(arr, med) {
    return median(arr.map(function (x) { return Math.abs(x - med); })) * 1.4826 || 1e-6;
  }

  // Note: ambient coupling on pump bearings/motors is modest (~0.2-0.3x ambient
  // delta). Subtracting 1.0x ambient injects ambient random-walk variance into
  // the baseline, so we keep raw channel values here and report ambient-delta
  // thermal rise inside computeResiduals() for operator context.
  function featureValue(ch, rec) {
    var v = rec[ch];
    return finite(v) ? v : NaN;
  }

  function computeResiduals(rec) {
    var flow = finite(rec.flow_m3h) ? rec.flow_m3h : 0;
    var disc = finite(rec.discharge_kpa) ? rec.discharge_kpa : 0;
    var suct = finite(rec.suction_kpa) ? rec.suction_kpa : 0;
    var rpm = finite(rec.speed_rpm) ? rec.speed_rpm : 0;
    var cur = finite(rec.motor_current_a) ? rec.motor_current_a : 0;
    var volt = finite(rec.voltage_v) ? rec.voltage_v : 404;
    var amb = finite(rec.ambient_temp_c) ? rec.ambient_temp_c : 22;
    var diffP = Math.max(0, disc - suct);
    var krpm = rpm / 1000;
    // Water vapor pressure approx (kPa) via Tetens-like curve at bearing/fluid temp proxy
    var tempC = finite(rec.bearing_temp_c) ? rec.bearing_temp_c : amb;
    var pVaporKpa = 0.61 * Math.exp((17.27 * Math.min(90, Math.max(0, tempC - 12))) /
      (Math.min(90, Math.max(0, tempC - 12)) + 237.3));
    var npshMarginKpa = Math.max(0, (suct + 101.325) - pVaporKpa - 18); // illustrative margin
    var hydPowerKw = (diffP * flow) / 3600; // kPa * m3/h / 3600 = kW
    var elecPowerKw = (Math.sqrt(3) * volt * cur * 0.85) / 1000;
    var effProxy = elecPowerKw > 0.2 ? Math.max(0, Math.min(1, hydPowerKw / elecPowerKw)) : null;

    return {
      diffPressureKpa: Math.round(diffP * 10) / 10,
      headPerKrpm2: krpm > 0.2 ? Math.round((diffP / (krpm * krpm)) * 10) / 10 : null,
      flowPerKrpm: krpm > 0.2 ? Math.round((flow / krpm) * 100) / 100 : null,
      currentPerFlow: flow > 1 ? Math.round((cur / flow) * 100) / 100 : null,
      hydraulicPowerKw: Math.round(hydPowerKw * 100) / 100,
      electricalPowerKw: Math.round(elecPowerKw * 100) / 100,
      estEfficiencyPct: effProxy !== null ? Math.round(effProxy * 1000) / 10 : null,
      bearingTempRiseC: finite(rec.bearing_temp_c) ? Math.round((rec.bearing_temp_c - amb) * 10) / 10 : null,
      motorTempRiseC: finite(rec.motor_temp_c) ? Math.round((rec.motor_temp_c - amb) * 10) / 10 : null,
      npshMarginKpa: Math.round(npshMarginKpa * 10) / 10
    };
  }

  function create(opts) {
    opts = opts || {};
    var WARMUP = opts.warmup || 12;
    var WIN = opts.window || 24;
    var TREND_N = opts.trendWindow || 45;
    var CUSUM_K = opts.cusumK === undefined ? 1.25 : opts.cusumK; // slack above warmup SE
    var CUSUM_H = opts.cusumH === undefined ? 9.5 : opts.cusumH;   // alarm threshold (in sigma)

    var baselines = {};   // mode -> ch -> { buf, med, scale, count, frozen }
    var trends = {};      // mode -> ch -> []
    var cusums = {};      // mode -> ch -> { pos, neg, triggered, dir, triggeredAt }
    var changeEvents = [];
    var stepNo = 0;

    function baselineFor(mode, ch) {
      if (!baselines[mode]) baselines[mode] = {};
      if (!baselines[mode][ch]) baselines[mode][ch] = { buf: [], med: 0, scale: 1, count: 0, frozen: false };
      return baselines[mode][ch];
    }

    function trendFor(mode, ch) {
      if (!trends[mode]) trends[mode] = {};
      if (!trends[mode][ch]) trends[mode][ch] = [];
      return trends[mode][ch];
    }

    function cusumFor(mode, ch) {
      if (!cusums[mode]) cusums[mode] = {};
      if (!cusums[mode][ch]) cusums[mode][ch] = { pos: 0, neg: 0, triggered: false, dir: null, triggeredAt: null };
      return cusums[mode][ch];
    }

    function learn(mode, rec) {
      MONITORED.forEach(function (ch) {
        var v = featureValue(ch, rec);
        if (!finite(v)) return;
        var b = baselineFor(mode, ch);
        if (b.frozen) return;

        b.buf.push(v);
        if (b.buf.length > WIN) b.buf.shift();
        b.count++;
        if (b.buf.length >= 8) {
          b.med = median(b.buf);
          var floor = SCALE_FLOOR[ch] || 0.15;
          b.scale = Math.max(mad(b.buf, b.med), 0.05 * Math.abs(b.med), floor);
        }
        if (b.count >= WARMUP && b.buf.length >= WIN) b.frozen = true;
      });
    }

    function slopeOf(arr) {
      if (!arr || arr.length < 16) return 0;
      var n = arr.length, sx = 0, sy = 0, sxy = 0, sxx = 0;
      for (var i = 0; i < n; i++) { sx += i; sy += arr[i]; sxy += i * arr[i]; sxx += i * i; }
      var denom = (n * sxx - sx * sx) || 1e-9;
      return (n * sxy - sx * sy) / denom;
    }

    function score(rec) {
      stepNo++;
      var mode = rec.operating_mode || 'normal';
      var out = {};
      var ready = true;
      var activeChannels = 0;
      var sumDirZ2 = 0;
      var activeChangePoints = [];
      var warmRatioSum = 0;
      var warmRatioCount = 0;

      MONITORED.forEach(function (ch) {
        var raw = rec[ch];
        var v = featureValue(ch, rec);
        if (!finite(raw) || !finite(v)) return;

        var b = baselines[mode] && baselines[mode][ch];
        var z = 0, signal = 'ok', s = 0, cusumStat = 0, cpTriggered = false, cpDir = null;
        var dir = FAULT_DIR[ch] || 0;
        warmRatioCount++;
        warmRatioSum += b ? Math.min(1, b.count / WARMUP) : 0;

        if (b && b.count >= WARMUP && b.buf.length >= 8) {
          z = (v - b.med) / b.scale;
          activeChannels++;
          var dirZ = dir !== 0 ? Math.max(0, dir * z) : Math.abs(z);
          sumDirZ2 += Math.min(dirZ, 6) * Math.min(dirZ, 6);

          // Point-wise robust z-score tiers (calibrated for low healthy FAR)
          if (dir === 1 || dir === 0) {
            if (z > 6.0) { s = 1.0; signal = 'severe'; }
            else if (z > 4.4) { s = 0.85; signal = 'high'; }
            else if (z > 3.2) { s = 0.56; signal = 'elevated'; }
            else if (z > 2.6) { s = 0.28; signal = 'slight'; }
          }
          if (dir === -1) {
            if (z < -6.0) { s = 1.0; signal = 'severe'; }
            else if (z < -4.4) { s = 0.82; signal = 'high'; }
            else if (z < -3.3) { s = 0.56; signal = 'low'; }
            else if (z < -2.6) { s = 0.30; signal = 'slight'; }
          }

          // Mode-scoped leaky CUSUM sequential change-point detection
          var c = cusumFor(mode, ch);
          if (dir >= 0) {
            c.pos = Math.max(0, (z > 0.5 ? c.pos : c.pos * 0.85) + z - CUSUM_K);
          }
          if (dir <= 0) {
            c.neg = Math.max(0, (z < -0.5 ? c.neg : c.neg * 0.85) - z - CUSUM_K);
          }
          cusumStat = dir === -1 ? c.neg : (dir === 1 ? c.pos : Math.max(c.pos, c.neg));

          if (cusumStat > CUSUM_H) {
            if (!c.triggered) {
              c.triggered = true;
              c.dir = dir === -1 ? 'falling' : 'rising';
              c.triggeredAt = rec.timestamp;
              changeEvents.push({
                step: stepNo, timestamp: rec.timestamp, mode: mode,
                channel: ch, direction: c.dir, cusum: Math.round(cusumStat * 100) / 100
              });
              if (changeEvents.length > 60) changeEvents.shift();
            }
            cpTriggered = true;
            cpDir = c.dir;
            var csScore = Math.min(0.75, 0.32 + ((cusumStat - CUSUM_H) / (CUSUM_H * 2.5)) * 0.43);
            if (csScore > s) {
              s = csScore;
              if (signal === 'ok') signal = dir === -1 ? 'low' : 'rising';
            }
            activeChangePoints.push({ channel: ch, direction: cpDir, cusum: Math.round(cusumStat * 10) / 10, since: c.triggeredAt });
          } else if (cusumStat < CUSUM_H * 0.35 && c.triggered) {
            c.triggered = false;
            c.dir = null;
            c.triggeredAt = null;
          }

          // Mode-scoped slow-trend corroboration (same-mode buffer only)
          var tBuf = trendFor(mode, ch);
          tBuf.push(v);
          if (tBuf.length > TREND_N) tBuf.shift();
          var sl = slopeOf(tBuf);
          var trendNorm = b.scale > 0 ? sl / b.scale : 0;
          var driftAligned = dir === -1 ? (trendNorm < -0.03 && z < -1.4) : (trendNorm > 0.03 && z > 1.4);
          if (driftAligned) {
            var trScore = Math.min(0.55, Math.abs(trendNorm) * 6.5);
            if (trScore > s) {
              s = trScore;
              if (signal === 'ok') signal = dir === -1 ? 'low' : 'rising';
            }
          }
          out[ch] = {
            score: Math.min(1, s),
            signal: signal,
            z: Math.round(z * 100) / 100,
            trend: Math.round(trendNorm * 1000) / 1000,
            cusum: Math.round(cusumStat * 100) / 100,
            changePoint: cpTriggered,
            direction: cpDir,
            explain: Math.abs(z) >= 2.0
              ? ('z=' + z.toFixed(1) + 'σ vs ' + mode + ' baseline (med ' + b.med.toFixed(2) + (cpTriggered ? ', CUSUM change-point' : '') + ')')
              : 'Within learned ' + mode + ' baseline'
          };
        } else {
          ready = false;
          // Seed same-mode trend buffer without raising alarms during warm-up
          var warmBuf = trendFor(mode, ch);
          warmBuf.push(v);
          if (warmBuf.length > TREND_N) warmBuf.shift();
          out[ch] = { score: 0, signal: 'ok', z: 0, trend: 0, cusum: 0, changePoint: false, direction: null };
        }
      });

      var multivariateScore = activeChannels > 0 ? Math.min(1, Math.sqrt(sumDirZ2 / activeChannels) / 3.8) : 0;
      var baselineProgress = warmRatioCount > 0 ? Math.round((warmRatioSum / warmRatioCount) * 1000) / 1000 : 0;

      return {
        channels: out,
        mode: mode,
        baselineReady: ready,
        baselineProgress: ready ? 1 : baselineProgress,
        multivariateScore: Math.round(multivariateScore * 1000) / 1000,
        changePoints: activeChangePoints,
        residuals: computeResiduals(rec)
      };
    }

    return {
      learn: learn,
      score: score,
      computeResiduals: computeResiduals,
      changePoints: function () { return changeEvents.slice(); },
      baseline: function () {
        var snap = {};
        for (var m in baselines) {
          snap[m] = {};
          for (var c in baselines[m]) {
            var b = baselines[m][c];
            if (b.count >= WARMUP) {
              snap[m][c] = { median: b.med, scale: b.scale, samples: b.count, frozen: b.frozen };
            }
          }
        }
        return snap;
      },
      exportBaseline: function (meta) {
        meta = meta || {};
        var snap = {};
        var modeCount = 0;
        for (var m in baselines) {
          var modeEntry = {};
          var chCount = 0;
          for (var c in baselines[m]) {
            var b = baselines[m][c];
            if (b.frozen && b.count >= WARMUP && finite(b.med) && finite(b.scale) && b.scale > 0) {
              modeEntry[c] = { median: b.med, scale: b.scale, samples: b.count, frozen: true };
              chCount++;
            }
          }
          if (chCount > 0) { snap[m] = modeEntry; modeCount++; }
        }
        return {
          schemaVersion: '1.0',
          modelVersion: meta.modelVersion || 'pumptwin-core-1.0',
          assetId: meta.assetId || 'default-pump',
          savedAt: new Date().toISOString(),
          modeCount: modeCount,
          baselines: snap
        };
      },
      restoreBaseline: function (pkg, expected) {
        expected = expected || {};
        var maxAgeMs = typeof expected.maxAgeMs === 'number' ? expected.maxAgeMs : 30 * 24 * 60 * 60 * 1000;
        if (!pkg || typeof pkg !== 'object' || !pkg.baselines || typeof pkg.baselines !== 'object') {
          return { ok: false, reason: 'Invalid baseline snapshot payload.' };
        }
        if (pkg.modelVersion !== (expected.modelVersion || 'pumptwin-core-1.0')) {
          return { ok: false, reason: 'Model version mismatch.' };
        }
        if (pkg.assetId !== (expected.assetId || 'default-pump')) {
          return { ok: false, reason: 'Asset ID mismatch.' };
        }
        var savedMs = Date.parse(pkg.savedAt);
        var nowMs = typeof expected.nowMs === 'number' ? expected.nowMs : Date.now();
        if (!isFinite(savedMs) || nowMs - savedMs > maxAgeMs || savedMs > nowMs + 60000) {
          return { ok: false, reason: 'Baseline snapshot expired or timestamp invalid.' };
        }
        var allowedModes = { normal: 1, high_demand: 1, low_flow: 1, off: 1, maintenance: 1 };
        var restored = 0;
        for (var m in pkg.baselines) {
          if (!Object.prototype.hasOwnProperty.call(pkg.baselines, m) || !allowedModes[m]) continue;
          var src = pkg.baselines[m];
          if (!src || typeof src !== 'object') continue;
          for (var c in src) {
            if (!Object.prototype.hasOwnProperty.call(src, c) || MONITORED.indexOf(c) === -1) continue;
            var e = src[c];
            if (!e || e.frozen !== true || !finite(e.median) || !finite(e.scale) || e.scale <= 0 || !finite(e.samples) || e.samples < WARMUP) {
              continue;
            }
            if (!baselines[m]) baselines[m] = {};
            var buf = [];
            for (var k = 0; k < Math.max(WARMUP, 8); k++) buf.push(e.median);
            baselines[m][c] = { med: e.median, scale: e.scale, count: Math.floor(e.samples), frozen: true, buf: buf };
            restored++;
          }
        }
        return restored > 0
          ? { ok: true, restoredChannels: restored }
          : { ok: false, reason: 'No valid frozen channels found in baseline snapshot.' };
      },
      warmup: function () { return WARMUP; },
      reset: function () { baselines = {}; trends = {}; cusums = {}; changeEvents = []; stepNo = 0; }
    };
  }

  var D = { create: create, MONITORED: MONITORED, computeResiduals: computeResiduals };
  if (typeof module !== 'undefined' && module.exports) module.exports = D;
  root.PumpDetect = D;
})(this);
