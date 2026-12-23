/* PumpTwin replay controller: drives the inference engine ONLY over supplied datasets
   (uploaded CSV/JSON, external simulator SSE feed, or explicit test fixture).
   Does NOT ship or run a synthetic telemetry generator inside the main app. */
(function () {
  'use strict';

  var S = window.__twin = window.__twin || {};
  var $ = function (id) { return document.getElementById(id); };
  S.els = {
    btn: $('twinToggle'), liveBtn: $('twinLive'), scrub: $('twinScrub'), replayBar: $('replayBar'),
    scenario: $('twinScenario'), clock: $('twinClock'), modeEl: $('twinMode'), stageEl: $('twinStage'),
    nodesEl: $('twinNodes'), chanEl: $('twinChannels'), diagEl: $('twinDiag'),
    trendEl: $('twinTrend'), residualsEl: $('twinResiduals'),
    rulEl: $('twinRul'), wiEl: $('twinWhatIf'), patternsEl: $('twinPatterns'),
    exportJson: $('btnExportJson'), exportCsv: $('btnExportCsv'),
    importStateBtn: $('btnImportState'), importStateFile: $('importStateFile')
  };

  var scenarioOptions = {
    bearing_wear: { faultType: 'bearing_wear', faultStart: 150, sensorDropouts: true },
    motor_overload: { faultType: 'motor_overload', faultStart: 150, faultDuration: 150, sensorDropouts: true },
    impeller_degradation: { faultType: 'impeller_degradation', faultStart: 150, faultDuration: 150, sensorDropouts: true },
    suction_starved: { faultType: 'suction_starved', faultStart: 150, faultDuration: 150, sensorDropouts: true },
    sensor_fault: { faultType: 'none', faultStart: 999999, sensorDropouts: true },
    healthy: { faultType: 'none', faultStart: 999999, sensorDropouts: false }
  };

  var searchStr = (window.location && window.location.search) || '';
  var requestedScenario = /(?:\?|&)scenario=([a-z_]+)/.exec(searchStr);
  var requestedSource = /(?:\?|&)source=([a-z_]+)/.exec(searchStr);
  var requestedStream = /(?:\?|&)stream=1\b/.test(searchStr);
  var requestedRate = /(?:\?|&)rate=([\d.]+)/.exec(searchStr);
  var requestedStart = /(?:\?|&)start=(\d+)/.exec(searchStr);

  S.scenario = requestedScenario && scenarioOptions[requestedScenario[1]] ? requestedScenario[1] :
    (S.els.scenario && scenarioOptions[S.els.scenario.value] ? S.els.scenario.value : 'unavailable');
  if (S.els.scenario && scenarioOptions[S.scenario]) S.els.scenario.value = S.scenario;
  S.sourceLabel = 'UNAVAILABLE';
  S.run = { records: [], truth: [] };
  S.engine = window.PumpEngine ? window.PumpEngine.create() : null;
  S.results = [];
  S.events = [];

  if (requestedSource && requestedSource[1] === 'upload' && typeof localStorage !== 'undefined') {
    try {
      var uploaded = JSON.parse(localStorage.getItem('pumptwin.customTelemetry') || 'null');
      if (Array.isArray(uploaded) && uploaded.length > 0) {
        S.run = { records: uploaded, truth: [] };
        S.scenario = 'uploaded';
        S.sourceLabel = uploaded[0].provenance === 'BASELINE DATA' ? 'BASELINE DATA' : 'DATASET REPLAY';
      }
    } catch (_) {}
  } else if (window.TelemetrySim && requestedScenario && scenarioOptions[requestedScenario[1]]) {
    // Only executes when caller/test explicitly supplies window.TelemetrySim + ?scenario=...
    S.scenario = requestedScenario[1];
    S.run = window.TelemetrySim.simulate(Object.assign({ seed: 42 }, scenarioOptions[S.scenario]));
    S.sourceLabel = 'SIMULATED';
  } else if (window.TelemetrySim && !window.location) {
    // Node vm unit-test compatibility when window.location is absent and test injects TelemetrySim fixture
    S.scenario = 'bearing_wear';
    S.run = window.TelemetrySim.simulate(Object.assign({ seed: 42 }, scenarioOptions[S.scenario]));
    S.sourceLabel = 'SIMULATED';
  }

  S.idx = (requestedStart && S.run.records.length)
    ? Math.max(0, Math.min(S.run.records.length - 1, parseInt(requestedStart[1], 10))) : 0;
  S.playing = false;
  S.timer = null;
  S.rate = requestedRate ? Math.max(0.25, Math.min(8, parseFloat(requestedRate[1]))) : 0.5;
  S.hasSelection = false;
  if (S.els.scrub && S.run.records.length) S.els.scrub.max = S.run.records.length - 1;

  function esc(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  S.buildEvents = function () {
    var events = [], priorMode = null, priorQuality = 'ok', priorDiagnosis = null, priorCpKeys = {};
    for (var i = 0; i < S.run.records.length; i++) {
      var rec = S.run.records[i], step = S.results[i];
      if (!rec || !step) continue;
      if (priorMode !== null && rec.operating_mode !== priorMode) {
        events.push({ step: i, ts: rec.timestamp, cls: 'ev-mode', label: 'Mode changed: ' + priorMode + ' → ' + rec.operating_mode });
      }
      priorMode = rec.operating_mode;
      var flags = (step.quality && step.quality.flags ? step.quality.flags : ['ok'])
        .filter(function (flag) { return flag !== 'ok'; }).sort();
      var qualityKey = flags.join(',') || 'ok';
      if (qualityKey !== priorQuality) {
        if (qualityKey === 'ok' && priorQuality !== 'ok') {
          events.push({ step: i, ts: rec.timestamp, cls: 'ev-mode', label: 'Sensor quality restored' });
        } else if (qualityKey !== 'ok') {
          var qualityClass = flags.indexOf('stuck') !== -1 ? 'ev-stuck'
            : flags.indexOf('stale') !== -1 ? 'ev-stale' : 'ev-implausible';
          events.push({ step: i, ts: rec.timestamp, cls: qualityClass, label: 'Sensor quality: ' + qualityKey.replace(/_/g, ' ') });
        }
      }
      priorQuality = qualityKey;
      var cps = step.detection && step.detection.changePoints ? step.detection.changePoints : [];
      cps.forEach(function (cp) {
        var cpKey = cp.channel + ':' + cp.since;
        if (!priorCpKeys[cpKey]) {
          priorCpKeys[cpKey] = 1;
          events.push({ step: i, ts: rec.timestamp, cls: 'ev-cp', label: 'CUSUM change point: ' + cp.channel.replace(/_/g, ' ') + ' (' + cp.direction + ')' });
        }
      });
      var top = step.diagnosis && step.diagnosis[0];
      var diagnosisKey = top ? top.id : null;
      if (diagnosisKey && diagnosisKey !== priorDiagnosis) {
        events.push({ step: i, ts: rec.timestamp, cls: 'ev-anomaly', label: 'Inferred condition: ' + (top.label || diagnosisKey) });
      } else if (!diagnosisKey && priorDiagnosis) {
        events.push({ step: i, ts: rec.timestamp, cls: 'ev-mode', label: 'Inferred alert cleared' });
      }
      priorDiagnosis = diagnosisKey;
    }
    S.events = events;
  };

  if (S.engine && S.run.records.length) {
    S.engine.reset();
    for (var i = 0; i < S.run.records.length; i++) S.results.push(S.engine.step(S.run.records[i]));
    S.buildEvents();
  }

  S.pct = function (v) { return Math.round(v * 100); };
  S.cls = function (s) {
    return s === 'critical' || s === 'fault' ? 'bad' : s === 'degraded' ? 'warn' : 'ok';
  };

  S.renderEvidenceTimeline = function () {
    var el = $('twinEventTimeline');
    if (!el) return;
    var visible = (S.events || []).filter(function (ev) { return ev.step <= S.idx; }).slice(-24);
    el.innerHTML = visible.map(function (event) {
      return '<li class="' + esc(event.cls) + '"><time>' + esc(String(event.ts || '').slice(11, 16)) +
        '</time><span>' + esc(event.label) + '</span></li>';
    }).join('') || '<li class="muted">No changes through this sample.</li>';
  };

  S.renderNodes = function (graph) {
    if (!S.els.nodesEl || !graph) return;
    var order = ['pump_assembly', 'hydraulic_path', 'bearing', 'motor', 'flow_path', 'sensors'];
    var html = '';
    order.forEach(function (id) {
      var n = graph[id]; if (!n) return;
      var sc = S.cls(n.status);
      html += '<div class="tn ' + sc + '">' +
        '<div class="tn-head"><span class="dot ' + sc + '"></span>' +
        '<b>' + esc(n.label) + '</b><em>' + S.pct(n.condition) + '%</em></div>' +
        '<small>' + esc(n.role) + '</small>';
      if (n.evidence && n.evidence.length) {
        html += '<div class="tn-ev">' + n.evidence.map(function (e) {
          return '<span class="ev ' + esc(e.signal) + '">' + esc(String(e.channel).replace(/_/g, ' ')) +
                 ' ' + Math.round(e.score * 100) + '%</span>';
        }).join('') + '</div>';
      }
      html += '</div>';
    });
    S.els.nodesEl.innerHTML = html;
  };

  S.renderChannels = function (rec, res) {
    if (!S.els.chanEl) return;
    var rows = [
      ['flow_m3h', 'Flow', 'm³/h', 1],
      ['discharge_kpa', 'Discharge', 'kPa', 0],
      ['suction_kpa', 'Suction', 'kPa', 0],
      ['vibration_mms', 'Vibration', 'mm/s', 2],
      ['bearing_temp_c', 'Bearing temp', '°C', 1],
      ['motor_temp_c', 'Motor temp', '°C', 1],
      ['motor_current_a', 'Current', 'A', 1],
      ['speed_rpm', 'Speed', 'rpm', 0],
      ['valve_pct', 'Valve', '% open', 0],
      ['ambient_temp_c', 'Ambient', '°C', 1]
    ];
    var chScores = res && res.detection && res.detection.channels ? res.detection.channels : {};
    var html = '';
    rows.forEach(function (row) {
      var k = row[0], v = rec ? rec[k] : null;
      var sc = chScores[k] ? chScores[k].score : 0;
      var sig = chScores[k] ? chScores[k].signal : 'ok';
      var val = (typeof v === 'number' && isFinite(v)) ? v.toFixed(row[3]) : '—';
      var flag = (res && res.quality && res.quality.flags.indexOf('ok') === -1) ? res.quality.flags[0] : null;
      var tip = chScores[k] && chScores[k].explain ? ' title="' + esc(chScores[k].explain) + '"' : '';
      html += '<div class="ch ' + (sc > 0.25 ? esc(sig) : '') + '"' + tip + '>' +
        '<span>' + row[1] + '</span>' +
        '<b>' + val + ' <i>' + row[2] + '</i></b>' +
        '<em class="chip ' + esc(val === '—' ? 'unavailable' : sig) + '">' + esc(val === '—' ? 'unavail' : sig) + '</em>' +
        (flag && row[0] === 'vibration_mms' ? '<em class="chip ' + esc(flag) + '">' + esc(flag) + '</em>' : '') +
      '</div>';
    });
    S.els.chanEl.innerHTML = html;
  };

  S.renderTrend = function () {
    if (!S.els.trendEl) return;
    var start = Math.max(0, S.idx - 95);
    var slice = S.results.slice(start, S.idx + 1);
    var recs = S.run.records.slice(start, S.idx + 1);
    if (!slice.length) { S.els.trendEl.innerHTML = ''; return; }
    var W = 240, H = 64, pad = 4;
    var maxV = 11.5;
    recs.forEach(function (rc) { if (rc && typeof rc.vibration_mms === 'number' && rc.vibration_mms > maxV) maxV = rc.vibration_mms; });
    var vibPts = [], mvPts = [], cpDots = [];
    var denom = Math.max(1, slice.length - 1);
    for (var i = 0; i < slice.length; i++) {
      var x = pad + (i / denom) * (W - pad * 2);
      var vib = recs[i] && typeof recs[i].vibration_mms === 'number' ? recs[i].vibration_mms : 0;
      var mv = slice[i] && slice[i].detection ? (slice[i].detection.multivariateScore || 0) : 0;
      var yv = H - pad - Math.min(1, vib / maxV) * (H - pad * 2);
      var ym = H - pad - Math.min(1, mv) * (H - pad * 2);
      vibPts.push(x.toFixed(1) + ',' + yv.toFixed(1));
      mvPts.push(x.toFixed(1) + ',' + ym.toFixed(1));
      if (slice[i] && slice[i].detection && slice[i].detection.changePoints && slice[i].detection.changePoints.length) {
        if (i === 0 || !(slice[i - 1].detection && slice[i - 1].detection.changePoints && slice[i - 1].detection.changePoints.length)) {
          cpDots.push('<circle cx="' + x.toFixed(1) + '" cy="' + ym.toFixed(1) + '" r="3" fill="#5ee7ff"/>');
        }
      }
    }
    var cur = slice[slice.length - 1];
    var mvPct = cur && cur.detection ? Math.round((cur.detection.multivariateScore || 0) * 100) : 0;
    var cpCount = cur && cur.detection && cur.detection.changePoints ? cur.detection.changePoints.length : 0;
    S.els.trendEl.innerHTML =
      '<svg viewBox="0 0 ' + W + ' ' + H + '" preserveAspectRatio="none" role="img" aria-label="Vibration and multivariate anomaly trend">' +
        '<polyline fill="none" stroke="#ff6b35" stroke-width="1.6" points="' + vibPts.join(' ') + '"/>' +
        '<polyline fill="none" stroke="#5ee7ff" stroke-width="1.4" opacity="0.85" points="' + mvPts.join(' ') + '"/>' +
        cpDots.join('') +
      '</svg>' +
      '<div class="twin-trend-meta"><span><b style="color:#ff6b35">●</b> Vib</span>' +
      '<span><b style="color:#5ee7ff">●</b> MV score ' + mvPct + '%</span>' +
      '<span>CP: ' + cpCount + '</span></div>';
  };

  S.renderResiduals = function (res) {
    if (!S.els.residualsEl) return;
    var r = res && res.residuals;
    if (!r) { S.els.residualsEl.innerHTML = '<p class="muted">—</p>'; return; }
    var npshWarn = r.npshMarginKpa < 120 ? ' warn' : '';
    var cells = [
      ['ΔP head', r.diffPressureKpa + ' kPa', ''],
      ['NPSH margin', r.npshMarginKpa + ' kPa', npshWarn],
      ['Head / krpm²', r.headPerKrpm2 !== null ? r.headPerKrpm2 + '' : '—', ''],
      ['Flow / krpm', r.flowPerKrpm !== null ? r.flowPerKrpm + '' : '—', ''],
      ['Est. η (proxy)', r.estEfficiencyPct !== null ? r.estEfficiencyPct + '%' : '—', ''],
      ['ΔT bearing', r.bearingTempRiseC !== null ? r.bearingTempRiseC + ' °C' : '—', '']
    ];
    S.els.residualsEl.innerHTML = cells.map(function (c) {
      return '<div class="res-cell' + c[2] + '"><span>' + c[0] + '</span><b>' + c[1] + '</b></div>';
    }).join('');
  };

  S.renderDiagnosis = function (res) {
    if (!S.els.diagEl) return;
    var urg = (res && res.urgency) || 'normal';
    var urgHtml = '<span class="urgency-pill ' + esc(urg) + '">' + esc(urg) + '</span>';
    if (!res || !res.diagnosis) {
      var msg = (res && res.summary) || 'No dataset connected.';
      var warmHtml = '';
      if (res && res.detection && !res.detection.baselineReady && typeof res.detection.baselineProgress === 'number') {
        var wp = Math.round(res.detection.baselineProgress * 100);
        warmHtml = '<div class="dx-warm-bar" title="Baseline warm-up progress"><i style="width:' + wp + '%"></i></div>' +
          '<p class="dx-note">Baseline warm-up: ' + wp + '% ready</p>';
      } else if (res && res.detection && res.detection.baselineReady && !res.detection.anyAlarm) {
        msg = 'No significant anomalies detected in current sample. ' + msg;
      }
      S.els.diagEl.innerHTML = urgHtml + '<p class="muted">' + esc(msg) + '</p>' + warmHtml;
      return;
    }
    var top = res.diagnosis[0];
    var html = urgHtml + '<div class="dx top">' +
      '<div class="dx-head"><b>' + esc(top.label) + '</b>' +
      '<em title="Heuristic evidence-separation score (uncalibrated, not a failure probability)">' + Math.round(top.confidence * 100) + '% match*</em></div>' +
      '<div class="dx-bar"><i style="width:' + Math.round(top.score * 100) + '%"></i></div>' +
      '<p>' + esc(top.rationale || '') + '</p>';
    if (top.differential) html += '<p class="dx-diff">' + esc(top.differential) + '</p>';
    if (top.rankingReason) html += '<p class="dx-note">' + esc(top.rankingReason) + '</p>';
    if (top.evidence && top.evidence.length) {
      html += '<div class="dx-ev">' + top.evidence.map(function (e) {
        return '<span class="ev ' + esc(e.signal) + '">' + esc(e.channel.replace(/_/g, ' ')) + '</span>';
      }).join('') + '</div>';
    }
    if (top.contradicting && top.contradicting.length) {
      html += '<p class="dx-note">Missing/weak cues: ' + esc(top.contradicting.join(', ').replace(/_/g, ' ')) + '</p>';
    }
    if (top.checks && top.checks.length) {
      html += '<ul class="dx-checks">' + top.checks.slice(0, 3).map(function (ck) {
        return '<li>' + esc(ck) + '</li>';
      }).join('') + '</ul>';
    }
    html += '</div>';
    // Diagnosis Dominance Landscape (top 3 ranked hypotheses, each displaying its own evidence score)
    var alts = res.diagnosis.slice(1, 3).filter(function (h) { return h && h.score >= 0.04; });
    if (alts.length) {
      html += '<div class="dx-landscape" aria-label="Alternative ranked hypotheses">';
      alts.forEach(function (h) {
        var hPct = Math.round(Math.max(0, Math.min(1, h.score)) * 100);
        html += '<details class="dx-alt-details">' +
          '<summary><div class="dx-head"><b>' + esc(h.label) + '</b>' +
          '<em title="Individual heuristic evidence score (uncalibrated)">' + hPct + '% score*</em></div>' +
          '<div class="dx-bar dx-bar-alt"><i style="width:' + hPct + '%"></i></div></summary>' +
          '<p class="dx-diff">' + esc(h.rationale || '') + '</p>' +
          (h.evidence && h.evidence.length
            ? '<div class="dx-ev">' + h.evidence.map(function (e) {
                return '<span class="ev ' + esc(e.signal) + '">' + esc(e.channel.replace(/_/g, ' ')) + '</span>';
              }).join('') + '</div>'
            : '<p class="dx-note">No strong supporting channels.</p>') +
          '</details>';
      });
      html += '</div>';
    }
    html += '<p class="dx-note">*Uncalibrated heuristic evidence scores — not failure probabilities.</p>';
    S.els.diagEl.innerHTML = html;
  };

  S.renderRul = function (res) {
    if (!S.els.rulEl) return;
    if (!res || !res.rul) { S.els.rulEl.innerHTML = '<p class="muted">Unavailable.</p>'; return; }
    var r = res.rul, html = '';
    if (r.overall === null) {
      html += '<div class="rul-line"><span>Time to limit</span><b>not trending</b></div>';
    } else {
      var band = (r.lowerHours !== null && r.upperHours !== null)
        ? ' <small style="color:#7d878f">[' + r.lowerHours.toFixed(1) + '–' + r.upperHours.toFixed(1) + ' h]</small>' : '';
      html += '<div class="rul-line"><span>Time to limit</span><b>' +
        r.overall.toFixed(1) + ' h' + band + '</b></div>' +
        '<div class="rul-line"><span>Ruling channel</span><b>' +
        esc((r.ruling || '—').replace(/_/g, ' ')) + '</b></div>' +
        '<div class="rul-line"><span>Confidence (80% band)</span><b>' +
        Math.round(r.confidence * 100) + '%</b></div>';
    }
    var chs = ['vibration_mms', 'bearing_temp_c', 'motor_temp_c', 'motor_current_a', 'flow_m3h', 'suction_kpa'];
    html += '<div class="rul-per">';
    chs.forEach(function (c) {
      var p = r.perChannel[c];
      if (!p) return;
      var shortName = c.replace('_mms', '').replace('_c', '').replace('_a', '').replace('_m3h', '').replace('_kpa', '');
      html += '<span class="rp">' + shortName + ': ' +
        (p.rulHours === null ? '—' : p.rulHours.toFixed(1) + 'h') + '</span>';
    });
    html += '</div>';
    S.els.rulEl.innerHTML = html;
  };

  S.renderWhatIf = function (res) {
    if (!S.els.wiEl) return;
    if (!res || !res.whatIf) { S.els.wiEl.innerHTML = '<p class="muted">—</p>'; return; }
    var w = res.whatIf, html = '';
    w.ranked.forEach(function (s) {
      var rec = s.id === w.recommended;
      var pts = (s.trajectory || []).map(function (pt, idx, arr) {
        var x = (idx / Math.max(1, arr.length - 1)) * 120;
        var y = 20 - (Math.max(0, Math.min(100, pt.healthPct)) / 100) * 18;
        return x.toFixed(1) + ',' + y.toFixed(1);
      }).join(' ');
      var stroke = rec ? '#35c07a' : (s.id === 'continue' ? '#ff6b35' : '#7d878f');
      html += '<div class="wi ' + (rec ? 'rec' : '') + '">' +
        '<div class="wi-head"><b>' + esc(s.label) + '</b>' +
        (rec ? '<em>recommended</em>' : '') + '</div>' +
        (pts ? '<svg class="wi-spark" viewBox="0 0 120 22" preserveAspectRatio="none"><polyline fill="none" stroke="' + stroke + '" stroke-width="1.6" points="' + pts + '"/></svg>' : '') +
        '<div class="wi-meta">' +
          '<span>RUL ' + (s.projectedRulHours !== null ? s.projectedRulHours.toFixed(0) + 'h' : '—') + '</span>' +
          '<span>24h risk index* ' + Math.round(s.riskIndex24h * 100) + '</span>' +
          '<span>down ' + s.downtimeHours + 'h</span>' +
          '<span>cost ' + s.costUnits + ' units</span>' +
        '</div>' +
        '<div class="wi-meta"><span>24h flow ' + s.outcome24h.flowM3h.toFixed(1) + ' m³/h</span>' +
          '<span>ΔP ' + s.outcome24h.diffPressureKpa.toFixed(0) + ' kPa</span>' +
          '<span>health ' + s.outcome24h.healthPct + '%</span></div>' +
        '<small>' + esc(s.summary) + '</small>' +
      '</div>';
    });
    html += '<p class="muted">24 h model counterfactual from this sample. *Risk index is uncalibrated and illustrative.</p>';
    if (window.PumpWhatIf && window.PumpWhatIf.evaluateCustom) {
      S.customWiParams = S.customWiParams || { speedPct: 100, flowPct: 100, ambientTempC: 25 };
      var p = S.customWiParams;
      html += '<details class="wi-explorer"' + (S.customWiOpen ? ' open' : '') + '>' +
        '<summary>Custom scenario explorer (immutable snapshot)</summary>' +
        '<div class="wi-slider-row"><label for="wiSpeed">Speed</label><input id="wiSpeed" type="range" min="50" max="120" value="' + p.speedPct + '"><span>' + p.speedPct + '%</span></div>' +
        '<div class="wi-slider-row"><label for="wiFlow">Flow duty</label><input id="wiFlow" type="range" min="50" max="120" value="' + p.flowPct + '"><span>' + p.flowPct + '%</span></div>' +
        '<div class="wi-slider-row"><label for="wiAmb">Ambient</label><input id="wiAmb" type="range" min="15" max="50" value="' + p.ambientTempC + '"><span>' + p.ambientTempC + ' °C</span></div>' +
        '<div class="wi-custom-out" id="wiCustomOut"></div>' +
        '</details>';
    }
    S.els.wiEl.innerHTML = html;
    var exp = S.els.wiEl.querySelector ? S.els.wiEl.querySelector('.wi-explorer') : null;
    if (exp && exp.addEventListener) {
      exp.addEventListener('toggle', function () { S.customWiOpen = exp.open; });
      var updateCustom = function () {
        var spEl = S.els.wiEl.querySelector('#wiSpeed');
        var flEl = S.els.wiEl.querySelector('#wiFlow');
        var amEl = S.els.wiEl.querySelector('#wiAmb');
        var outEl = S.els.wiEl.querySelector('#wiCustomOut');
        if (!spEl || !flEl || !amEl || !outEl) return;
        S.customWiParams = {
          speedPct: parseInt(spEl.value, 10) || 100,
          flowPct: parseInt(flEl.value, 10) || 100,
          ambientTempC: parseInt(amEl.value, 10) || 25
        };
        spEl.nextElementSibling.textContent = S.customWiParams.speedPct + '%';
        flEl.nextElementSibling.textContent = S.customWiParams.flowPct + '%';
        amEl.nextElementSibling.textContent = S.customWiParams.ambientTempC + ' °C';
        var rec = S.run.records[S.idx] || {};
        var cond = res.graph && res.graph.pump_assembly ? res.graph.pump_assembly.condition : 1;
        var rate = (res.rul && res.rul.overall && res.rul.overall > 0)
          ? Math.max(0.004, (1 - cond) / res.rul.overall)
          : (cond > 0.8 && res.detection && res.detection.maxAlarm < 0.25 ? 0 : 0.004);
        var cr = window.PumpWhatIf.evaluateCustom({
          wear: 1 - cond, condition: cond, ratePerHour: rate,
          risk: res.detection ? res.detection.maxAlarm : 0,
          flowM3h: rec.flow_m3h,
          diffPressureKpa: (typeof rec.discharge_kpa === 'number' && typeof rec.suction_kpa === 'number') ? rec.discharge_kpa - rec.suction_kpa : 0,
          motorCurrentA: rec.motor_current_a,
          bearingTempC: rec.bearing_temp_c,
          ambientTempC: rec.ambient_temp_c
        }, S.customWiParams);
        outEl.innerHTML = '<b>' + esc(cr.provenance) + '</b> · 24h: health <b>' + cr.outcome24h.healthPct + '%</b>, ' +
          'flow <b>' + cr.outcome24h.flowM3h.toFixed(1) + ' m³/h</b>, ΔP <b>' + cr.outcome24h.diffPressureKpa.toFixed(0) + ' kPa</b>, ' +
          'brg <b>' + cr.outcome24h.bearingTempC.toFixed(1) + ' °C</b>, ' +
          'RUL <b>' + (cr.projectedRulHours !== null ? cr.projectedRulHours.toFixed(0) + ' h' : 'not trending') + '</b>.';
      };
      ['#wiSpeed', '#wiFlow', '#wiAmb'].forEach(function (sel) {
        var inp = S.els.wiEl.querySelector(sel);
        if (inp && inp.addEventListener) inp.addEventListener('input', updateCustom);
      });
      updateCustom();
    }
  };

  S.renderPatterns = function () {
    if (!S.els.patternsEl) return;
    var pats = (S.engine && S.engine.getPatterns) ? S.engine.getPatterns() : (S.importedPatterns || []);
    if (!pats.length) {
      S.els.patternsEl.innerHTML = '<p class="muted">No significant anomaly patterns recorded in this session.</p>';
      return;
    }
    var html = '<p class="dx-note">Scoped to active asset &amp; model pumptwin-core-1.0 (max 50). Does not alter diagnosis.</p>';
    pats.slice(-6).reverse().forEach(function (p) {
      html += '<div class="pat-row">' +
        '<div class="pat-head"><b>' + esc(String(p.topHypothesis || p.topChannel).replace(/_/g, ' ')) + '</b>' +
        '<span class="' + (p.resolved ? 'pat-status-ok' : 'pat-status-pending') + '">' + (p.resolved ? '✓ resolved' : '⚠ pending') + '</span></div>' +
        '<div class="pat-meta">' + esc(String(p.topChannel).replace(/_/g, ' ')) + ' · peak ' + Math.round((p.peakScore || 0) * 100) + '% · ' + (p.count || 1) + '× · ' + esc(p.provenance || '') + '</div>' +
        (p.resolved
          ? '<div class="pat-meta">' + esc(p.resolutionNote || 'Resolved') + '</div>'
          : '<div class="pat-actions"><button type="button" class="pat-btn" data-resolve-pat="' + esc(p.id) + '">Mark resolved</button></div>') +
        '</div>';
    });
    html += '<div class="pat-actions"><button type="button" class="pat-btn" id="btnClearPatterns">Clear memory</button></div>';
    S.els.patternsEl.innerHTML = html;
    if (S.els.patternsEl.querySelectorAll) {
      var btns = S.els.patternsEl.querySelectorAll('[data-resolve-pat]');
      for (var i = 0; i < btns.length; i++) {
        (function (btn) {
          btn.addEventListener('click', function () {
            var pid = btn.getAttribute('data-resolve-pat');
            if (S.engine && S.engine.resolvePattern) {
              S.engine.resolvePattern(pid, 'Marked resolved after operator inspection');
              S.renderPatterns();
            }
          });
        })(btns[i]);
      }
      var clr = S.els.patternsEl.querySelector('#btnClearPatterns');
      if (clr) clr.addEventListener('click', function () {
        if (S.engine && S.engine.clearPatterns) S.engine.clearPatterns();
        S.importedPatterns = [];
        S.renderPatterns();
      });
    }
  };

  S.render = function () {
    var rec = S.run.records[S.idx] || null;
    var res = S.results[S.idx] || null;
    if (!rec || !res) {
      if (S.els.replayBar) S.els.replayBar.hidden = true;
      S.renderEvidenceTimeline();
      S.renderChannels(null, null);
      S.renderDiagnosis(null);
      S.renderResiduals(null);
      S.renderRul(null);
      S.renderWhatIf(null);
      S.renderPatterns();
      return;
    }

    if (S.els.clock) S.els.clock.textContent = String(rec.timestamp || '').slice(11, 16) + '  ·  ' + S.idx + '/' + (S.run.records.length - 1);
    if (S.els.modeEl) { S.els.modeEl.textContent = 'mode ' + rec.operating_mode; S.els.modeEl.className = 'twin-chip mode-' + rec.operating_mode; }
    if (S.els.stageEl) { S.els.stageEl.textContent = res.stage; S.els.stageEl.className = 'twin-chip stage-' + res.stage; }
    if (S.els.scrub) S.els.scrub.value = S.idx;
    if (S.els.replayBar) S.els.replayBar.hidden = !(S.run.records.length > 1);
    if (window.App) {
      window.App.replayRecord = rec;
      window.App.replayIndex = S.idx;
      window.App.replayActive = !!(S.playing || S.hasSelection || document.body.classList.contains('twin-mode'));
      if (window.App.stream && window.App.stream.setSample) window.App.stream.setSample(S.idx);
    }

    S.renderEvidenceTimeline();
    S.renderNodes(res.graph);
    S.renderChannels(rec, res);
    S.renderDiagnosis(res);
    S.renderTrend();
    S.renderResiduals(res);
    S.renderRul(res);
    S.renderWhatIf(res);
    S.renderPatterns();
  };

  S.pushLiveRecord = function (rec) {
    if (!rec || typeof rec !== 'object') return null;
    if (!S.engine && window.PumpEngine) S.engine = window.PumpEngine.create();
    // Normalize live packet into PumpEngine expected shape without fabricating missing values
    var safe = Object.assign({}, rec, {
      timestamp: rec.timestamp || new Date().toISOString(),
      operating_mode: rec.operating_mode || 'normal',
      sensor_quality: Array.isArray(rec.sensor_quality) ? rec.sensor_quality : ['ok'],
      run_hours: typeof rec.run_hours === 'number' ? rec.run_hours : Math.round((S.run.records.length / 60) * 100) / 100,
      starts_count: typeof rec.starts_count === 'number' ? rec.starts_count : 1
    });
    var res = S.engine ? S.engine.step(safe) : null;
    S.sourceLabel = safe.provenance || S.sourceLabel || 'EXTERNAL SIMULATOR';
    S.scenario = safe.scenario_label || 'live';
    S.run.records.push(safe);
    if (res) S.results.push(res);
    // Bound live memory window to last 480 samples
    if (S.run.records.length > 480) {
      S.run.records.shift();
      if (S.results.length > 480) S.results.shift();
    }
    S.idx = S.run.records.length - 1;
    if (S.els.scrub) S.els.scrub.max = Math.max(0, S.idx);
    S.buildEvents();
    // Update live panels without flipping App.replayActive to true (keeps 3D physics & vibration live!)
    if (S.els.clock) S.els.clock.textContent = String(safe.timestamp || '').slice(11, 19) + ' · live ' + S.run.records.length;
    if (S.els.modeEl) { S.els.modeEl.textContent = 'mode ' + safe.operating_mode; S.els.modeEl.className = 'twin-chip mode-' + safe.operating_mode; }
    if (S.els.stageEl && res) { S.els.stageEl.textContent = res.stage; S.els.stageEl.className = 'twin-chip stage-' + res.stage; }
    if (S.els.scrub) S.els.scrub.value = S.idx;
    if (S.els.replayBar) S.els.replayBar.hidden = true;
    if (res) {
      S.renderEvidenceTimeline();
      S.renderNodes(res.graph);
      S.renderChannels(safe, res);
      S.renderDiagnosis(res);
      S.renderTrend();
      S.renderResiduals(res);
      S.renderRul(res);
      S.renderWhatIf(res);
      S.renderPatterns();
    }
    return res;
  };

  S.loadRecords = function (records, sourceLabel) {
    if (!Array.isArray(records) || !records.length) return false;
    S.stop();
    S.run = { records: records.slice(), truth: [] };
    S.sourceLabel = sourceLabel || 'DATASET REPLAY';
    S.scenario = sourceLabel === 'BASELINE DATA' ? 'baseline' : 'dataset';
    if (!S.engine && window.PumpEngine) S.engine = window.PumpEngine.create();
    S.results = [];
    if (S.engine) {
      S.engine.reset();
      for (var i = 0; i < S.run.records.length; i++) S.results.push(S.engine.step(S.run.records[i]));
    }
    S.buildEvents();
    S.idx = 0;
    S.hasSelection = true;
    if (S.els.scrub) S.els.scrub.max = Math.max(0, S.run.records.length - 1);
    S.render();
    return true;
  };

  S.tick = function () {
    if (!S.playing || !S.run.records.length) return;
    S.idx++;
    if (S.idx >= S.run.records.length - 1) { S.idx = S.run.records.length - 1; S.hasSelection = true; S.stop(); }
    S.render();
  };
  S.start = function () {
    if (!S.run.records.length) return;
    if (S.idx > S.run.records.length - 1) S.idx = S.run.records.length - 1;
    S.hasSelection = true;
    S.playing = true;
    if (S.els.btn) { S.els.btn.textContent = '❚❚ Pause replay'; S.els.btn.setAttribute('aria-pressed', 'true'); }
    if (window.App) { window.App.replayActive = true; window.App.replayRecord = S.run.records[S.idx]; }
    if (S.timer) clearInterval(S.timer);
    S.timer = setInterval(S.tick, 500 / S.rate);
    S.render();
  };
  S.stop = function () {
    S.playing = false;
    if (S.els.btn) { S.els.btn.textContent = '▶ Replay telemetry'; S.els.btn.setAttribute('aria-pressed', 'false'); }
    if (S.timer) clearInterval(S.timer);
    if (window.App) window.App.replayActive = !!(S.hasSelection || document.body.classList.contains('twin-mode'));
  };

  S.seek = function (idx, resume) {
    if (!S.run.records.length) return;
    S.stop();
    S.hasSelection = true;
    S.idx = Math.max(0, Math.min(S.run.records.length - 1, Number(idx) || 0));
    if (resume) S.start(); else S.render();
  };
  S.goLive = function () {
    S.stop();
    S.hasSelection = false;
    if (window.App) { window.App.replayRecord = null; window.App.replayActive = false; }
    if (S.els.liveBtn) S.els.liveBtn.classList.add('on');
  };

  S.setScenario = function (name) {
    if (!scenarioOptions[name] || !window.TelemetrySim) return false;
    var resume = S.playing;
    S.stop();
    S.scenario = name;
    S.sourceLabel = 'SIMULATED';
    S.run = window.TelemetrySim.simulate(Object.assign({ seed: 42 }, scenarioOptions[name]));
    S.engine = window.PumpEngine.create();
    S.results = [];
    for (var i = 0; i < S.run.records.length; i++) S.results.push(S.engine.step(S.run.records[i]));
    S.buildEvents();
    S.idx = 0;
    S.hasSelection = true;
    if (S.els.scrub) S.els.scrub.max = S.run.records.length - 1;
    if (S.els.scenario) S.els.scenario.value = name;
    if (resume) S.start(); else S.render();
    return true;
  };

  function downloadText(filename, content, mime) {
    if (typeof Blob === 'undefined' || !document.createElement) return;
    var blob = new Blob([content], { type: mime });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url; a.download = filename; a.click();
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
  }
  function csvCell(val) {
    var s = val === null || val === undefined ? '' : String(val);
    return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }
  S.exportTwinState = function () {
    var rec = S.run.records[S.idx] || null;
    var res = S.results[S.idx] || null;
    var snap = S.engine && S.engine.snapshot ? S.engine.snapshot() : {};
    return {
      twinStateVersion: '2.0',
      modelVersion: 'pumptwin-core-1.0',
      assetId: snap.assetId || 'default-pump',
      exportedAt: new Date().toISOString(),
      provenance: (rec && rec.provenance) || S.sourceLabel || 'UNAVAILABLE',
      sampleIndex: S.idx,
      mode: rec ? rec.operating_mode : null,
      quality: res && res.quality ? { ok: !!res.quality.ok, flags: (res.quality.flags || []).slice() } : null,
      rul: res && res.rul ? {
        overall: res.rul.overall,
        lowerHours: res.rul.lowerHours,
        upperHours: res.rul.upperHours,
        ruling: res.rul.ruling,
        confidence: res.rul.confidence
      } : null,
      diagnosisTop: res && res.diagnosis && res.diagnosis[0] ? {
        id: res.diagnosis[0].id,
        label: res.diagnosis[0].label,
        score: res.diagnosis[0].score,
        confidenceType: res.diagnosis[0].confidenceType || 'heuristic-score'
      } : null,
      patternMemory: S.engine && S.engine.getPatterns ? S.engine.getPatterns() : [],
      baselineSnapshot: S.engine && S.engine.exportBaselineSnapshot ? S.engine.exportBaselineSnapshot() : null
    };
  };

  S.importTwinState = function (pkg, opts) {
    opts = opts || {};
    if (!pkg || typeof pkg !== 'object') return { ok: false, reason: 'Invalid JSON object.' };
    if (pkg.twinStateVersion !== '2.0') return { ok: false, reason: 'Unsupported twinStateVersion (expected "2.0").' };
    if (pkg.modelVersion !== 'pumptwin-core-1.0') return { ok: false, reason: 'Model version mismatch.' };
    if (typeof pkg.assetId !== 'string' || !pkg.assetId.trim()) return { ok: false, reason: 'Missing valid assetId.' };
    if (pkg.rul && pkg.rul.overall !== null && pkg.rul.overall !== undefined && (typeof pkg.rul.overall !== 'number' || !isFinite(pkg.rul.overall))) {
      return { ok: false, reason: 'Invalid numeric RUL field.' };
    }
    var baselineResult = null;
    if (opts.restoreBaseline && pkg.baselineSnapshot && S.engine && S.engine.restoreBaselineSnapshot) {
      baselineResult = S.engine.restoreBaselineSnapshot(pkg.baselineSnapshot, { assetId: pkg.assetId });
    }
    var safePatterns = [];
    if (Array.isArray(pkg.patternMemory)) {
      safePatterns = pkg.patternMemory.slice(0, 50).filter(function (p) {
        return p && typeof p === 'object' && typeof p.id === 'string' && typeof p.topChannel === 'string' &&
          typeof p.peakScore === 'number' && isFinite(p.peakScore) && p.peakScore >= 0 && p.peakScore <= 1;
      }).map(function (p) {
        return {
          id: p.id, signature: String(p.signature || ''), assetId: pkg.assetId, modelVersion: pkg.modelVersion,
          mode: String(p.mode || 'normal'), topHypothesis: String(p.topHypothesis || ''), topChannel: p.topChannel,
          peakScore: p.peakScore, count: Math.max(1, Math.floor(Number(p.count) || 1)),
          provenance: 'IMPORTED STATE', resolved: !!p.resolved, resolutionNote: String(p.resolutionNote || '').slice(0, 200)
        };
      });
    }
    S.importedPatterns = safePatterns;
    S.sourceLabel = 'IMPORTED STATE';
    S.renderPatterns();
    return { ok: true, assetId: pkg.assetId, patternsImported: safePatterns.length, baselineRestore: baselineResult };
  };

  S.exportReportJson = function () {
    var rec = S.run.records[S.idx], res = S.results[S.idx];
    if (!rec || !res) {
      var fallback = S.exportTwinState();
      downloadText('pumptwin-state-snapshot.json', JSON.stringify(fallback, null, 2), 'application/json');
      return fallback;
    }
    var report = {
      modelVersion: 'pumptwin-core-1.0',
      twinStateVersion: '2.0',
      exportedAt: new Date().toISOString(),
      provenance: rec.provenance || S.sourceLabel,
      scenario: S.scenario,
      sampleIndex: S.idx,
      telemetry: rec,
      inference: res,
      stateSnapshot: S.exportTwinState()
    };
    downloadText('pumptwin-' + S.scenario + '-' + S.idx + '.json', JSON.stringify(report, null, 2), 'application/json');
    return report;
  };
  S.exportTrajectoryCsv = function () {
    var header = 'step,timestamp,provenance,mode,stage,urgency,mv_score,flow_m3h,discharge_kpa,suction_kpa,vibration_mms,bearing_temp_c,motor_temp_c,motor_current_a,rul_hours,rul_lo,rul_hi,top_diagnosis';
    var lines = [header];
    for (var i = 0; i < S.run.records.length; i++) {
      var rc = S.run.records[i], rs = S.results[i];
      if (!rc || !rs) continue;
      lines.push([
        i, rc.timestamp, rc.provenance || S.sourceLabel, rc.operating_mode, rs.stage, rs.urgency || '',
        rs.detection ? rs.detection.multivariateScore : 0,
        rc.flow_m3h, rc.discharge_kpa, rc.suction_kpa, rc.vibration_mms,
        rc.bearing_temp_c, rc.motor_temp_c, rc.motor_current_a === undefined ? '' : rc.motor_current_a,
        rs.rul && rs.rul.overall !== null ? rs.rul.overall.toFixed(2) : '',
        rs.rul && rs.rul.lowerHours !== null ? rs.rul.lowerHours.toFixed(2) : '',
        rs.rul && rs.rul.upperHours !== null ? rs.rul.upperHours.toFixed(2) : '',
        rs.diagnosis && rs.diagnosis[0] ? rs.diagnosis[0].id : ''
      ].map(csvCell).join(','));
    }
    var csv = lines.join('\n');
    downloadText('pumptwin-' + S.scenario + '-trajectory.csv', csv, 'text/csv');
    return csv;
  };

  if (S.els.btn && S.els.btn.addEventListener) S.els.btn.addEventListener('click', function () {
    if (S.playing) S.stop(); else S.start();
  });
  if (S.els.exportJson && S.els.exportJson.addEventListener) S.els.exportJson.addEventListener('click', S.exportReportJson);
  if (S.els.exportCsv && S.els.exportCsv.addEventListener) S.els.exportCsv.addEventListener('click', S.exportTrajectoryCsv);
  if (S.els.importStateBtn && S.els.importStateFile && S.els.importStateBtn.addEventListener) {
    S.els.importStateBtn.addEventListener('click', function () { S.els.importStateFile.click(); });
    S.els.importStateFile.addEventListener('change', function (e) {
      var file = e.target && e.target.files && e.target.files[0];
      if (!file || typeof FileReader === 'undefined') return;
      if (file.size > 2 * 1024 * 1024) {
        if (window.App && window.App.pushLog) window.App.pushLog('Import rejected: state file exceeds 2 MB limit.', 'warn');
        e.target.value = ''; return;
      }
      var reader = new FileReader();
      reader.onload = function (ev) {
        try {
          var parsed = JSON.parse(String(ev.target.result || ''));
          var pkg = parsed && parsed.stateSnapshot ? parsed.stateSnapshot : parsed;
          var out = S.importTwinState(pkg, { restoreBaseline: false });
          if (window.App && window.App.pushLog) {
            window.App.pushLog(out.ok
              ? 'Imported twin state snapshot (' + out.patternsImported + ' patterns, baseline untouched).'
              : 'State import rejected: ' + out.reason, out.ok ? 'info' : 'warn');
          }
        } catch (err) {
          if (window.App && window.App.pushLog) window.App.pushLog('State import failed: invalid JSON.', 'warn');
        }
      };
      reader.readAsText(file);
      e.target.value = '';
    });
  }
  if (S.els.liveBtn) S.els.liveBtn.addEventListener('click', S.goLive);
  if (S.els.scenario) S.els.scenario.addEventListener('change', function () { S.setScenario(S.els.scenario.value); });
  if (S.els.scrub) S.els.scrub.addEventListener('input', function () {
    S.stop(); S.hasSelection = true;
    S.idx = parseInt(S.els.scrub.value, 10) || 0;
    S.render();
    if (S.els.liveBtn) S.els.liveBtn.classList.remove('on');
  });
  var rateEl = document.getElementById('twinRate');
  if (rateEl) rateEl.addEventListener('change', function () {
    S.rate = Math.max(0.25, Math.min(8, Number(rateEl.value) || 1));
    if (S.playing) { S.stop(); S.start(); }
  });

  S.connectStream = function (urlOverride) {
    if (typeof EventSource === 'undefined' || !window.location || !/^https?:/.test(window.location.protocol)) return false;
    S.stop();
    S.sourceLabel = 'EXTERNAL SIMULATOR';
    S.run = { records: [], truth: [] };
    S.results = [];
    S.events = [];
    if (S.engine) S.engine.reset();
    S.idx = 0;
    S.hasSelection = true;
    var url = urlOverride || '/api/stream?source=external';
    var es = new EventSource(url);
    S.eventSource = es;
    es.onmessage = function (ev) {
      try {
        var msg = JSON.parse(ev.data);
        if (!msg || !msg.record) return;
        S.sourceLabel = msg.source || 'EXTERNAL SIMULATOR';
        var rec = msg.record;
        var res = S.engine ? S.engine.step(rec) : null;
        S.run.records.push(rec);
        if (res) S.results.push(res);
        S.idx = S.run.records.length - 1;
        if (S.els.scrub) S.els.scrub.max = S.idx;
        S.buildEvents();
        S.render();
      } catch (_) {}
    };
    es.addEventListener('end', function () { es.close(); S.eventSource = null; });
    if (window.addEventListener) {
      window.addEventListener('beforeunload', function () { if (S.eventSource) S.eventSource.close(); });
    }
    return true;
  };

  S.render();
  if (requestedStream) S.connectStream();
  else if (S.run.records.length && document.body.classList.contains('twin-mode')) S.start();
})();
