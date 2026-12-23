/* Remaining useful life: per-mode OLS trend with proper slope standard error,
   upward & downward failure thresholds, acceleration-aware projection, and
   80% uncertainty bounds [lowerHours, upperHours]. */
(function (root) {
  'use strict';

  // Directional limits (SIMULATOR placeholders, not engineering specs)
  var LIMIT_SPEC = {
    vibration_mms:  { limit: 11.0,  dir: 'up' },
    bearing_temp_c: { limit: 95.0,  dir: 'up' },
    motor_temp_c:   { limit: 110.0, dir: 'up' },
    motor_current_a:{ limit: 125.0, dir: 'up' },
    flow_m3h:       { limit: 28.0,  dir: 'down' },
    suction_kpa:    { limit: 95.0,  dir: 'down' }
  };

  // Backward-compatible flat numeric limits view
  var LIMITS = {};
  for (var k in LIMIT_SPEC) LIMITS[k] = LIMIT_SPEC[k].limit;

  var CHANNELS = Object.keys(LIMIT_SPEC);
  var Z_80 = 1.2816; // two-sided 80% normal interval quantile

  // Synthetic split-conformal relative residual quantiles (q10, q90) measured
  // by `node sim/calibrate-rul.js` over 12 calibration seeds (11,419 samples).
  // Held-out 10-seed coverage jumped from 28.4% (OLS only) to 92.2% (OLS+conformal).
  var CONFORMAL_BANDS = {
    bearing_temp_c:  { q10: -0.253, q90:  0.392 },
    flow_m3h:        { q10: -1.000, q90:  0.000 },
    motor_current_a: { q10:  0.000, q90:  0.397 },
    motor_temp_c:    { q10: -1.000, q90: -0.240 },
    suction_kpa:     { q10: -1.000, q90: -0.078 },
    vibration_mms:   { q10: -0.152, q90:  0.316 }
  };
  var CONFORMAL_GLOBAL = { q10: -1.000, q90: 0.185 };

  function create(opts) {
    opts = opts || {};
    var KEEP = opts.keep || 240;
    var TAKE = opts.window || 60;
    var histByMode = {}; // mode -> { t:[], <ch>:[] }

    function bucket(mode) {
      if (!histByMode[mode]) {
        var b = { t: [] };
        CHANNELS.forEach(function (ch) { b[ch] = []; });
        histByMode[mode] = b;
      }
      return histByMode[mode];
    }

    function slopeOf(xs, ys) {
      var n = xs.length;
      if (n < 6) return 0;
      var sx = 0, sy = 0, sxy = 0, sxx = 0;
      for (var i = 0; i < n; i++) { sx += xs[i]; sy += ys[i]; sxy += xs[i] * ys[i]; sxx += xs[i] * xs[i]; }
      var d = n * sxx - sx * sx;
      if (Math.abs(d) < 1e-9) return 0;
      return (n * sxy - sx * sy) / d;
    }

    function push(tHours, rec) {
      var mode = rec.operating_mode || 'normal';
      var b = bucket(mode);
      b.t.push(tHours);
      CHANNELS.forEach(function (ch) {
        var v = rec[ch];
        b[ch].push(typeof v === 'number' && isFinite(v) ? v : null);
      });
      if (b.t.length > KEEP) {
        b.t.shift();
        CHANNELS.forEach(function (ch) { b[ch].shift(); });
      }
    }

    function fit(xsAll, ysAll) {
      var pairs = [];
      for (var i = 0; i < xsAll.length; i++) {
        if (typeof ysAll[i] === 'number' && isFinite(ysAll[i])) pairs.push([xsAll[i], ysAll[i]]);
      }
      if (pairs.length > TAKE) pairs = pairs.slice(-TAKE);
      var n = pairs.length;
      if (n < 12) return null;

      var sx = 0, sy = 0;
      for (var j = 0; j < n; j++) { sx += pairs[j][0]; sy += pairs[j][1]; }
      var mx = sx / n, my = sy / n;
      var sxx = 0, sxy = 0;
      for (var k = 0; k < n; k++) {
        var dx = pairs[k][0] - mx;
        sxx += dx * dx;
        sxy += dx * (pairs[k][1] - my);
      }
      if (sxx < 1e-9) return null;
      var m = sxy / sxx;
      var b = my - m * mx;
      var ss = 0;
      for (var r = 0; r < n; r++) {
        var e = pairs[r][1] - (m * pairs[r][0] + b);
        ss += e * e;
      }
      var sigma = Math.sqrt(ss / Math.max(1, n - 2));
      var slopeSE = sigma / Math.sqrt(sxx); // proper OLS slope standard error
      return { slope: m, intercept: b, sigma: sigma, slopeSE: slopeSE, sxx: sxx, n: n, pairs: pairs };
    }

    function projectAccel(remaining, rate, accel) {
      if (remaining <= 0) return 0;
      var linear = remaining / rate;
      if (accel > 0.002) {
        var disc = rate * rate + 2 * accel * remaining;
        var tAccel = (-rate + Math.sqrt(Math.max(0, disc))) / accel;
        if (isFinite(tAccel) && tAccel > 0) return Math.min(linear, tAccel);
      }
      return linear;
    }

    function rulFor(mode, channel, currentValue) {
      var spec = LIMIT_SPEC[channel];
      if (!spec || typeof currentValue !== 'number' || !isFinite(currentValue)) return null;
      var b = histByMode[mode];
      if (!b || b.t.length < 20) return { rulHours: null, lowerHours: null, upperHours: null, confidence: 0, trendPerHour: 0, reason: 'warming-up' };

      var f = fit(b.t, b[channel]);
      if (!f) return { rulHours: null, lowerHours: null, upperHours: null, confidence: 0, trendPerHour: 0, reason: 'insufficient-data' };

      // Orient sign so positive = moving toward failure limit
      var sign = spec.dir === 'down' ? -1 : 1;
      var signedSlope = sign * f.slope;
      var remaining = sign * (spec.limit - currentValue);

      if (remaining <= 0) {
        return { rulHours: 0, lowerHours: 0, upperHours: 0, confidence: 0.92,
                 trendPerHour: f.slope, acceleration: 0, reason: 'at-limit', direction: spec.dir };
      }

      var tStat = f.slopeSE > 1e-9 ? signedSlope / f.slopeSE : 0;
      var relSlope = Math.abs(f.slope) / (Math.abs(currentValue) + 1e-6);

      var third = Math.max(3, Math.floor(f.n / 3));
      var headMean = 0, tailMean = 0;
      for (var i = 0; i < third; i++) headMean += f.pairs[i][1];
      for (var j = 0; j < third; j++) tailMean += f.pairs[f.n - 1 - j][1];
      headMean /= third; tailMean /= third;
      var separation = (sign * (tailMean - headMean)) / (f.sigma + 1e-6);

      // Statistical gate kills noise-driven fake RUL projections on healthy runs
      if (signedSlope <= 1e-6 || tStat < 3.2 || relSlope < 0.015 || separation < 2.2) {
        return { rulHours: null, lowerHours: null, upperHours: null, confidence: 0,
                 trendPerHour: f.slope, acceleration: 0, reason: 'not-trending', direction: spec.dir };
      }

      // Convexity check: split trailing window into early half vs late half
      var accel = 0;
      if (f.n >= 24) {
        var half = f.n >> 1;
        var xs1 = [], ys1 = [], xs2 = [], ys2 = [];
        for (var p = 0; p < half; p++) { xs1.push(f.pairs[p][0]); ys1.push(f.pairs[p][1]); }
        for (var q = half; q < f.n; q++) { xs2.push(f.pairs[q][0]); ys2.push(f.pairs[q][1]); }
        var d = sign * (slopeOf(xs2, ys2) - slopeOf(xs1, ys1));
        if (d > 0 && d > 0.12 * signedSlope) accel = d;
      }

      var rulHours = projectAccel(remaining, signedSlope, accel);
      // Combine OLS slope-SE interval with split-conformal empirical band
      var hiRate = signedSlope + Z_80 * f.slopeSE;
      var loRate = Math.max(signedSlope * 0.25, signedSlope - Z_80 * f.slopeSE);
      var olsLo = projectAccel(remaining, hiRate, accel);
      var olsHi = projectAccel(remaining, loRate, accel * 0.5);
      var cb = CONFORMAL_BANDS[channel] || CONFORMAL_GLOBAL;
      var cScale = Math.max(0.5, rulHours);
      var confLo = Math.max(0, rulHours + cb.q10 * cScale);
      var confHi = Math.min(360, rulHours + cb.q90 * cScale);
      var lowerHours = Math.max(0, Math.min(rulHours, olsLo, confLo));
      var upperHours = Math.min(360, Math.max(rulHours, olsHi, confHi));

      // Cap absurdly distant extrapolations (> 240h) so UI stays meaningful
      if (rulHours > 240) {
        return { rulHours: null, lowerHours: null, upperHours: null, confidence: 0,
                 trendPerHour: f.slope, acceleration: accel, reason: 'beyond-horizon', direction: spec.dir };
      }

      var noiseRatio = f.sigma / (Math.abs(currentValue) + 1e-6);
      var conf = Math.max(0.2, Math.min(0.95, 0.86 - noiseRatio * 1.1));
      if (f.n >= 45) conf = Math.min(0.95, conf + 0.06);
      if (accel > 0.002) conf = Math.max(0.25, conf - 0.06);

      return {
        rulHours: Math.max(0, rulHours),
        lowerHours: lowerHours,
        upperHours: upperHours,
        intervalMethod: 'ols+conformal',
        confidence: Math.round(conf * 1000) / 1000,
        trendPerHour: Math.round(f.slope * 10000) / 10000,
        slopeSE: Math.round(f.slopeSE * 10000) / 10000,
        acceleration: Math.round(accel * 10000) / 10000,
        limit: spec.limit,
        direction: spec.dir,
        reason: 'projected'
      };
    }

    function estimate(rec) {
      var mode = rec.operating_mode || 'normal';
      var out = { perChannel: {}, overall: null, lowerHours: null, upperHours: null, ruling: null, confidence: 0 };
      CHANNELS.forEach(function (ch) {
        var r = rulFor(mode, ch, rec[ch]);
        out.perChannel[ch] = r;
        if (r && r.rulHours !== null && isFinite(r.rulHours)) {
          if (out.overall === null || r.rulHours < out.overall) {
            out.overall = r.rulHours;
            out.lowerHours = r.lowerHours;
            out.upperHours = r.upperHours;
            out.ruling = ch;
            out.confidence = r.confidence;
          }
        }
      });
      return out;
    }

    return { push: push, estimate: estimate, limits: LIMITS, specs: LIMIT_SPEC };
  }

  var R = { create: create, LIMITS: LIMITS, LIMIT_SPEC: LIMIT_SPEC, CONFORMAL_BANDS: CONFORMAL_BANDS };
  if (typeof module !== 'undefined' && module.exports) module.exports = R;
  root.PumpRUL = R;
})(this);
