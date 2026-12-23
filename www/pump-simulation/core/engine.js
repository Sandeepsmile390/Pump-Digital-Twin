/* PumpTwin inference engine: orchestrates quality → detection → asset graph →
   diagnosis → RUL → what-if. Pure logic, no DOM: runs identically in browser
   and Node (used for the offline evaluation). */
(function (root) {
  'use strict';

  function deps() {
    if (typeof module !== 'undefined' && module.exports) {
      return {
        Quality: require('./quality.js'), Detect: require('./detect.js'),
        Graph: require('./graph.js'), Diagnose: require('./diagnose.js'),
        RUL: require('./rul.js'), WhatIf: require('./whatif.js')
      };
    }
    return {
      Quality: root.PumpQuality, Detect: root.PumpDetect, Graph: root.PumpGraph,
      Diagnose: root.PumpDiagnose, RUL: root.PumpRUL, WhatIf: root.PumpWhatIf
    };
  }

  // Deep-copy the live graph so each result keeps its own snapshot.
  function cloneGraph(g) {
    var out = {};
    for (var id in g) {
      var n = g[id];
      out[id] = {
        id: n.id, label: n.label, role: n.role,
        condition: n.condition, anomaly: n.anomaly, status: n.status,
        lastUpdated: n.lastUpdated,
        evidence: (n.evidence || []).map(function (e) {
          return { channel: e.channel, signal: e.signal, score: e.score };
        })
      };
    }
    return out;
  }

  var MODEL_VERSION = 'pumptwin-core-1.0';
  var MAX_PATTERNS = 50;

  function create(opts) {
    opts = opts || {};
    var D = deps();
    var quality = D.Quality.create();
    var detector = D.Detect.create(opts);
    var graph = D.Graph.create();
    var rul = D.RUL.create(opts);
    var assetId = opts.assetId || 'default-pump';

    var startedAt = null, sampleCount = 0, lastGoodRecord = null;
    var degraded = 0, history = [], simClock = 0;
    var patternMemory = [];
    var patternSeq = 0;

    function recordPattern(rec, r) {
      if (!r || !r.detection || !r.detection.baselineReady || !r.detection.anyAlarm) return;
      if ((r.detection.maxAlarm || 0) <= 0.5) return;
      var topCh = null, topScore = 0;
      for (var ch in r.detection.channels) {
        if (r.detection.channels[ch].score > topScore) {
          topScore = r.detection.channels[ch].score;
          topCh = ch;
        }
      }
      if (!topCh) return;
      var topHyp = r.diagnosis && r.diagnosis[0] ? r.diagnosis[0].id : 'unknown';
      var key = r.mode + '|' + topHyp + '|' + topCh;
      var prov = rec.provenance || 'UNAVAILABLE';
      var ev = (r.diagnosis && r.diagnosis[0] && Array.isArray(r.diagnosis[0].evidence))
        ? r.diagnosis[0].evidence.map(function (e) { return { channel: e.channel, signal: e.signal, score: e.score }; })
        : [{ channel: topCh, signal: r.detection.channels[topCh].signal, score: topScore }];
      for (var i = patternMemory.length - 1; i >= 0; i--) {
        var existing = patternMemory[i];
        if (!existing.resolved && existing.signature === key) {
          existing.lastSeenTs = rec.timestamp || new Date().toISOString();
          existing.count++;
          if (topScore > existing.peakScore) {
            existing.peakScore = Math.round(topScore * 1000) / 1000;
            existing.evidence = ev;
          }
          return;
        }
      }
      patternSeq++;
      patternMemory.push({
        id: 'pat-' + patternSeq,
        signature: key,
        assetId: assetId,
        modelVersion: MODEL_VERSION,
        mode: r.mode,
        topHypothesis: topHyp,
        topChannel: topCh,
        peakScore: Math.round(topScore * 1000) / 1000,
        count: 1,
        firstSeenTs: rec.timestamp || new Date().toISOString(),
        lastSeenTs: rec.timestamp || new Date().toISOString(),
        provenance: prov,
        evidence: ev,
        resolved: false,
        resolutionNote: ''
      });
      if (patternMemory.length > MAX_PATTERNS) patternMemory.shift();
    }

    function step(rec) {
      sampleCount++;
      var ts = rec.timestamp;
      var parsedTs = Date.parse(ts);
      if (startedAt === null && isFinite(parsedTs)) startedAt = parsedTs;
      var tHours = (startedAt !== null && isFinite(parsedTs)) ? (parsedTs - startedAt) / 3600000 : simClock;
      if (isFinite(tHours)) simClock = tHours;

      var q = quality.check(rec);
      var mode = rec.operating_mode || 'normal';
      var stopped = (mode === 'off' || mode === 'maintenance');

      var r = {
        timestamp: ts, mode: mode, tHours: tHours,
        quality: { ok: q.ok, flags: q.flags, trust: q.trust, details: q.details || {} },
        detection: { channels: {}, anyAlarm: false, maxAlarm: 0, baselineReady: false, baselineProgress: 0, multivariateScore: 0, changePoints: [] },
        residuals: null,
        graph: cloneGraph(graph), diagnosis: null,
        rul: { perChannel: {}, overall: null, lowerHours: null, upperHours: null, ruling: null, confidence: 0 },
        whatIf: null,
        urgency: 'normal',
        stage: 'nominal', summary: ''
      };

      if (q.ok && !stopped) {
        var scores = detector.score(q.cleaned);
        var hasAnyAlarmPreLearn = false;
        for (var pch in scores.channels) {
          if (scores.channels[pch].score > 0.25) { hasAnyAlarmPreLearn = true; break; }
        }
        // Learn baseline AFTER scoring, only on healthy eligible samples without an active alarm
        // or explicit source fault tag so faults cannot contaminate an unfrozen baseline window.
        var explicitFaultTag = q.cleaned.event_tag && ['dead_head', 'cavitation', 'bearing_overheat', 'motor_overload', 'impeller_degradation', 'sensor_spike', 'sensor_stuck'].indexOf(q.cleaned.event_tag) !== -1;
        if (!hasAnyAlarmPreLearn && !explicitFaultTag) {
          detector.learn(mode, q.cleaned);
        }
        r.detection = {
          channels: scores.channels,
          anyAlarm: hasAnyAlarmPreLearn,
          maxAlarm: 0,
          baselineReady: scores.baselineReady,
          baselineProgress: scores.baselineProgress !== undefined ? scores.baselineProgress : (scores.baselineReady ? 1 : 0),
          multivariateScore: scores.multivariateScore || 0,
          changePoints: scores.changePoints || []
        };
        r.residuals = scores.residuals || null;
        for (var ch in scores.channels) {
          var sc = scores.channels[ch].score;
          if (sc > 0.25) r.detection.anyAlarm = true;
          if (sc > r.detection.maxAlarm) r.detection.maxAlarm = sc;
        }

        D.Graph.apply(graph, scores.channels, ts);
        // Roll overall pump_assembly node condition up from subsystem nodes
        if (graph.pump_assembly) {
          var subMax = Math.max(
            graph.bearing ? graph.bearing.anomaly : 0,
            graph.motor ? graph.motor.anomaly : 0,
            graph.hydraulic_path ? graph.hydraulic_path.anomaly : 0,
            graph.flow_path ? graph.flow_path.anomaly : 0
          );
          var rollup = Math.max(r.detection.multivariateScore * 0.75, subMax * 0.85);
          graph.pump_assembly.anomaly = Math.min(1, rollup);
          graph.pump_assembly.condition = Math.max(0, 1 - graph.pump_assembly.anomaly);
          graph.pump_assembly.status = rollup >= 0.75 ? 'critical'
            : rollup >= 0.5 ? 'fault' : rollup >= 0.25 ? 'degraded' : 'healthy';
        }
        r.graph = cloneGraph(graph);            // snapshot, not a live reference
        rul.push(tHours, q.cleaned);
        r.rul = rul.estimate(q.cleaned);

        if (r.detection.anyAlarm) {
          r.diagnosis = D.Diagnose.rank(scores.channels);
          degraded++;
        } else { degraded = 0; }

        var cond = graph.pump_assembly ? graph.pump_assembly.condition : 1;
        var rate = (r.rul && r.rul.overall && r.rul.overall > 0)
                   ? Math.max(0.004, (1 - cond) / r.rul.overall)
                   : (cond > 0.8 && r.detection.maxAlarm < 0.25 ? 0 : 0.004);
        r.whatIf = D.WhatIf.evaluate({
          rulHours: r.rul ? r.rul.overall : null, ratePerHour: rate,
          wear: 1 - cond, risk: r.detection.maxAlarm, condition: cond,
          topHypothesis: r.diagnosis && r.diagnosis[0] ? r.diagnosis[0].id : null,
          flowM3h: q.cleaned.flow_m3h,
          diffPressureKpa: q.cleaned.discharge_kpa - q.cleaned.suction_kpa,
          motorCurrentA: q.cleaned.motor_current_a,
          bearingTempC: q.cleaned.bearing_temp_c,
          ambientTempC: q.cleaned.ambient_temp_c
        });

        r.stage = r.detection.maxAlarm >= 0.75 ? 'severe'
                : r.detection.maxAlarm >= 0.5  ? 'moderate'
                : r.detection.maxAlarm >= 0.25 ? 'early' : 'nominal';

        r.urgency = r.stage === 'severe' || (r.rul.overall !== null && r.rul.overall < 1.5) ? 'immediate'
                  : r.stage === 'moderate' || (r.rul.overall !== null && r.rul.overall < 4) ? 'urgent'
                  : r.stage === 'early' ? 'schedule'
                  : r.detection.multivariateScore > 0.35 ? 'monitor' : 'normal';

        r.summary = summaryFor(r);
        recordPattern(q.cleaned, r);

        if (q.cleaned.vibration_mms !== undefined) {
          history.push({
            t: tHours, t_label: String(ts || '').slice(11, 16), mode: mode,
            vibration: q.cleaned.vibration_mms,
            bearing_temp: q.cleaned.bearing_temp_c,
            motor_temp: q.cleaned.motor_temp_c,
            current: q.cleaned.motor_current_a,
            flow: q.cleaned.flow_m3h,
            alarm: r.detection.maxAlarm,
            mv: r.detection.multivariateScore,
            cp: r.detection.changePoints.length > 0,
            stage: r.stage,
            rul: r.rul ? r.rul.overall : null
          });
          if (history.length > 600) history.shift();
        }
        lastGoodRecord = q.cleaned;
      } else {
        r.stage = stopped ? 'stopped' : 'data-quality';
        r.urgency = stopped ? 'normal' : 'monitor';
        r.summary = stopped
          ? 'Pump is ' + mode + ' — running-condition checks are paused.'
          : 'Reading rejected (' + q.flags.join(', ') + ') — excluded from inference.';
        if (q.ok) { D.Graph.apply(graph, {}, ts); r.graph = cloneGraph(graph); }
        else if (D.Graph.applyQuality) { D.Graph.applyQuality(graph, q, ts); r.graph = cloneGraph(graph); }
      }

      return r;
    }

    function summaryFor(r) {
      if (!r.detection.baselineReady) {
        return 'Learning baseline for "' + r.mode + '" mode — ' + sampleCount + ' samples seen.';
      }
      if (!r.detection.anyAlarm) {
        return 'Operating normally in "' + r.mode + '" mode. No channel outside its learned baseline.';
      }
      var top = r.diagnosis && r.diagnosis[0];
      var rulTxt = (r.rul && r.rul.overall !== null)
        ? ' Projected time-to-limit ≈ ' + r.rul.overall.toFixed(1) + ' h (confidence ' +
          Math.round(r.rul.confidence * 100) + '%).' : '';
      return (top ? top.label : 'Anomaly') + ' — ' +
             (top ? 'confidence ' + Math.round(top.confidence * 100) + '%. ' : '') + rulTxt;
    }

    function clonePatterns() {
      return patternMemory.map(function (p) {
        return {
          id: p.id, signature: p.signature, assetId: p.assetId, modelVersion: p.modelVersion,
          mode: p.mode, topHypothesis: p.topHypothesis, topChannel: p.topChannel,
          peakScore: p.peakScore, count: p.count, firstSeenTs: p.firstSeenTs, lastSeenTs: p.lastSeenTs,
          provenance: p.provenance, resolved: p.resolved, resolutionNote: p.resolutionNote,
          evidence: (p.evidence || []).map(function (e) { return { channel: e.channel, signal: e.signal, score: e.score }; })
        };
      });
    }

    function resolvePattern(id, note) {
      for (var i = 0; i < patternMemory.length; i++) {
        if (patternMemory[i].id === id) {
          patternMemory[i].resolved = true;
          patternMemory[i].resolutionNote = String(note || 'Marked resolved by operator').slice(0, 200);
          patternMemory[i].resolvedAt = new Date().toISOString();
          return true;
        }
      }
      return false;
    }

    function clearPatterns() { patternMemory = []; patternSeq = 0; }

    function snapshot() {
      return {
        modelVersion: MODEL_VERSION,
        assetId: assetId,
        samples: sampleCount, simClock: simClock, history: history,
        graph: graph, lastGood: lastGoodRecord, baseline: detector.baseline(),
        patternMemory: clonePatterns()
      };
    }

    function reset() {
      quality.reset();
      detector = D.Detect.create(opts);
      graph = D.Graph.create();
      rul = D.RUL.create(opts);
      startedAt = null; sampleCount = 0; degraded = 0; history = []; simClock = 0; lastGoodRecord = null;
      patternMemory = []; patternSeq = 0;
    }

    return {
      step: step,
      snapshot: snapshot,
      reset: reset,
      graph: function () { return graph; },
      getPatterns: clonePatterns,
      resolvePattern: resolvePattern,
      clearPatterns: clearPatterns,
      exportBaselineSnapshot: function () {
        return detector.exportBaseline ? detector.exportBaseline({ assetId: assetId, modelVersion: MODEL_VERSION }) : null;
      },
      restoreBaselineSnapshot: function (pkg, expectedOpts) {
        if (!detector.restoreBaseline) return { ok: false, reason: 'Detector does not support baseline restore.' };
        var exp = Object.assign({ assetId: assetId, modelVersion: MODEL_VERSION }, expectedOpts || {});
        return detector.restoreBaseline(pkg, exp);
      }
    };
  }

  var E = { create: create };
  if (typeof module !== 'undefined' && module.exports) module.exports = E;
  root.PumpEngine = E;
})(this);
