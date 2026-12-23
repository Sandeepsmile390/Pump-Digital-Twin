/* Synthetic split-conformal calibration for PumpTwin RUL intervals.
   Uses disjoint calibration and held-out seed banks to compute empirical 80%
   prediction interval multipliers (q_lo, q_hi) per fault class / global fallback.
   Results apply strictly to the synthetic telemetry generator — NOT field data. */
'use strict';

var Sim = require('./telemetry-sim.js');
var Engine = require('../core/engine.js');

var CAL_SEEDS = [2, 4, 6, 8, 10, 12, 14, 16, 18, 20, 22, 24];
var TEST_SEEDS = [101, 103, 107, 109, 113, 127, 131, 137, 139, 149];
var FAULTS = [
  { type: 'bearing_wear', dur: 250 },
  { type: 'motor_overload', dur: 150 },
  { type: 'impeller_degradation', dur: 150 },
  { type: 'suction_starved', dur: 150 }
];

function collectResiduals(seeds) {
  var rows = [];
  seeds.forEach(function (seed) {
    FAULTS.forEach(function (f) {
      var run = Sim.simulate({ seed: seed, faultType: f.type, faultDuration: f.dur });
      var eng = Engine.create();
      for (var i = 0; i < run.records.length; i++) {
        var o = eng.step(run.records[i]);
        var t = run.truth[i];
        if (t.fault_type === 'none' || !o.rul || o.rul.overall === null || !isFinite(o.rul.overall)) continue;
        var trueRul = Math.max(0, (1 - t.wear_fraction) * f.dur / 60);
        rows.push({
          fault: f.type,
          channel: o.rul.ruling,
          pred: o.rul.overall,
          olsLo: o.rul.lowerHours,
          olsHi: o.rul.upperHours,
          truth: trueRul,
          err: trueRul - o.rul.overall
        });
      }
    });
  });
  return rows;
}

function quantile(arr, q) {
  var s = arr.slice().sort(function (a, b) { return a - b; });
  if (!s.length) return 0;
  var idx = Math.max(0, Math.min(s.length - 1, Math.floor(q * (s.length - 1))));
  return s[idx];
}

var cal = collectResiduals(CAL_SEEDS);
var test = collectResiduals(TEST_SEEDS);

// Relative signed residuals: (truth - pred) / max(0.5, pred)
var byChannel = {};
var allRel = [];
cal.forEach(function (r) {
  var rel = r.err / Math.max(0.5, r.pred);
  allRel.push(rel);
  if (!byChannel[r.channel]) byChannel[r.channel] = [];
  byChannel[r.channel].push(rel);
});

var globalLo = quantile(allRel, 0.10);
var globalHi = quantile(allRel, 0.90);
var channelBands = {};
Object.keys(byChannel).sort().forEach(function (ch) {
  channelBands[ch] = {
    n: byChannel[ch].length,
    q10: Math.round(quantile(byChannel[ch], 0.10) * 1000) / 1000,
    q90: Math.round(quantile(byChannel[ch], 0.90) * 1000) / 1000
  };
});

// Evaluate OLS-only vs OLS+Conformal union on disjoint held-out seeds
var olsCov = 0, olsWidth = 0, confCov = 0, confWidth = 0;
test.forEach(function (r) {
  if (r.truth >= r.olsLo && r.truth <= r.olsHi) olsCov++;
  olsWidth += (r.olsHi - r.olsLo);
  var b = channelBands[r.channel] || { q10: globalLo, q90: globalHi };
  var scale = Math.max(0.5, r.pred);
  var cLo = Math.max(0, Math.min(r.olsLo, r.pred + b.q10 * scale));
  var cHi = Math.min(360, Math.max(r.olsHi, r.pred + b.q90 * scale));
  if (r.truth >= cLo && r.truth <= cHi) confCov++;
  confWidth += (cHi - cLo);
});

console.log('Calibration samples:', cal.length, '| Held-out test samples:', test.length);
console.log('Global q10/q90 relative residuals:', Math.round(globalLo * 1000) / 1000, Math.round(globalHi * 1000) / 1000);
console.log('Per-channel calibrated bands:', JSON.stringify(channelBands, null, 2));
console.log('Held-out 80% target coverage (OLS only):       ' + (test.length ? (olsCov * 100 / test.length).toFixed(1) : 'n/a') + '% | mean width ' + (test.length ? (olsWidth / test.length).toFixed(2) : 'n/a') + ' h');
console.log('Held-out 80% target coverage (OLS+conformal):  ' + (test.length ? (confCov * 100 / test.length).toFixed(1) : 'n/a') + '% | mean width ' + (test.length ? (confWidth / test.length).toFixed(2) : 'n/a') + ' h');

