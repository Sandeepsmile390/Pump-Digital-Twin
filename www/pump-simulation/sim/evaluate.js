/* Deterministic multi-scenario evaluation against a separate truth array.
   Results describe this synthetic generator only; they are not field metrics. */
(function () {
  'use strict';
  var Sim = require('./telemetry-sim.js');
  var Engine = require('../core/engine.js');

  function scoreRun(name, opts) {
    var run = Sim.simulate(opts);
    var eng = Engine.create();
    var qualityEngine = Engine.create();
    var durationsMs = [];
    var out = run.records.map(function (r) {
      var start = process.hrtime.bigint();
      var result = eng.step(r);
      durationsMs.push(Number(process.hrtime.bigint() - start) / 1e6);
      return result;
    });
    var truth = run.truth;
    var tp = 0, fp = 0, fn = 0, tn = 0;
    var qualityTp = 0, qualityFp = 0, qualityFn = 0;
    var firstAlert = null, faultStart = null;
    var diagHits = 0, diagTotal = 0;
    var rulAbsError = 0, rulCount = 0;

    for (var i = 0; i < out.length; i++) {
      var t = truth[i], o = out[i];
      var actualBadSensor = t.injected_quality !== 'ok';
      // Re-run a second clean quality stream with upstream quality labels
      // stripped, so the sensor metric measures the gate's own checks.
      var unlabeledRecord = Object.assign({}, run.records[i], { sensor_quality: ['ok'] });
      var automaticallyRejected = qualityEngine.step(unlabeledRecord).stage === 'data-quality';
      if (actualBadSensor && automaticallyRejected) qualityTp++;
      else if (!actualBadSensor && automaticallyRejected) qualityFp++;
      else if (actualBadSensor && !automaticallyRejected) qualityFn++;

      if (o.stage === 'data-quality' || o.stage === 'stopped') continue;
      var predictedFault = o.stage !== 'nominal';
      var actualFault = t.fault_type !== 'none';
      if (predictedFault && actualFault) tp++;
      else if (predictedFault && !actualFault) fp++;
      else if (!predictedFault && actualFault) fn++;
      else tn++;

      if (actualFault && t.fault_start_step !== null && faultStart === null) faultStart = t.fault_start_step;
      if (predictedFault && firstAlert === null && faultStart !== null && i >= faultStart) firstAlert = i;

      if (predictedFault && actualFault && o.diagnosis && o.diagnosis[0]) {
        diagTotal++;
        if (o.diagnosis[0].id === t.fault_type) diagHits++;
      }
      if (actualFault && o.rul && o.rul.overall !== null && isFinite(o.rul.overall)) {
        var trueRul = Math.max(0, (1 - t.wear_fraction) * (opts.faultDuration || 250) / 60);
        rulAbsError += Math.abs(o.rul.overall - trueRul);
        rulCount++;
      }
    }

    var precision = tp + fp > 0 ? tp / (tp + fp) : 0;
    var recall = tp + fn > 0 ? tp / (tp + fn) : 0;
    var f1 = precision + recall > 0 ? 2 * precision * recall / (precision + recall) : 0;
    var far = tn + fp > 0 ? fp / (tn + fp) : 0;
    var latency = firstAlert !== null && faultStart !== null ? firstAlert - faultStart : null;
    var qualityPrecision = qualityTp + qualityFp ? qualityTp / (qualityTp + qualityFp) : 0;
    var qualityRecall = qualityTp + qualityFn ? qualityTp / (qualityTp + qualityFn) : 0;
    var qualityF1 = qualityPrecision + qualityRecall ? 2 * qualityPrecision * qualityRecall / (qualityPrecision + qualityRecall) : 0;
    durationsMs.sort(function (a, b) { return a - b; });
    var p95 = durationsMs[Math.min(durationsMs.length - 1, Math.floor(durationsMs.length * 0.95))] || 0;

    console.log('\n=== ' + name + ' ===');
    console.log('samples evaluated: ' + (tp + fp + fn + tn) + ' (quality-rejected excluded)');
    console.log('detection precision ' + (precision * 100).toFixed(1) + '% | recall ' + (recall * 100).toFixed(1) +
      '% | F1 ' + (f1 * 100).toFixed(1) + '% | healthy false alarms ' + (far * 100).toFixed(2) + '%');
    console.log('detection latency: ' + (latency === null ? 'n/a' : latency + ' min') +
      ' | diagnosis accuracy on fault-positive alarms: ' + (diagTotal ? (diagHits * 100 / diagTotal).toFixed(1) : 'n/a') + '% (' + diagHits + '/' + diagTotal + ')');
    if (rulCount) console.log('RUL absolute error: MAE ' + (rulAbsError / rulCount).toFixed(2) + ' h over ' + rulCount + ' fault samples');
    if (qualityTp + qualityFp + qualityFn) console.log('sensor-event detection (source labels stripped): precision ' + (qualityPrecision * 100).toFixed(1) +
      '% | recall ' + (qualityRecall * 100).toFixed(1) + '% | F1 ' + (qualityF1 * 100).toFixed(1) + '%');
    console.log('engine step time: mean ' + (durationsMs.reduce(function (a, b) { return a + b; }, 0) / durationsMs.length).toFixed(3) +
      ' ms | p95 ' + p95.toFixed(3) + ' ms (Node runtime, this machine)');
    return { precision: precision, recall: recall, f1: f1, far: far, latency: latency,
      diagAccuracy: diagTotal ? diagHits / diagTotal : 0, rulMaeHours: rulCount ? rulAbsError / rulCount : null,
      qualityF1: qualityF1, stepP95Ms: p95 };
  }

  scoreRun('bearing wear (seed 42)', { seed: 42, faultType: 'bearing_wear' });
  scoreRun('bearing wear (seed 99)', { seed: 99, faultType: 'bearing_wear' });
  scoreRun('motor overload (seed 17)', { seed: 17, faultType: 'motor_overload', faultDuration: 150 });
  scoreRun('impeller degradation (seed 23)', { seed: 23, faultType: 'impeller_degradation', faultDuration: 150 });
  scoreRun('suction starvation (seed 31)', { seed: 31, faultType: 'suction_starved', faultDuration: 150 });
  scoreRun('sensor disruption with healthy asset (seed 7)', {
    seed: 7, faultType: 'none', faultStart: 999999, sensorDropouts: true
  });
  scoreRun('healthy baseline (seed 8)', {
    seed: 8, faultType: 'none', faultStart: 999999, sensorDropouts: false
  });
  scoreRun('late bearing wear (onset step 300)', {
    seed: 5, faultType: 'bearing_wear', faultStart: 300, faultDuration: 170
  });
})();
