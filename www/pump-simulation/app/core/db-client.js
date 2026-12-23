/* Browser client for PumpTwin local DB persistence (toggle, past actions, history & analytics).
   Gracefully no-ops when opened via file:// without npm start. */
(function () {
  'use strict';

  var isHttp = !!(window.location && /^https?:/.test(window.location.protocol));
  var chk = document.getElementById('chkDbStore');
  var pill = document.getElementById('dbPill');
  var countsEl = document.getElementById('dbCounts');
  var engineEl = document.getElementById('dbEngine');
  var btnOpen = document.getElementById('btnOpenDbHistory');
  var btnLoadReplay = document.getElementById('btnLoadDbReplay');
  var btnExport = document.getElementById('btnExportDb');
  var btnClear = document.getElementById('btnClearDb');
  var dialog = document.getElementById('dbDialog');
  var bodyEl = document.getElementById('dbDialogBody');
  var tabBtns = dialog ? dialog.querySelectorAll('[data-db-tab]') : [];
  var activeTab = 'analytics';
  var lastStatus = { recordingEnabled: false, available: false, counts: { telemetry: 0, actions: 0, analyses: 0 } };

  function esc(v) {
    return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) {
      return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c];
    });
  }

  function paintStatus(st) {
    if (!st) return;
    lastStatus = st;
    if (chk) chk.checked = !!st.recordingEnabled;
    if (pill) {
      pill.textContent = st.recordingEnabled ? 'DB ON' : 'DB OFF';
      pill.className = 'db-pill ' + (st.recordingEnabled ? 'on' : 'off');
      pill.title = st.recordingEnabled
        ? ('Recording to ' + (st.engine || 'db') + ' (' + (st.counts ? st.counts.telemetry : 0) + ' samples)')
        : 'DB recording paused — click to manage';
    }
    if (countsEl && st.counts) {
      countsEl.textContent = st.counts.telemetry + ' samples · ' + st.counts.actions + ' actions · ' + st.counts.analyses + ' analyses';
    }
    if (engineEl) {
      var kb = st.storageBytes ? (' (' + (st.storageBytes / 1024).toFixed(1) + ' KB)') : '';
      engineEl.textContent = (st.engine || 'sqlite') + kb;
    }
  }

  async function refreshStatus() {
    if (!isHttp) return null;
    try {
      var r = await fetch('/api/db/status');
      if (!r.ok) return null;
      var st = await r.json();
      paintStatus(st);
      return st;
    } catch (_) {
      return null;
    }
  }

  async function setRecording(enabled) {
    if (!isHttp) return false;
    try {
      var r = await fetch('/api/db/toggle', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled: !!enabled })
      });
      if (!r.ok) return false;
      var st = await r.json();
      paintStatus(st);
      if (window.App && window.App.pushLog) {
        window.App.pushLog('Local DB recording ' + (st.recordingEnabled ? 'enabled' : 'paused') + '.', st.recordingEnabled ? 'ok' : 'warn');
      }
      return !!st.recordingEnabled;
    } catch (_) {
      return false;
    }
  }

  function logAction(actionType, summary, details, target, provenance) {
    if (!isHttp || !lastStatus.recordingEnabled) return;
    try {
      fetch('/api/db/actions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          actor: 'operator',
          actionType: String(actionType || 'event'),
          target: target || null,
          provenance: provenance || null,
          summary: String(summary || actionType || 'Action'),
          details: details || null
        })
      }).then(function () { refreshStatus(); }).catch(function () {});
    } catch (_) {}
  }

  async function renderTab(tab) {
    activeTab = tab || activeTab;
    for (var i = 0; i < tabBtns.length; i++) {
      var on = tabBtns[i].getAttribute('data-db-tab') === activeTab;
      tabBtns[i].classList.toggle('on', on);
      tabBtns[i].setAttribute('aria-selected', String(on));
    }
    if (!bodyEl) return;
    if (!isHttp) {
      bodyEl.innerHTML = '<p class="muted">Database history requires running <code>npm start</code> (http://127.0.0.1:4173).</p>';
      return;
    }
    bodyEl.innerHTML = '<p class="muted">Loading stored records…</p>';
    try {
      if (activeTab === 'analytics') {
        var data = await (await fetch('/api/db/analytics')).json();
        var a = data.analytics || {};
        var m = a.metrics || {};
        var evHtml = (a.events || []).map(function (e) {
          return '<div class="db-bar-row"><span>' + esc(e.tag) + '</span><b>' + e.count + '</b></div>';
        }).join('') || '<p class="muted">No telemetry events recorded yet.</p>';
        var actHtml = (a.actionTypes || []).map(function (e) {
          return '<div class="db-bar-row"><span>' + esc(e.actionType) + '</span><b>' + e.count + '</b></div>';
        }).join('') || '<p class="muted">No actions recorded yet.</p>';
        var scHtml = (a.scenarios || []).map(function (e) {
          return '<div class="db-bar-row"><span>' + esc(e.label) + '</span><b>' + e.count + '</b></div>';
        }).join('') || '<p class="muted">No scenarios recorded yet.</p>';
        bodyEl.innerHTML =
          '<div class="db-kpi-grid">' +
            '<div class="db-kpi"><span>Samples</span><b>' + (a.telemetryCount || 0) + '</b></div>' +
            '<div class="db-kpi"><span>Actions</span><b>' + (a.actionCount || 0) + '</b></div>' +
            '<div class="db-kpi"><span>Analyses</span><b>' + (a.analysisCount || 0) + '</b></div>' +
            '<div class="db-kpi"><span>Avg / Max Vib</span><b>' + (m.avgVibrationMmS ?? '—') + ' / ' + (m.maxVibrationMmS ?? '—') + '</b></div>' +
            '<div class="db-kpi"><span>Avg / Max Brg °C</span><b>' + (m.avgBearingTempC ?? '—') + ' / ' + (m.maxBearingTempC ?? '—') + '</b></div>' +
            '<div class="db-kpi"><span>Min / Avg Flow</span><b>' + (m.minFlowM3h ?? '—') + ' / ' + (m.avgFlowM3h ?? '—') + '</b></div>' +
          '</div>' +
          '<div class="db-cols">' +
            '<div><h4>Event tags</h4>' + evHtml + '</div>' +
            '<div><h4>Scenarios</h4>' + scHtml + '</div>' +
            '<div><h4>Action types</h4>' + actHtml + '</div>' +
          '</div>';
      } else if (activeTab === 'actions') {
        var ad = await (await fetch('/api/db/actions?limit=100')).json();
        var acts = ad.actions || [];
        if (!acts.length) {
          bodyEl.innerHTML = '<p class="muted">No past actions stored yet. Enable DB recording and interact with the app.</p>';
          return;
        }
        bodyEl.innerHTML = '<div class="db-table-wrap"><table class="db-table"><thead><tr><th>Time</th><th>Type</th><th>Target</th><th>Summary</th></tr></thead><tbody>' +
          acts.map(function (x) {
            return '<tr><td class="mono">' + esc(String(x.created_at || '').slice(11, 19)) + '</td>' +
              '<td><code>' + esc(x.action_type) + '</code></td>' +
              '<td>' + esc(x.target || '—') + '</td>' +
              '<td>' + esc(x.summary) + '</td></tr>';
          }).join('') + '</tbody></table></div>';
      } else {
        var td = await (await fetch('/api/db/telemetry?limit=50&order=desc')).json();
        var and = await (await fetch('/api/db/analyses?limit=25')).json();
        var rows = td.records || [];
        var anas = and.analyses || [];
        var tHtml = rows.length
          ? '<div class="db-table-wrap"><table class="db-table"><thead><tr><th>Time</th><th>Asset</th><th>Flow</th><th>Disch kPa</th><th>Vib</th><th>Brg °C</th><th>Event</th></tr></thead><tbody>' +
            rows.map(function (r) {
              return '<tr><td class="mono">' + esc(String(r.timestamp || '').slice(11, 19)) + '</td>' +
                '<td>' + esc(r.asset_id || '—') + '</td>' +
                '<td class="mono">' + (r.flow_m3h !== null ? r.flow_m3h : '—') + '</td>' +
                '<td class="mono">' + (r.discharge_kpa !== null ? r.discharge_kpa : '—') + '</td>' +
                '<td class="mono">' + (r.vibration_mms !== null ? r.vibration_mms : '—') + '</td>' +
                '<td class="mono">' + (r.bearing_temp_c !== null ? r.bearing_temp_c : '—') + '</td>' +
                '<td>' + esc(r.event_tag || '—') + '</td></tr>';
            }).join('') + '</tbody></table></div>'
          : '<p class="muted">No stored telemetry samples yet.</p>';
        var aHtml = anas.length
          ? anas.map(function (n) {
              return '<div class="db-ana-row"><b>' + esc(n.assessment || n.mode) + '</b> <small>' +
                esc(String(n.created_at || '').slice(11, 19)) + ' · ' + esc(n.source || '') +
                (n.latency_ms !== null ? ' · ' + Math.round(n.latency_ms) + ' ms' : '') + '</small>' +
                '<p>' + esc(n.summary || '') + '</p></div>';
            }).join('')
          : '<p class="muted">No stored advisory analyses yet.</p>';
        bodyEl.innerHTML = '<h4>Recent telemetry (latest 50)</h4>' + tHtml + '<h4>Past analyses (latest 25)</h4>' + aHtml;
      }
    } catch (err) {
      bodyEl.innerHTML = '<p class="muted">Failed to load DB records: ' + esc(err.message) + '</p>';
    }
  }

  async function loadStoredIntoReplay() {
    if (!isHttp || !window.__twin || !window.__twin.loadRecords) return;
    try {
      var data = await (await fetch('/api/db/telemetry?limit=480&order=asc')).json();
      var rows = data.records || [];
      if (!rows.length) {
        if (window.App && window.App.pushLog) window.App.pushLog('No stored DB telemetry to load yet.', 'warn');
        return;
      }
      var recs = rows.map(function (r) {
        return Object.assign({}, r, {
          provenance: 'DATASET REPLAY',
          operating_mode: r.operating_mode || 'normal',
          sensor_quality: Array.isArray(r.sensor_quality) ? r.sensor_quality : ['ok']
        });
      });
      document.body.classList.add('twin-mode');
      window.__twin.loadRecords(recs, 'DATASET REPLAY');
      logAction('db_replay_loaded', 'Loaded ' + recs.length + ' stored DB samples into replay analyzer', { count: recs.length }, 'replay', 'DATASET REPLAY');
      if (dialog && dialog.open) dialog.close();
      if (window.App && window.App.pushLog) window.App.pushLog('Loaded ' + recs.length + ' stored DB samples for replay & analysis.', 'ok');
    } catch (_) {}
  }

  if (chk) chk.addEventListener('change', function () { setRecording(chk.checked); });
  if (pill) pill.addEventListener('click', function () {
    if (dialog && dialog.showModal) {
      if (!dialog.open) dialog.showModal();
      refreshStatus();
      renderTab('analytics');
    }
  });
  if (btnOpen && dialog) btnOpen.addEventListener('click', function () {
    if (!dialog.open) dialog.showModal();
    refreshStatus();
    renderTab('analytics');
  });
  if (btnLoadReplay) btnLoadReplay.addEventListener('click', loadStoredIntoReplay);
  if (btnExport) btnExport.addEventListener('click', function () {
    if (isHttp) window.location.href = '/api/db/export?limit=2000';
  });
  if (btnClear) btnClear.addEventListener('click', async function () {
    if (!isHttp) return;
    if (!confirm('Clear all stored telemetry, past actions, and analyses from the local DB?')) return;
    try {
      var st = await (await fetch('/api/db/clear', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ scope: 'all' })
      })).json();
      if (st && st.status) paintStatus(st.status);
      renderTab(activeTab);
    } catch (_) {}
  });
  for (var t = 0; t < tabBtns.length; t++) {
    tabBtns[t].addEventListener('click', function () {
      renderTab(this.getAttribute('data-db-tab'));
    });
  }

  window.PumpDbClient = {
    refreshStatus: refreshStatus,
    setRecording: setRecording,
    logAction: logAction,
    loadStoredIntoReplay: loadStoredIntoReplay,
    getStatus: function () { return lastStatus; }
  };

  if (isHttp) {
    refreshStatus();
    setInterval(refreshStatus, 5000);
  }
})();

