(function () {
  'use strict';
  var select = document.getElementById('inferenceMode');
  var analyze = document.getElementById('btnAnalyzeAI');
  var dialog = document.getElementById('aiDialog');
  var status = document.getElementById('aiStatus');
  var resultBox = document.getElementById('aiResult');
  var healthDot = document.getElementById('aiHealthDot');
  var auditCount = document.getElementById('aiAuditCount');
  var auditList = document.getElementById('aiAuditList');
  var btnExportAudit = document.getElementById('btnExportAudit');
  var btnClearAudit = document.getElementById('btnClearAudit');
  if (!select || !analyze || !dialog) return;

  var AUDIT_KEY = 'pumptwin.advisoryLog';
  function loadAudit() {
    try {
      var arr = JSON.parse(localStorage.getItem(AUDIT_KEY) || '[]');
      return Array.isArray(arr) ? arr : [];
    } catch (_) { return []; }
  }
  function saveAudit(list) {
    try { localStorage.setItem(AUDIT_KEY, JSON.stringify(list.slice(0, 50))); } catch (_) {}
  }
  function renderAudit() {
    var list = loadAudit();
    if (auditCount) auditCount.textContent = String(list.length);
    if (!auditList) return;
    auditList.innerHTML = list.map(function (entry) {
      return '<li><b>' + plain(entry.assessment) + '</b> <small>' +
        plain(entry.at.slice(11, 19)) + ' · ' + plain(entry.mode) + ' · ' + plain(entry.source) +
        (entry.sample !== null ? ' · #' + entry.sample : '') + '</small>' +
        (entry.agreement ? '<span>' + plain(entry.agreement) + '</span>' : '') + '</li>';
    }).join('') || '<li><small>No advisories recorded in this browser yet.</small></li>';
  }
  function recordAudit(payload, data) {
    var list = loadAudit();
    var twin = window.__twin || {};
    list.unshift({
      at: new Date().toISOString(),
      mode: payload.mode,
      sample: typeof twin.idx === 'number' && twin.run && twin.run.records ? twin.idx : null,
      source: data.source || (data.fallback ? 'local-fallback' : 'remote-ai'),
      model: data.model || '',
      localTop: payload.local_result && payload.local_result.diagnosis && payload.local_result.diagnosis[0]
        ? payload.local_result.diagnosis[0].label : 'none',
      assessment: data.assessment || '',
      agreement: data.agreement || ''
    });
    saveAudit(list);
    renderAudit();
  }
  if (btnExportAudit) btnExportAudit.addEventListener('click', function () {
    var blob = new Blob([JSON.stringify(loadAudit(), null, 2)], { type: 'application/json' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url; a.download = 'pumptwin-advisory-audit.json'; a.click();
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
  });
  if (btnClearAudit) btnClearAudit.addEventListener('click', function () {
    saveAudit([]); renderAudit();
  });
  renderAudit();

  var allowed = ['local', 'ai', 'hybrid'];
  var params = new URLSearchParams(window.location.search);
  var queryMode = params.get('inference');
  var savedMode = null;
  try { savedMode = localStorage.getItem('pumptwin.inferenceMode'); } catch (_) {}
  var mode = allowed.indexOf(queryMode) >= 0 ? queryMode : (allowed.indexOf(savedMode) >= 0 ? savedMode : 'local');
  var serverHealth = null;

  function applyMode(next, save) {
    mode = allowed.indexOf(next) >= 0 ? next : 'local';
    select.value = mode;
    analyze.hidden = mode === 'local';
    document.body.dataset.inferenceMode = mode;
    if (save) try { localStorage.setItem('pumptwin.inferenceMode', mode); } catch (_) {}
    if (mode === 'local') {
      status.textContent = 'Local mode uses PumpTwin’s deterministic browser inference engine (CUSUM + robust z-score + physics residuals). No remote request is made.';
    } else if (mode === 'hybrid') {
      status.textContent = 'Hybrid sends the telemetry sample plus PumpTwin’s local diagnosis, RUL band, and physics residuals for a comparison advisory.';
    } else {
      status.textContent = 'AI mode keeps local signal checks and adds an on-demand remote AI advisory.';
    }
    paintHealth();
  }

  function paintHealth() {
    if (!healthDot) return;
    if (mode === 'local') {
      healthDot.className = 'ai-dot local';
      healthDot.title = 'Local deterministic engine active (offline)';
    } else if (serverHealth && serverHealth.available) {
      healthDot.className = 'ai-dot online';
      healthDot.title = 'AI ready · ' + serverHealth.provider + ' (' + serverHealth.model + ')';
    } else if (serverHealth && serverHealth.fallbackToLocal) {
      healthDot.className = 'ai-dot fallback';
      healthDot.title = 'Remote AI key unavailable — local fallback active';
    } else {
      healthDot.className = 'ai-dot offline';
      healthDot.title = 'AI proxy unreachable (start npm start) — Local mode always works';
    }
  }

  // Probe local AI server health without spamming console on file://
  if (window.location && /^https?:/.test(window.location.protocol)) {
    fetch('/api/health').then(function (r) { return r.ok ? r.json() : null; }).then(function (info) {
      serverHealth = info;
      paintHealth();
    }).catch(function () { serverHealth = null; paintHealth(); });
  }

  applyMode(mode, true);
  select.addEventListener('change', function () { applyMode(select.value, true); });

  function plain(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, function (c) {
      return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c];
    });
  }

  function currentData() {
    var twin = window.__twin || {};
    var rec = twin.run && twin.run.records ? twin.run.records[twin.idx] : null;
    var local = twin.results ? twin.results[twin.idx] : null;
    var safeTelemetry = {};

    if (rec) {
      var fields = ['flow_m3h', 'discharge_kpa', 'suction_kpa', 'vibration_mms', 'bearing_temp_c',
        'motor_temp_c', 'motor_current_a', 'speed_rpm', 'valve_pct', 'ambient_temp_c',
        'operating_mode', 'timestamp'];
      fields.forEach(function (key) {
        if (key === 'operating_mode' || key === 'timestamp') {
          if (rec[key] !== undefined) safeTelemetry[key] = String(rec[key]).slice(0, 80);
        } else if (rec[key] !== undefined && Number.isFinite(Number(rec[key]))) {
          safeTelemetry[key] = Number(rec[key]);
        }
      });
    } else if (window.App) {
      var st = window.App.state || {};
      var out = window.App.out || {};
      var sm = window.App.stateModel ? window.App.stateModel.state : null;
      var prov = sm && sm.source ? sm.source.provenance : 'UNAVAILABLE';
      if (sm && sm.measuredState && sm.source.connectionState !== 'disconnected') {
        var ms = sm.measuredState;
        safeTelemetry = {
          flow_m3h: ms.flow_m3h, discharge_kpa: ms.discharge_kpa, suction_kpa: ms.suction_kpa,
          vibration_mms: ms.vibration_mms, bearing_temp_c: ms.bearing_temp_c, motor_temp_c: ms.motor_temp_c,
          motor_current_a: ms.motor_current_a, speed_rpm: ms.speed_rpm, valve_pct: ms.valve_pct,
          ambient_temp_c: ms.ambient_temp_c, operating_mode: ms.operating_mode || ('live_' + (window.App.pumpType || 'centrifugal')),
          provenance: prov,
          timestamp: ms.timestamp || new Date().toISOString()
        };
      } else {
        safeTelemetry = {
          flow_m3h: out.flow !== null && Number.isFinite(out.flow) ? Math.round((out.flow * 0.06) * 100) / 100 : null,
          discharge_kpa: out.pressure !== null && Number.isFinite(out.pressure) ? Math.round((out.pressure * 100) * 10) / 10 : null,
          suction_kpa: Number.isFinite(st.suctionBar) ? Math.round(st.suctionBar * 1000) / 10 : null,
          vibration_mms: Number.isFinite(st.vibrationMmS) ? Math.round(st.vibrationMmS * 100) / 100 : null,
          bearing_temp_c: out.temp !== null && Number.isFinite(out.temp) ? Math.round(out.temp * 10) / 10 : null,
          motor_temp_c: Number.isFinite(st.motorTempC) ? Math.round(st.motorTempC * 10) / 10 : null,
          motor_current_a: Number.isFinite(st.currentA) ? Math.round(st.currentA * 10) / 10 : null,
          speed_rpm: Number.isFinite(out.rpm) ? Math.round(out.rpm) : null,
          valve_pct: Math.round((1 - (st.restriction || 0)) * 100),
          ambient_temp_c: null,
          provenance: out.source || prov,
          operating_mode: 'preview_' + (window.App.pumpType || 'centrifugal'),
          timestamp: new Date().toISOString()
        };
      }
    }

    var localSummary = local ? {
      stage: local.stage,
      urgency: local.urgency,
      quality: local.quality && local.quality.flags,
      baseline_ready: local.detection ? !!local.detection.baselineReady : false,
      baseline_progress: local.detection && local.detection.baselineProgress !== undefined
        ? local.detection.baselineProgress : (local.detection && local.detection.baselineReady ? 1 : 0),
      multivariate_score: local.detection ? local.detection.multivariateScore : 0,
      change_points: local.detection ? local.detection.changePoints : [],
      residuals: local.residuals || null,
      diagnosis: (local.diagnosis || []).slice(0, 3).map(function (d) {
        return {
          id: d.id, label: d.label, score: d.score, confidence: d.confidence,
          confidenceType: d.confidenceType || 'heuristic-score',
          differential: d.differential, ranking_reason: d.rankingReason || '',
          evidence: d.evidence, contradicting: d.contradicting, checks: d.checks
        };
      }),
      rul: local.rul ? {
        overall: local.rul.overall, lowerHours: local.rul.lowerHours,
        upperHours: local.rul.upperHours, ruling: local.rul.ruling, confidence: local.rul.confidence
      } : null,
      what_if_recommended: local.whatIf ? local.whatIf.recommended : null,
      what_if_summary: local.whatIf && Array.isArray(local.whatIf.ranked)
        ? local.whatIf.ranked.slice(0, 2).map(function (s) {
            return s.label + ': 24h health ' + s.outcome24h.healthPct + '%, risk index ' +
              Math.round(s.riskIndex24h * 100) + ', downtime ' + s.downtimeHours + 'h';
          }).join(' | ')
        : null,
      asset_graph: local.graph
    } : (window.App && window.App.out && window.Physics ? (function () {
      var out = window.App.out;
      var cls = window.Physics.classify(out);
      var msg = window.Physics.explain(window.App.pumpType, window.App.speed, window.App.restriction, out, window.App.wear);
      return {
        stage: cls.key,
        urgency: cls.key === 'critical' ? 'immediate' : cls.key === 'fault' ? 'urgent' : cls.key === 'degraded' ? 'schedule' : 'normal',
        quality: ['ok'],
        residuals: {
          hydraulicPowerKw: out.power,
          electricalPowerKw: out.shaftPower,
          npshMarginKpa: Math.round((out.npshMarginBar || 0) * 100)
        },
        diagnosis: [{
          id: out.cavitationRisk ? 'suction_starved' : cls.key,
          label: cls.label + (out.cavitationRisk ? ' (cavitation risk)' : ''),
          confidence: cls.conf,
          evidence: [],
          checks: [msg.text]
        }],
        rul: { overall: window.Physics.maintenanceHours(window.App.wear, out), lowerHours: null, upperHours: null, ruling: 'wear', confidence: 0.5 }
      };
    })() : null);

    return {
      mode: mode,
      telemetry: safeTelemetry,
      local_result: localSummary
    };
  }

  function buildClientFallback(payload, reason) {
    var local = payload.local_result || {};
    var t = payload.telemetry || {};
    var top = Array.isArray(local.diagnosis) && local.diagnosis[0] ? local.diagnosis[0] : null;
    var stage = local.stage || 'nominal';
    var evidence = [];
    if (top && Array.isArray(top.evidence)) {
      top.evidence.forEach(function (e) {
        evidence.push(e.channel + ': ' + e.signal + ' (' + Math.round((e.score || 0) * 100) + '%)');
      });
    }
    if (local.residuals && local.residuals.npshMarginKpa !== undefined) {
      evidence.push('Estimated NPSH margin: ' + local.residuals.npshMarginKpa + ' kPa');
    }
    if (local.rul && local.rul.overall !== null && local.rul.overall !== undefined) {
      var band = (local.rul.lowerHours !== null && local.rul.upperHours !== null)
        ? ' [' + Number(local.rul.lowerHours).toFixed(1) + '-' + Number(local.rul.upperHours).toFixed(1) + ' h]' : '';
      evidence.push('Projected RUL: ' + Number(local.rul.overall).toFixed(1) + ' h' + band);
    }
    if (!evidence.length && t.vibration_mms !== undefined) {
      evidence.push('Flow ' + t.flow_m3h + ' m3/h · vib ' + t.vibration_mms + ' mm/s · bearing ' + t.bearing_temp_c + ' C');
    }
    var actions = top && Array.isArray(top.checks) && top.checks.length
      ? top.checks.slice(0, 4)
      : ['Continue monitoring locally; open http://127.0.0.1:4173 after running npm start for live remote AI analysis.'];
    return {
      assessment: top ? (top.label + ' [' + stage.toUpperCase() + ']') : ('Stage: ' + stage.toUpperCase()),
      summary: 'Remote AI proxy unreachable (' + reason + '). Showing PumpTwin deterministic on-device advisory instead. Run "npm start" and open http://127.0.0.1:4173 for remote AI.',
      agreement: 'On-device local engine only — no remote comparison performed.',
      evidence: evidence,
      actions: actions,
      model: 'local-browser',
      source: 'local-fallback',
      fallback: true,
      fallbackReason: reason
    };
  }

  function renderAdvisory(payload, data, clientLatencyMs) {
    var badge = data.fallback
      ? '<span class="ai-badge fallback">LOCAL FALLBACK</span>'
      : '<span class="ai-badge remote">REMOTE AI · ' + plain(data.provider || 'configured') + '</span>';
    var latency = typeof data.latencyMs === 'number' ? data.latencyMs : clientLatencyMs;
    var latencyTxt = typeof latency === 'number' && isFinite(latency) ? (' · ' + Math.round(latency) + ' ms') : '';
    status.textContent = data.fallback
      ? ('Fallback active · ' + (data.fallbackReason || 'remote provider unavailable') + latencyTxt)
      : ('Advisory generated · ' + (data.model || 'configured model') + latencyTxt);

    var localRes = payload.local_result || null;
    var localTop = localRes && Array.isArray(localRes.diagnosis) && localRes.diagnosis[0] ? localRes.diagnosis[0] : null;
    var basePct = localRes && typeof localRes.baseline_progress === 'number'
      ? Math.round(localRes.baseline_progress * 100) : null;
    var mvPct = localRes && typeof localRes.multivariate_score === 'number'
      ? Math.round(localRes.multivariate_score * 100) : null;

    var compareHtml = '<div class="ai-compare-grid" aria-label="Local engine vs AI advisory comparison">' +
      '<div class="ai-cmp-card"><small>Local deterministic</small><b>' +
      plain(localTop ? localTop.label : (localRes ? 'No alarm (' + localRes.stage + ')' : 'Unavailable')) + '</b>' +
      '<span>' + plain(localTop ? (Math.round((localTop.confidence || 0) * 100) + '% heuristic*') : '—') + '</span>' +
      (localTop && localTop.ranking_reason ? '<em>' + plain(localTop.ranking_reason) + '</em>' : '') +
      '</div>' +
      '<div class="ai-cmp-card"><small>' + (data.fallback ? 'Fallback advisory' : 'Remote AI advisory') + '</small><b>' +
      plain(data.assessment || 'Advisory') + '</b>' +
      '<span>' + plain(data.model || '') + plain(latencyTxt) + '</span>' +
      (data.agreement ? '<em>' + plain(data.agreement) + '</em>' : '') +
      '</div></div>';

    var metaChips = [];
    if (basePct !== null) metaChips.push('Baseline ' + basePct + '%');
    if (mvPct !== null) metaChips.push('MV score ' + mvPct + '%');
    if (payload.telemetry && payload.telemetry.provenance) metaChips.push('Source: ' + payload.telemetry.provenance);
    var metaHtml = metaChips.length
      ? '<div class="ai-meta-strip">' + metaChips.map(function (m) { return '<span>' + plain(m) + '</span>'; }).join('') + '</div>' : '';

    var wiHtml = localRes && localRes.what_if_summary
      ? '<h4>24h counterfactual context</h4><p>' + plain(localRes.what_if_summary) + '</p>' : '';

    var actionsHtml = (data.actions || []).map(function (item) {
      return '<li><label><input type="checkbox"> <span>' + plain(item) + '</span></label></li>';
    }).join('');

    resultBox.innerHTML = badge + metaHtml + compareHtml +
      '<h3>' + plain(data.assessment) + '</h3>' +
      '<p>' + plain(data.summary) + '</p>' +
      wiHtml +
      '<h4>Evidence</h4><ul>' + (data.evidence || []).map(function (item) { return '<li>' + plain(item) + '</li>'; }).join('') + '</ul>' +
      '<h4>Operator inspection checklist</h4><ul class="ai-check-list">' + actionsHtml + '</ul>' +
      '<div class="ai-result-actions"><button type="button" class="ghost ai-copy-btn" id="btnCopyAdvisory">Copy advisory</button></div>';

    var copyBtn = document.getElementById('btnCopyAdvisory');
    if (copyBtn && navigator.clipboard && navigator.clipboard.writeText) {
      copyBtn.addEventListener('click', function () {
        var txt = [
          'PumpTwin Advisory (' + (data.fallback ? 'LOCAL FALLBACK' : 'REMOTE AI') + ')',
          'Assessment: ' + (data.assessment || ''),
          'Summary: ' + (data.summary || ''),
          'Local/AI Alignment: ' + (data.agreement || ''),
          'Evidence: ' + (data.evidence || []).join('; '),
          'Suggested Checks: ' + (data.actions || []).join('; ')
        ].join('\n');
        navigator.clipboard.writeText(txt).then(function () {
          copyBtn.textContent = 'Copied!';
          setTimeout(function () { copyBtn.textContent = 'Copy advisory'; }, 1400);
        }).catch(function () {});
      });
    }
    recordAudit(payload, data);
  }

  analyze.addEventListener('click', async function () {
    resultBox.innerHTML = '';
    status.textContent = 'Requesting advisory…';
    if (!dialog.open) dialog.showModal();
    analyze.disabled = true;
    var payload = currentData();
    var tStart = (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
    try {
      if (!window.location || !/^https?:/.test(window.location.protocol)) {
        renderAdvisory(payload, buildClientFallback(payload, 'page opened via file://'), 0);
        return;
      }
      var response = await fetch('/api/analyze', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      var raw = await response.text();
      var elapsed = ((typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now()) - tStart;
      var data;
      try { data = JSON.parse(raw); } catch (_) { throw new Error('local proxy not active on this port'); }
      if (!response.ok) throw new Error(data.error || 'AI service request failed.');
      renderAdvisory(payload, data, elapsed);
    } catch (error) {
      var elapsedErr = ((typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now()) - tStart;
      var reason = error.message === 'Failed to fetch' ? 'server not running' : error.message;
      renderAdvisory(payload, buildClientFallback(payload, reason), elapsedErr);
    } finally {
      analyze.disabled = false;
    }
  });
})();
