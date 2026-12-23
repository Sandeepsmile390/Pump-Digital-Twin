/* PumpTwin Main Runtime Controller.
   - Single requestAnimationFrame loop with fixed-timestep accumulator (1/60s)
   - Strict data-source boundary: NO synthetic live telemetry generation and NO in-app fault injection
   - Consumes supplied BASELINE DATA, DATASET REPLAY, EXTERNAL SIMULATOR (SSE), or HARDWARE
   - Displays UNAVAILABLE when no source is connected (virtual preview starter is explicitly MODEL ESTIMATE only)
   - Camera presets, 3D clickable hotspots, cutaway slider, thermal scale, H-Q chart, trends drawer,
     session CSV/JSON export, Diagnostic Challenge (external/dataset only), collapsible sidebar (H shortcut) */
(function () {
  'use strict';

  var $ = function (id) { return document.getElementById(id); };
  var App = window.App;
  if (!App || !App.ready) return (window.__fail || function () {})('App core missing', new Error('app-core.js failed'));

  var Contract = window.PumpDataContract;
  var StateModel = window.PumpStateModel;
  var store = StateModel ? StateModel.create() : null;
  App.stateModel = store;

  var el = {
    flow: $('mFlow'), flowTag: $('mFlowTag'),
    pressure: $('mPressure'), pressTag: $('mPressTag'),
    suction: $('mSuction'), suctTag: $('mSuctTag'),
    eff: $('mEff'), rpm: $('mRpm'), temp: $('mTemp'),
    health: $('mHealth'), bar: $('mHealthBar'), maint: $('mMaint'),
    shaftPower: $('mShaftPower'), npsh: $('mNpsh'),
    assetStatus: $('assetStatusBadge'), note: $('telemetryDataNote'),
    tabTelemetry: $('tabTelemetry'), tabSource: $('tabSource'),
    panelTelemetry: $('panelTelemetry'), panelSource: $('panelSource'), cardProvChip: $('cardProvChip'),
    srcProv: $('srcProvenance'), srcConn: $('srcConnection'), srcPressureRef: $('srcPressureRef'),
    srcAge: $('srcAge'), srcChannels: $('srcChannels'), srcMissing: $('srcMissing'), srcError: $('srcError'),
    btnShowHint: $('btnShowHint'),
    fileImport: $('fileImport'), btnConnectExt: $('btnConnectExt'), btnDisconnect: $('btnDisconnect'),
    status: $('dStatus'), conf: $('dConf'), msg: $('dMsg'), anomaly: $('dAnomaly'), power: $('dPower'),
    hqCurve: $('hqCurve'), liveTrends: $('liveTrends'),
    btnSessionCsv: $('btnSessionCsv'), btnSessionJson: $('btnSessionJson'),
    log: $('logList'),
    sSpeed: $('sSpeed'), nSpeed: $('nSpeed'), sRestr: $('sRestr'), nRestr: $('nRestr'),
    btnReset: $('btnReset'), undoToast: $('undoToast'), btnUndoReset: $('btnUndoReset'),
    btnXray: $('btnXray'), cutawayBar: $('cutawayBar'), sCutaway: $('sCutaway'), vCutaway: $('vCutaway'),
    btnHeat: $('btnHeat'), thermalScale: $('thermalScale'), thermalSourceTag: $('thermalSourceTag'),
    btnFlow: $('btnFlow'), btnAnnotations: $('btnAnnotations'),
    btnSound: $('btnSound'), btnAuto: $('btnAuto'), btnToggleLeft: $('btnToggleLeft'),
    btnMotor: $('btnMotor'), motorState: $('motorState'), motorIndicator: $('motorIndicator'),
    leftDock: $('leftDock'), tabs: $('typeTabs'), cameraPresets: $('cameraPresets'),
    hotspotPopover: $('hotspotPopover'), hotspotTitle: $('hotspotTitle'),
    hotspotRole: $('hotspotRole'), hotspotMetrics: $('hotspotMetrics'), btnCloseHotspot: $('btnCloseHotspot'),
    orbitHint: $('orbitHint'), boot: $('boot'), headerPulse: $('headerPulse'),
    btnChallenge: $('btnChallenge'), challengeDialog: $('challengeDialog'),
    challengeStatus: $('challengeStatus'), challengeControls: $('challengeControls'),
    challengeGuess: $('challengeGuess'), btnSubmitChallenge: $('btnSubmitChallenge'),
    challengeResult: $('challengeResult'), chlScore: $('chlScore'), chlStreak: $('chlStreak'), chlProv: $('chlProv')
  };

  function esc(v) {
    return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  /* ---------- Telemetry / Source accessible tab switcher ---------- */
  function selectCardTab(which) {
    var isSource = which === 'source';
    if (el.tabTelemetry) {
      el.tabTelemetry.classList.toggle('on', !isSource);
      el.tabTelemetry.setAttribute('aria-selected', String(!isSource));
    }
    if (el.tabSource) {
      el.tabSource.classList.toggle('on', isSource);
      el.tabSource.setAttribute('aria-selected', String(isSource));
    }
    if (el.panelTelemetry) el.panelTelemetry.hidden = isSource;
    if (el.panelSource) el.panelSource.hidden = !isSource;
  }
  if (el.tabTelemetry) el.tabTelemetry.addEventListener('click', function () { selectCardTab('telemetry'); });
  if (el.tabSource) el.tabSource.addEventListener('click', function () { selectCardTab('source'); });
  [el.tabTelemetry, el.tabSource].forEach(function (tab) {
    if (!tab) return;
    tab.addEventListener('keydown', function (ev) {
      if (ev.key === 'ArrowRight' || ev.key === 'End') { ev.preventDefault(); selectCardTab('source'); if (el.tabSource) el.tabSource.focus(); }
      else if (ev.key === 'ArrowLeft' || ev.key === 'Home') { ev.preventDefault(); selectCardTab('telemetry'); if (el.tabTelemetry) el.tabTelemetry.focus(); }
    });
  });

  /* ---------- touch-aware orbit hint + fade after first meaningful drag ---------- */
  if (el.orbitHint && typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches) {
    el.orbitHint.textContent = '1-finger orbit · Pinch zoom · 2-finger pan';
  }
  var hintDragStart = null;
  App.renderer.domElement.addEventListener('pointerdown', function (ev) {
    hintDragStart = { x: ev.clientX, y: ev.clientY };
  });
  App.renderer.domElement.addEventListener('pointermove', function (ev) {
    if (!hintDragStart || !el.orbitHint || el.orbitHint.classList.contains('faded')) return;
    if (Math.hypot(ev.clientX - hintDragStart.x, ev.clientY - hintDragStart.y) >= 12) {
      el.orbitHint.classList.add('faded');
      hintDragStart = null;
    }
  });
  App.renderer.domElement.addEventListener('pointerup', function () { hintDragStart = null; });
  App.renderer.domElement.addEventListener('pointercancel', function () { hintDragStart = null; });
  if (el.btnShowHint && el.orbitHint) {
    el.btnShowHint.addEventListener('click', function () {
      el.orbitHint.classList.remove('faded');
    });
  }

  /* ---------- event feed ---------- */
  App.renderLog = function () {
    if (!el.log) return;
    var html = '';
    for (var i = 0; i < Math.min(App.log.length, 8); i++) {
      var e = App.log[i];
      var stamp = e.t < 1 ? '0.0h' : e.t.toFixed(1) + 'h';
      html += '<li class="' + esc(e.level === 'ok' ? '' : e.level) + '"><time>' + stamp + '</time><span>' + esc(e.text) + '</span></li>';
    }
    el.log.innerHTML = html;
  };

  /* ---------- slider & numeric control sync (virtual inspection parameters only) ---------- */
  App.targetSpeed = App.speed;
  App.targetRestriction = App.restriction;
  function syncControlInputs(spdFrac, restrFrac) {
    var sp = Math.round(Math.max(0, Math.min(120, spdFrac * 100)));
    var rs = Math.round(Math.max(0, Math.min(100, restrFrac * 100)));
    if (el.sSpeed && document.activeElement !== el.sSpeed) el.sSpeed.value = sp;
    if (el.nSpeed && document.activeElement !== el.nSpeed) el.nSpeed.value = sp;
    if (el.sRestr && document.activeElement !== el.sRestr) el.sRestr.value = rs;
    if (el.nRestr && document.activeElement !== el.nRestr) el.nRestr.value = rs;
  }
  syncControlInputs(App.targetSpeed, App.targetRestriction);

  function setSpeedPct(val) {
    var n = Number(val);
    if (!Number.isFinite(n)) return;
    n = Math.max(0, Math.min(120, n));
    App.targetSpeed = n / 100;
    syncControlInputs(App.targetSpeed, App.targetRestriction);
  }
  function setRestrPct(val) {
    var n = Number(val);
    if (!Number.isFinite(n)) return;
    n = Math.max(0, Math.min(100, n));
    App.targetRestriction = n / 100;
    syncControlInputs(App.targetSpeed, App.targetRestriction);
  }

  if (el.sSpeed) el.sSpeed.addEventListener('input', function () { setSpeedPct(el.sSpeed.value); });
  if (el.nSpeed) el.nSpeed.addEventListener('change', function () { setSpeedPct(el.nSpeed.value); });
  if (el.sRestr) el.sRestr.addEventListener('input', function () { setRestrPct(el.sRestr.value); });
  if (el.nRestr) el.nRestr.addEventListener('change', function () { setRestrPct(el.nRestr.value); });

  /* ---------- virtual preview rotational dynamics & starter ---------- */
  var virtualOmega = 0;          // rad/s
  var virtualBearingTempC = 24;
  var virtualMotorTempC = 24;
  var virtualStarterState = 'STOPPED'; // STOPPED | STARTING | RUNNING | TRIPPED | LOCKED
  var overtempTimerSec = 0;
  var tripReason = null;
  var prevEventTs = null;
  var externalEventSource = null;
  var STALE_TIMEOUT_MS = 6000;
  var FIXED_DT = 1 / 60;
  var simAccumulator = 0;
  var previewPressureTransient = 0;
  var prevTargetRestr = App.targetRestriction;

  function isSourceActive() {
    if (!store) return false;
    return store.state.source.connectionState === 'connected';
  }

  var lastMotorUiKey = '';
  App.syncMotorControl = function (modeTag) {
    var locked = isSourceActive() || !!(App.replayActive && App.replayRecord);
    var st = locked ? 'LOCKED' : virtualStarterState;
    var starterBox = $('starterBox');
    if (starterBox) starterBox.hidden = locked;
    var key = st + '|' + locked;
    if (key === lastMotorUiKey) return;
    lastMotorUiKey = key;
    if (el.btnMotor) {
      el.btnMotor.disabled = locked;
      if (locked) {
        el.btnMotor.textContent = 'Source controls';
        el.btnMotor.setAttribute('aria-pressed', 'false');
      } else if (st === 'TRIPPED') {
        el.btnMotor.textContent = 'Tripped (Reset)';
        el.btnMotor.setAttribute('aria-pressed', 'false');
      } else if (st === 'RUNNING' || st === 'STARTING') {
        el.btnMotor.textContent = 'Stop preview';
        el.btnMotor.setAttribute('aria-pressed', 'true');
      } else {
        el.btnMotor.textContent = 'Start preview';
        el.btnMotor.setAttribute('aria-pressed', 'false');
      }
    }
    if (el.motorState) {
      el.motorState.textContent = locked ? (store && store.state.source.provenance !== 'UNAVAILABLE' ? store.state.source.provenance : 'Dataset replay')
        : (st === 'TRIPPED' ? 'TRIPPED' : st === 'STARTING' ? 'Starting…' : st === 'RUNNING' ? 'Preview running' : 'Stopped');
    }
    if (el.motorIndicator) {
      el.motorIndicator.className = 'motor-indicator ' + (locked ? 'replay' : st === 'TRIPPED' ? 'tripped' : (st === 'RUNNING' || st === 'STARTING') ? 'running' : 'off');
    }
    if (App.visuals && App.visuals.setMotorRunning) {
      App.visuals.setMotorRunning((st === 'RUNNING' || st === 'STARTING') && !locked, st);
    }
  };

  App.toggleMotor = function () {
    if (isSourceActive() || (App.replayActive && App.replayRecord)) {
      App.pushLog('Virtual starter locked while external/dataset source is active.', 'warn');
      return false;
    }
    if (virtualStarterState === 'TRIPPED') {
      App.pushLog('Virtual starter trip latched (' + (tripReason || 'protection') + ') — click Reset Inspection State.', 'bad');
      if (window.PumpAudio && window.PumpAudio.playCue) window.PumpAudio.playCue('trip');
      return false;
    }
    if (virtualStarterState === 'STOPPED') {
      // Clear any historical stale snapshot so virtual preview runs cleanly with MODEL ESTIMATE values
      if (store && store.state.source.connectionState === 'stale') {
        store.clearSource();
        App.pushLog('Cleared stale snapshot — switching to virtual preview.', 'ok');
      }
      virtualStarterState = 'STARTING';
      App.motorRunning = true;
      App.pushLog('Virtual preview starter closed (MODEL ESTIMATE only — no live hardware).', 'ok');
      if (window.PumpDbClient) window.PumpDbClient.logAction('starter_started', 'Started virtual preview motor (' + App.pumpType + ')', { speedPct: Math.round(App.targetSpeed * 100) }, App.pumpType, 'MODEL ESTIMATE');
      if (window.PumpAudio && window.PumpAudio.playCue) window.PumpAudio.playCue('start');
    } else {
      virtualStarterState = 'STOPPED';
      App.motorRunning = false;
      App.pushLog('Virtual preview stopped — shaft coasting down.', 'warn');
      if (window.PumpDbClient) window.PumpDbClient.logAction('starter_stopped', 'Stopped virtual preview motor (' + App.pumpType + ')', null, App.pumpType, 'MODEL ESTIMATE');
      if (window.PumpAudio && window.PumpAudio.playCue) window.PumpAudio.playCue('stop');
    }
    lastMotorUiKey = '';
    App.syncMotorControl();
    return true;
  };
  if (el.btnMotor) el.btnMotor.addEventListener('click', App.toggleMotor);
  App.syncMotorControl();

  /* ---------- source adapters: CSV/JSON upload, baseline snapshot, challenge, external SSE ---------- */
  function setSourceError(msg) {
    if (!el.srcError) return;
    if (!msg) { el.srcError.hidden = true; el.srcError.textContent = ''; return; }
    el.srcError.hidden = false;
    el.srcError.textContent = msg;
  }

  function disconnectExternal(markAsStale) {
    if (externalEventSource) {
      externalEventSource.close();
      externalEventSource = null;
    }
    if (store) {
      if (markAsStale && store.state.source.lastSampleTs) {
        store.markStale('Disconnected — showing last valid sample as historical/stale.');
        App.pushLog('Feed disconnected — last sample retained as stale.', 'warn');
      } else {
        store.clearSource();
        App.replayActive = false;
        App.replayRecord = null;
        App.pushLog('Data source cleared — provenance UNAVAILABLE.', 'ok');
      }
    }
    if (el.btnDisconnect) el.btnDisconnect.disabled = !store || store.state.source.connectionState === 'disconnected';
    lastMotorUiKey = '';
    App.syncMotorControl();
    renderSourceCard();
  }

  function ingestNormalizedPacket(raw, fallbackProv) {
    if (!Contract || !store) return false;
    var check = Contract.validateRecord(raw, {
      fallbackProvenance: fallbackProv || Contract.PROVENANCE.HARDWARE,
      prevTimestampMs: prevEventTs
    });
    if (!check.ok && (!check.record || check.quality.availableChannels.length === 0)) {
      setSourceError(check.errors.join('; '));
      store.state.source.connectionState = 'error';
      store.state.source.errorMessage = check.errors.join('; ');
      renderSourceCard();
      return false;
    }
    if (check.timestampMs !== null && Number.isFinite(check.timestampMs)) prevEventTs = check.timestampMs;
    setSourceError(check.errors.length ? check.errors.join('; ') : null);
    var rec = check.record;
    if (rec.pump_type && rec.pump_type !== App.pumpType && window.PM && window.PM.build && window.PM.build[rec.pump_type]) {
      mountPumpType(rec.pump_type, false);
    }
    store.applySample(rec, check.quality, check.timestampMs);
    var derived = window.Physics.evaluateFromTelemetry(App.pumpType, store.state.measuredState);
    if (window.Physics.validateOperatingPoint) {
      var cons = window.Physics.validateOperatingPoint({
        flow: derived.flowLpm,
        pressure: derived.dischargeBar,
        eff: derived.eff,
        rpm: derived.rpm,
        power: derived.hydraulicPowerKw,
        shaftPower: derived.shaftPowerKw,
        suctionBar: derived.suctionBar,
        dischargeBar: derived.dischargeBar
      });
      derived.conservationOk = cons.ok;
      derived.conservationChecks = cons.checks;
      var badChecks = Object.keys(cons.checks).filter(function (k) { return !cons.checks[k]; });
      var cKey = badChecks.join(',');
      if (cKey && cKey !== store._lastConservationKey) {
        store._lastConservationKey = cKey;
        App.pushLog('Physics consistency check flagged: ' + cKey + ' [' + rec.provenance + ']', 'warn');
      } else if (!cKey) {
        store._lastConservationKey = '';
      }
    }
    store.state.derivedState = Object.assign(store.state.derivedState, derived);
    store.attachDerivedToLast(derived);
    store.pushTrendPoint({
      flowLpm: derived.flowLpm,
      discBar: derived.dischargeBar,
      bearingTempC: derived.bearingTempC,
      healthPct: rec.tripped ? 0 : (derived.assetStatus === 'CRITICAL' ? 35 : derived.assetStatus === 'WARNING' ? 68 : derived.assetStatus === 'NORMAL' ? 96 : null),
      eventTag: rec.event_tag || null
    });
    if (rec.event_tag) {
      App.pushLog('Source event: ' + rec.event_tag + ' [' + rec.provenance + ']', 'warn');
    }
    // Live PumpEngine inference (anomaly detection, RUL prediction, What-If suggestions, pattern memory)
    var liveInf = null;
    if (window.__twin && window.__twin.pushLiveRecord && rec.provenance !== Contract.PROVENANCE.BASELINE) {
      liveInf = window.__twin.pushLiveRecord(rec);
    }
    // Update compact live insight card inside default Diagnostics panel
    var dAnomLbl = $('dLiveAnomalyLabel'), dRulEl = $('dLiveRul'), dSuggEl = $('dLiveSuggestion');
    var topDx = liveInf && liveInf.diagnosis && liveInf.diagnosis[0] ? liveInf.diagnosis[0] : null;
    var rulTxt = (liveInf && liveInf.rul && liveInf.rul.overall !== null)
      ? (liveInf.rul.overall.toFixed(1) + ' h' + (liveInf.rul.lowerHours !== null && liveInf.rul.upperHours !== null ? ' [' + liveInf.rul.lowerHours.toFixed(1) + '–' + liveInf.rul.upperHours.toFixed(1) + ' h]' : ''))
      : (liveInf && liveInf.detection && !liveInf.detection.baselineReady
        ? ('warming baseline ' + Math.round((liveInf.detection.baselineProgress || 0) * 100) + '%')
        : 'not trending');
    var recAction = liveInf && liveInf.whatIf && liveInf.whatIf.ranked && liveInf.whatIf.ranked[0]
      ? liveInf.whatIf.ranked[0].label : null;
    var hasEngineAlarm = !!(liveInf && liveInf.detection && liveInf.detection.anyAlarm);
    var alertDecision = window.PumpAlertPolicy && window.PumpAlertPolicy.evaluate({
      record: rec,
      quality: check.quality,
      derived: derived,
      diagnosis: liveInf && liveInf.diagnosis,
      engineAlarm: hasEngineAlarm,
      stage: liveInf && liveInf.stage
    });
    var topCheck = (topDx && topDx.checks && topDx.checks[0]) ||
      (alertDecision && alertDecision.type !== 'none' ? alertDecision.suggestion : null) ||
      recAction || 'No corrective action indicated; continue routine monitoring.';
    if (dAnomLbl) {
      dAnomLbl.textContent = rec.tripped ? 'TRIPPED'
        : derived.isCavitating ? 'Cavitation'
        : topDx ? (topDx.label + ' (' + Math.round(topDx.confidence * 100) + '%*)')
        : (rec.event_tag ? rec.event_tag.replace(/_/g, ' ') : (liveInf && liveInf.detection && liveInf.detection.baselineReady ? 'Nominal' : 'Learning baseline'));
    }
    if (dRulEl) dRulEl.textContent = rulTxt;
    if (dSuggEl) dSuggEl.textContent = topCheck;

    // Alert policy separates rejected sensor data from physical asset faults.
    if (window.PumpAlerts && window.PumpAlerts.trigger && alertDecision && alertDecision.type !== 'none') {
        var metricsStr = [
          rec.flow_m3h !== null ? 'Q=' + rec.flow_m3h.toFixed(1) + ' m³/h' : null,
          rec.discharge_kpa !== null ? 'Pd=' + Math.round(rec.discharge_kpa) + ' kPa' : null,
          rec.vibration_mms !== null ? 'Vib=' + rec.vibration_mms.toFixed(2) + ' mm/s' : null,
          rec.bearing_temp_c !== null ? 'Brg=' + rec.bearing_temp_c.toFixed(1) + ' °C' : null
        ].filter(Boolean).join(' · ');
        window.PumpAlerts.trigger({
          signature: alertDecision.signature,
          severity: alertDecision.severity,
          title: alertDecision.title,
          assetId: rec.asset_id || 'SIM-PUMP-01',
          pumpType: rec.pump_type || App.pumpType,
          provenance: rec.provenance,
          metrics: alertDecision.type === 'asset' && check.quality && check.quality.ok ? metricsStr : '',
          prediction: alertDecision.type === 'sensor'
            ? 'Asset prediction paused until sensor quality recovers'
            : (rulTxt !== 'not trending' ? ('RUL ≈ ' + rulTxt) : 'No declining RUL trend yet'),
          suggestion: alertDecision.suggestion,
          timestamp: rec.timestamp
        });
    }
    if (el.btnDisconnect) el.btnDisconnect.disabled = false;
    lastMotorUiKey = '';
    App.syncMotorControl();
    renderSourceCard();
    return true;
  }

  function connectExternalFeed(silentAuto) {
    if (!window.location || !/^https?:/.test(window.location.protocol)) {
      if (!silentAuto) setSourceError('External SSE feed requires running npm start (http://127.0.0.1:4173).');
      return;
    }
    if (externalEventSource) {
      externalEventSource.close();
      externalEventSource = null;
    }
    if (!silentAuto) {
      disconnectExternal(false);
      setSourceError(null);
      store.state.source.connectionState = 'connecting';
      store.state.source.provenance = Contract.PROVENANCE.EXTERNAL_SIM;
      renderSourceCard();
    }
    var es = new EventSource('/api/stream?source=external');
    externalEventSource = es;
    es.addEventListener('ready', function () {
      if (!silentAuto && store.state.source.connectionState === 'connecting') {
        App.pushLog('Listening for external feed packets on /api/stream?source=external', 'ok');
        if (window.PumpDbClient) window.PumpDbClient.logAction('external_feed_connected', 'Connected to external simulator SSE stream', null, 'external_feed', 'EXTERNAL SIMULATOR');
      }
    });
    es.onmessage = function (ev) {
      try {
        var msg = JSON.parse(ev.data);
        var rec = msg && msg.record ? msg.record : msg;
        if (rec && msg && msg.source && !rec.provenance) rec.provenance = msg.source;
        var accepted = ingestNormalizedPacket(rec, Contract.PROVENANCE.EXTERNAL_SIM);
        if (accepted && window.PumpDbClient && msg && msg.stored) {
          window.PumpDbClient.refreshStatus();
        }
      } catch (err) {
        setSourceError('Malformed feed packet: ' + err.message);
      }
    };
    es.onerror = function () {
      if (store.state.source.lastSampleTs) store.markStale('External feed interrupted — last valid sample retained as stale.');
      else if (!silentAuto) {
        store.state.source.connectionState = 'error';
        store.state.source.errorMessage = 'External feed unreachable. Start pump-data-simulator separately.';
      }
      renderSourceCard();
    };
    if (el.btnDisconnect && !silentAuto) el.btnDisconnect.disabled = false;
  }

  if (el.btnConnectExt) el.btnConnectExt.addEventListener('click', function () { connectExternalFeed(false); });
  if (el.btnDisconnect) el.btnDisconnect.addEventListener('click', function () {
    disconnectExternal(true);
    if (window.PumpDbClient) window.PumpDbClient.logAction('external_feed_disconnected', 'Disconnected external feed', null, 'external_feed', 'SYSTEM');
  });

  /* ---------- diagnostic challenge (external/dataset only — never generates faults internally) ---------- */
  var activeChallenge = null;
  var CHL_KEY = 'pumptwin.challengeStats';
  function loadChallengeStats() {
    try { return JSON.parse(localStorage.getItem(CHL_KEY) || '{"score":0,"streak":0}'); } catch (_) { return { score: 0, streak: 0 }; }
  }
  function saveChallengeStats(st) {
    try { localStorage.setItem(CHL_KEY, JSON.stringify(st)); } catch (_) {}
  }
  function renderChallengeStats() {
    var st = loadChallengeStats();
    if (el.chlScore) el.chlScore.textContent = String(st.score || 0);
    if (el.chlStreak) el.chlStreak.textContent = String(st.streak || 0);
    if (el.chlProv) el.chlProv.textContent = activeChallenge ? activeChallenge.provenance : 'UNAVAILABLE';
  }
  function loadChallengeObject(ch) {
    activeChallenge = ch;
    if (ch.pumpType && window.PM && window.PM.build[ch.pumpType]) mountPumpType(ch.pumpType, false);
    if (window.__twin && window.__twin.loadRecords) window.__twin.loadRecords(ch.records, ch.provenance);
    prevEventTs = null;
    ch.records.forEach(function (row) { ingestNormalizedPacket(Object.assign({}, row, { provenance: ch.provenance }), ch.provenance); });
    if (el.challengeStatus) el.challengeStatus.textContent = 'Challenge loaded (' + ch.challengeId + ', ' + ch.records.length + ' samples, source: ' + ch.provenance + '). Inspect telemetry & trends, then submit your diagnosis.';
    if (el.challengeControls) el.challengeControls.hidden = false;
    if (el.challengeResult) el.challengeResult.innerHTML = '';
    renderChallengeStats();
    App.pushLog('Challenge dataset loaded (' + ch.provenance + ') — ground truth hidden until submission.', 'ok');
  }
  if (el.btnChallenge && el.challengeDialog) {
    el.btnChallenge.addEventListener('click', function () {
      renderChallengeStats();
      if (!activeChallenge) {
        if (el.challengeControls) el.challengeControls.hidden = true;
        if (el.challengeStatus) el.challengeStatus.textContent = 'No challenge dataset loaded. Import a challenge JSON exported from the standalone External Pump Data Simulator (D:\\Digital Twin\\pump-data-simulator).';
      }
      if (!el.challengeDialog.open) el.challengeDialog.showModal();
    });
  }
  if (el.btnSubmitChallenge) {
    el.btnSubmitChallenge.addEventListener('click', function () {
      if (!activeChallenge) return;
      var guess = el.challengeGuess ? el.challengeGuess.value : '';
      var truth = activeChallenge.groundTruth || {};
      var correct = guess === truth.fault;
      var st = loadChallengeStats();
      if (correct) { st.score = (st.score || 0) + 100; st.streak = (st.streak || 0) + 1; }
      else { st.streak = 0; }
      saveChallengeStats(st);
      renderChallengeStats();
      if (el.challengeResult) {
        el.challengeResult.innerHTML =
          '<span class="ai-badge ' + (correct ? 'remote' : 'fallback') + '">' + (correct ? 'CORRECT +100' : 'INCORRECT') + '</span>' +
          '<h3>Ground Truth: ' + esc(truth.label || truth.fault) + '</h3>' +
          '<p>' + esc(truth.explanation || 'No explanation provided in dataset metadata.') + '</p>' +
          '<p style="color:#7d878f;font-size:11px;margin-top:6px">Provenance: ' + esc(activeChallenge.provenance) + '</p>';
      }
      if (el.challengeControls) el.challengeControls.hidden = true;
    });
  }

  /* ---------- inline CSV/JSON import (validated, size- and row-bounded) ---------- */
  var MAX_IMPORT_BYTES = 5 * 1024 * 1024;
  var MAX_IMPORT_ROWS = 2000;
  if (el.fileImport) {
    el.fileImport.addEventListener('change', function () {
      var file = el.fileImport.files && el.fileImport.files[0];
      if (!file || !Contract) return;
      if (file.size > MAX_IMPORT_BYTES) {
        setSourceError('Import rejected: file exceeds 5 MB limit.');
        el.fileImport.value = '';
        return;
      }
      var reader = new FileReader();
      reader.onload = function () {
        try {
          var text = String(reader.result || '').trim();
          disconnectExternal(false);
          prevEventTs = null;
          if (/\.json$/i.test(file.name) || text[0] === '{' || text[0] === '[') {
            var parsed = JSON.parse(text);
            var challenge = Contract.detectChallenge(parsed);
            if (challenge) {
              loadChallengeObject(challenge);
              if (el.challengeDialog && !el.challengeDialog.open) el.challengeDialog.showModal();
              return;
            }
            var arr = Array.isArray(parsed) ? parsed : (Array.isArray(parsed.records) ? parsed.records : [parsed]);
            if (arr.length > MAX_IMPORT_ROWS) { setSourceError('Import truncated rejected: max ' + MAX_IMPORT_ROWS + ' rows.'); return; }
            var prov = arr.length === 1 ? Contract.PROVENANCE.BASELINE : Contract.normalizeProvenance(parsed.provenance || arr[0].provenance, Contract.PROVENANCE.REPLAY);
            arr.forEach(function (r) { ingestNormalizedPacket(Object.assign({ provenance: prov }, r), prov); });
            if (window.__twin && window.__twin.loadRecords && arr.length > 1) window.__twin.loadRecords(store.state.sessionBuffer.map(function (e) { return e.record; }), prov);
            App.pushLog('Imported ' + arr.length + ' JSON record(s) as ' + prov, 'ok');
          } else {
            var rows = Contract.parseCsvRows(text);
            if (!rows.length) { setSourceError('CSV has no data rows.'); return; }
            if (rows.length > MAX_IMPORT_ROWS) { setSourceError('Import rejected: max ' + MAX_IMPORT_ROWS + ' CSV rows.'); return; }
            var csvProv = rows.length === 1 ? Contract.PROVENANCE.BASELINE : Contract.PROVENANCE.REPLAY;
            rows.forEach(function (row) { ingestNormalizedPacket(Object.assign({ provenance: csvProv }, row), csvProv); });
            if (window.__twin && window.__twin.loadRecords && rows.length > 1) window.__twin.loadRecords(store.state.sessionBuffer.map(function (e) { return e.record; }), csvProv);
            App.pushLog('Imported ' + rows.length + ' CSV row(s) as ' + csvProv, 'ok');
          }
        } catch (err) {
          setSourceError('Import failed: ' + err.message);
        } finally {
          el.fileImport.value = '';
        }
      };
      reader.readAsText(file);
    });
  }

  /* ---------- session CSV/JSON exports ---------- */
  function downloadFile(name, text, mime) {
    var blob = new Blob([text], { type: mime });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url; a.download = name; a.click();
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
  }
  if (el.btnSessionCsv) el.btnSessionCsv.addEventListener('click', function () {
    if (!store || !Contract) return;
    downloadFile('pumptwin-session.csv', Contract.exportSessionCsv(store.state.sessionBuffer), 'text/csv');
  });
  if (el.btnSessionJson) el.btnSessionJson.addEventListener('click', function () {
    if (!store) return;
    var payload = {
      schema_version: Contract ? Contract.SCHEMA_VERSION : '1.0',
      model_version: 'pumptwin-core-1.0',
      exported_at: new Date().toISOString(),
      source: store.state.source,
      samples: store.state.sessionBuffer
    };
    downloadFile('pumptwin-session.json', JSON.stringify(payload, null, 2), 'application/json');
  });

  /* ---------- source status card ---------- */
  function renderSourceCard() {
    if (!store) return;
    var s = store.state.source;
    var provClass = s.provenance === 'HARDWARE' ? 'hardware'
      : s.provenance === 'EXTERNAL SIMULATOR' ? 'external'
      : s.provenance === 'BASELINE DATA' ? 'baseline'
      : s.provenance === 'DATASET REPLAY' ? 'replay'
      : 'unavailable';
    if (el.srcProv) {
      el.srcProv.textContent = s.provenance;
      el.srcProv.className = 'prov-badge ' + provClass;
    }
    if (el.cardProvChip) {
      el.cardProvChip.textContent = s.provenance;
      el.cardProvChip.className = 'prov-badge ' + provClass;
    }
    if (el.srcPressureRef) {
      var pref = store.state.measuredState && store.state.measuredState.pressure_ref === 'absolute' ? 'absolute (bar(a))' : 'gauge (bar(g))';
      el.srcPressureRef.textContent = pref;
    }
    if (el.srcMissing) {
      el.srcMissing.textContent = s.missingChannels && s.missingChannels.length
        ? ('Missing: ' + s.missingChannels.slice(0, 6).join(', ') + (s.missingChannels.length > 6 ? '…' : ''))
        : 'All 12 channels available';
    }
    if (el.srcConn) el.srcConn.textContent = s.connectionState + (s.isStaticBaseline ? ' (snapshot)' : '');
    if (el.srcChannels) el.srcChannels.textContent = s.availableChannels.length + ' / ' + (Contract ? Contract.CHANNELS.length : 12);
    if (el.srcAge) {
      if (s.lastReceivedPerfMs !== null && !s.isStaticBaseline) {
        var ageS = Math.max(0, (performance.now() - s.lastReceivedPerfMs) / 1000);
        el.srcAge.textContent = (s.lastSampleTs ? s.lastSampleTs.slice(11, 19) + ' (' + ageS.toFixed(1) + 's ago)' : ageS.toFixed(1) + 's ago');
      } else if (s.lastSampleTs) {
        el.srcAge.textContent = s.lastSampleTs.slice(0, 19) + ' (static)';
      } else {
        el.srcAge.textContent = '—';
      }
    }
    if (el.headerPulse) {
      el.headerPulse.className = 'pulse ' + (s.connectionState === 'connected' ? 'live' : s.connectionState === 'stale' ? 'stale' : 'idle');
    }
    var toastKey = s.connectionState === 'connected' ? 'connected'
      : s.connectionState === 'stale' ? 'stale'
      : (App.replayActive && App.replayRecord) ? 'replay'
      : 'disconnected';
    if (toastKey !== renderSourceCard._lastConnKey) {
      var isInitial = renderSourceCard._lastConnKey === undefined;
      renderSourceCard._lastConnKey = toastKey;
      if (!isInitial || toastKey === 'connected') {
        showConnToast(
          toastKey === 'connected' ? 'Source connected'
            : toastKey === 'stale' ? 'Source disconnected'
            : toastKey === 'replay' ? 'Replay loaded'
            : 'Source disconnected',
          toastKey
        );
      }
    }
  }

  var connToastTimer = null;
  function showConnToast(text, kind) {
    var box = $('connToast'), label = $('connToastText');
    if (!box || !label) return;
    label.textContent = text;
    box.className = 'conn-toast ' + (kind || 'disconnected') + ' show';
    box.setAttribute('aria-hidden', 'false');
    if (connToastTimer) clearTimeout(connToastTimer);
    connToastTimer = setTimeout(function () {
      box.classList.remove('show');
      box.setAttribute('aria-hidden', 'true');
    }, 2800);
  }

  /* ---------- camera presets (smooth damped, reduced-motion aware) ---------- */
  var PRESETS = {
    centrifugal: {
      overview: { pos: [6.2, 4.1, 8.4], target: [0.25, 2.05, 0] },
      eye:      { pos: [-4.2, 2.2, 2.8], target: [-0.8, 1.86, 0] },
      bearing:  { pos: [1.3, 2.5, 3.3], target: [0.72, 1.72, 0] },
      motor:    { pos: [4.8, 2.8, 4.0], target: [2.45, 1.86, 0] }
    },
    piston: {
      overview: { pos: [6.6, 4.2, 8.8], target: [0.35, 2.05, 0] },
      eye:      { pos: [-3.8, 2.4, 3.2], target: [-1.0, 2.0, 0] },
      bearing:  { pos: [1.6, 1.9, 3.5], target: [1.3, 1.1, 0] },
      motor:    { pos: [5.0, 2.3, 3.6], target: [2.75, 1.0, 0] }
    },
    gear: {
      overview: { pos: [6.0, 4.0, 8.4], target: [-0.4, 2.0, 0] },
      eye:      { pos: [-1.0, 1.4, 3.6], target: [-0.3, 1.2, 0] },
      bearing:  { pos: [2.6, 2.4, 3.2], target: [-0.3, 1.9, 0] },
      motor:    { pos: [-4.8, 2.8, 3.4], target: [-2.55, 1.9, -0.72] }
    }
  };
  var camAnim = null;
  function prefersReducedMotion() {
    return typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  }
  function goToPreset(name) {
    var set = PRESETS[App.pumpType] || PRESETS.centrifugal;
    var key = name === 'reset' ? 'overview' : name;
    var dst = set[key] || set.overview;
    var p = new THREE.Vector3(dst.pos[0], dst.pos[1], dst.pos[2]);
    var t = new THREE.Vector3(dst.target[0], dst.target[1], dst.target[2]);
    if (el.cameraPresets) {
      el.cameraPresets.querySelectorAll('button').forEach(function (b) {
        b.classList.toggle('on', b.dataset.preset === key);
      });
    }
    if (prefersReducedMotion()) {
      App.camera.position.copy(p);
      App.controls.target.copy(t);
      App.controls.update();
      camAnim = null;
      return;
    }
    camAnim = { pos: p, target: t };
  }
  if (el.cameraPresets) {
    el.cameraPresets.addEventListener('click', function (ev) {
      var b = ev.target.closest('button[data-preset]');
      if (!b) return;
      goToPreset(b.dataset.preset);
    });
  }
  App.controls.addEventListener('start', function () { camAnim = null; });

  /* ---------- 3D clickable hotspots & starter button raycasting ---------- */
  var HOTSPOT_INFO = {
    impeller: { title: 'Pumping Element / Impeller', role: 'Transfers mechanical shaft energy to fluid head & flow.' },
    bearing:  { title: 'Bearing Housing', role: 'Supports radial/axial shaft loads inside grounded pillow block.' },
    casing:   { title: 'Volute / Casing Body', role: 'Collects fluid and converts velocity head to static pressure.' },
    motor:    { title: 'Drive Motor & Terminal Box', role: 'Electric prime mover enclosed with TEFC rear fan cowl.' },
    seal:     { title: 'Mechanical Seal Sleeve', role: 'Prevents fluid leakage along the rotating pump shaft.' },
    valve:    { title: 'Discharge Butterfly Valve', role: 'Modulates discharge restriction (0% = open, 100% = closed).' }
  };
  var selectedHotspotMesh = null;
  var selectedHotspotOrigEmissive = null;

  function clearHotspot() {
    if (selectedHotspotMesh && selectedHotspotMesh.material && selectedHotspotMesh.material.emissive && selectedHotspotOrigEmissive) {
      selectedHotspotMesh.material.emissive.copy(selectedHotspotOrigEmissive);
    }
    selectedHotspotMesh = null;
    selectedHotspotOrigEmissive = null;
    if (el.hotspotPopover) el.hotspotPopover.hidden = true;
  }
  App.onPumpMounted = function () { clearHotspot(); };
  if (el.btnCloseHotspot) el.btnCloseHotspot.addEventListener('click', clearHotspot);

  function updateHotspotPopover(role) {
    var info = HOTSPOT_INFO[role];
    if (!info || !el.hotspotPopover) return;
    el.hotspotTitle.textContent = info.title;
    el.hotspotRole.textContent = info.role;
    var temp = 'Unavailable';
    var extra = '';
    if (role === 'bearing') {
      if (App.out && typeof App.out.temp === 'number') temp = App.out.temp.toFixed(1) + ' °C' + (App.out.source === 'MODEL ESTIMATE' ? ' (est.)' : '');
      extra = '<div><span>Condition / wear</span><b>' + (App.out && typeof App.out.health === 'number' ? Math.round(App.out.health) + '%' : 'Unavailable') + '</b></div>';
    } else if (role === 'motor') {
      var mt = App.state && typeof App.state.motorTempC === 'number' ? App.state.motorTempC : null;
      if (mt !== null) temp = mt.toFixed(1) + ' °C' + (App.out && App.out.source === 'MODEL ESTIMATE' ? ' (est.)' : '');
      extra = '<div><span>Power</span><b>' + (App.out && typeof App.out.shaftPower === 'number' ? App.out.shaftPower.toFixed(2) + ' kW' : 'Unavailable') + '</b></div>';
    } else if (role === 'valve') {
      temp = 'N/A';
      extra = '<div><span>Restriction</span><b>' + Math.round(App.restriction * 100) + '%</b></div>';
    } else if (role === 'impeller' || role === 'casing') {
      var ft = App.state && typeof App.state.fluidTempC === 'number' ? App.state.fluidTempC : null;
      if (ft !== null) temp = ft.toFixed(1) + ' °C' + (App.out && App.out.source === 'MODEL ESTIMATE' ? ' (est.)' : '');
      extra = '<div><span>Flow</span><b>' + (App.out && typeof App.out.flow === 'number' ? App.out.flow.toFixed(1) + ' L/min' : 'Unavailable') + '</b></div>';
    }
    el.hotspotMetrics.innerHTML = '<div><span>Temperature</span><b>' + esc(temp) + '</b></div>' + extra;
    el.hotspotPopover.hidden = false;
  }

  var raycaster = new THREE.Raycaster();
  var pointer = new THREE.Vector2();
  var pointerDown = null;
  function pickAt(event) {
    if (!App.pump) return { starter: false, hotspot: null, mesh: null };
    var rect = App.renderer.domElement.getBoundingClientRect();
    pointer.set(((event.clientX - rect.left) / rect.width) * 2 - 1, -((event.clientY - rect.top) / rect.height) * 2 + 1);
    App.scene.updateMatrixWorld(true);
    raycaster.setFromCamera(pointer, App.camera);
    var btn = App.visuals && App.visuals.starterButton;
    if (btn && btn.visible && raycaster.intersectObject(btn, false).length > 0) {
      return { starter: true, hotspot: null, mesh: btn };
    }
    if (!App.annotationsEnabled) return { starter: false, hotspot: null, mesh: null };
    var hits = raycaster.intersectObject(App.pump.group, true);
    for (var i = 0; i < hits.length; i++) {
      var obj = hits[i].object;
      while (obj && obj !== App.pump.group) {
        if (obj.userData && obj.userData.hotspotRole) {
          return { starter: false, hotspot: obj.userData.hotspotRole, mesh: hits[i].object };
        }
        obj = obj.parent;
      }
    }
    return { starter: false, hotspot: null, mesh: null };
  }
  App.renderer.domElement.addEventListener('pointerdown', function (e) {
    if (e.button === 0) pointerDown = { x: e.clientX, y: e.clientY };
  });
  App.renderer.domElement.addEventListener('pointerup', function (e) {
    if (!pointerDown) return;
    var moved = Math.hypot(e.clientX - pointerDown.x, e.clientY - pointerDown.y);
    pointerDown = null;
    if (moved >= 6) return;
    var hit = pickAt(e);
    if (hit.starter) { App.toggleMotor(); return; }
    if (hit.hotspot) {
      clearHotspot();
      if (hit.mesh && hit.mesh.material && hit.mesh.material.emissive) {
        selectedHotspotMesh = hit.mesh;
        selectedHotspotOrigEmissive = hit.mesh.material.emissive.clone();
        hit.mesh.material.emissive.setHex(0x3a6e99);
      }
      updateHotspotPopover(hit.hotspot);
    } else if (App.annotationsEnabled) {
      clearHotspot();
    }
  });
  App.renderer.domElement.addEventListener('pointermove', function (e) {
    var hit = pickAt(e);
    App.renderer.domElement.style.cursor = (hit.starter || hit.hotspot) ? 'pointer' : '';
  });

  /* ---------- reset confirmation & undo toast ---------- */
  var lastUndoSnapshot = null;
  var undoTimer = null;
  if (el.btnReset) {
    el.btnReset.addEventListener('click', function () {
      lastUndoSnapshot = {
        speed: App.targetSpeed,
        restriction: App.targetRestriction,
        wear: App.wear,
        virtualStarterState: virtualStarterState,
        virtualOmega: virtualOmega,
        virtualBearingTempC: virtualBearingTempC,
        virtualMotorTempC: virtualMotorTempC
      };
      App.speed = 0.60; App.targetSpeed = 0.60;
      App.restriction = 0; App.targetRestriction = 0;
      App.wear = 0; App.simHours = 0;
      virtualOmega = 0; virtualBearingTempC = 24; virtualMotorTempC = 24;
      virtualStarterState = 'STOPPED'; overtempTimerSec = 0; tripReason = null;
      App.motorRunning = false;
      lastMotorUiKey = '';
      App.syncMotorControl();
      syncControlInputs(0.60, 0);
      if (el.undoToast) {
        el.undoToast.hidden = false;
        if (undoTimer) clearTimeout(undoTimer);
        undoTimer = setTimeout(function () { el.undoToast.hidden = true; }, 6000);
      }
      App.resetLog('Local inspection state reset (external pump unaffected).');
    });
  }
  if (el.btnUndoReset) {
    el.btnUndoReset.addEventListener('click', function () {
      if (!lastUndoSnapshot) return;
      App.targetSpeed = lastUndoSnapshot.speed;
      App.targetRestriction = lastUndoSnapshot.restriction;
      App.speed = lastUndoSnapshot.speed;
      App.restriction = lastUndoSnapshot.restriction;
      App.wear = lastUndoSnapshot.wear;
      virtualStarterState = lastUndoSnapshot.virtualStarterState;
      virtualOmega = lastUndoSnapshot.virtualOmega;
      virtualBearingTempC = lastUndoSnapshot.virtualBearingTempC;
      virtualMotorTempC = lastUndoSnapshot.virtualMotorTempC;
      App.motorRunning = virtualStarterState === 'RUNNING' || virtualStarterState === 'STARTING';
      lastMotorUiKey = '';
      App.syncMotorControl();
      syncControlInputs(App.targetSpeed, App.targetRestriction);
      if (el.undoToast) el.undoToast.hidden = true;
      App.pushLog('Reverted local inspection state.', 'ok');
    });
  }

  /* ---------- pump type tabs ---------- */
  function mountPumpType(type, resetCam) {
    if (!window.PM || !window.PM.build || !window.PM.build[type]) return;
    Array.prototype.forEach.call(el.tabs.querySelectorAll('button'), function (x) {
      var active = x.dataset.type === type;
      x.classList.toggle('on', active);
      x.setAttribute('aria-selected', String(active));
    });
    App.mount(type);
    if (resetCam !== false) goToPreset('overview');
  }
  if (el.tabs) {
    el.tabs.addEventListener('click', function (ev) {
      var b = ev.target.closest('button[data-type]');
      if (!b) return;
      mountPumpType(b.dataset.type, true);
    });
  }

  /* ---------- toolbar toggles: cutaway/X-Ray, heat, flow, annotations, sound, auto, sidebar ---------- */
  function applyCutaway(pct) {
    var v = Math.max(0, Math.min(100, Math.round(Number(pct) || 0)));
    App.cutawayPct = v;
    App.xray = v > 5;
    if (el.sCutaway) el.sCutaway.value = v;
    if (el.vCutaway) el.vCutaway.textContent = v + '%';
    if (el.btnXray) {
      el.btnXray.classList.toggle('on', App.xray);
      el.btnXray.setAttribute('aria-pressed', String(App.xray));
    }
    if (window.PM && window.PM.setCutaway) window.PM.setCutaway(v);
    if (App.visuals && App.visuals.setCutaway) App.visuals.setCutaway(v);
  }
  App.setXray = function (on) {
    applyCutaway(on ? 100 : 0);
    if (el.cutawayBar) el.cutawayBar.hidden = !on;
  };
  if (el.btnXray) el.btnXray.addEventListener('click', function () {
    var open = el.cutawayBar ? el.cutawayBar.hidden : !App.xray;
    if (open && App.cutawayPct === 0) applyCutaway(70);
    else if (!open) applyCutaway(0);
    if (el.cutawayBar) el.cutawayBar.hidden = !open;
  });
  if (el.sCutaway) el.sCutaway.addEventListener('input', function () {
    applyCutaway(el.sCutaway.value);
  });

  if (el.btnHeat) el.btnHeat.addEventListener('click', function () {
    var enabled = el.btnHeat.getAttribute('aria-pressed') !== 'true';
    App.heatEnabled = enabled;
    el.btnHeat.setAttribute('aria-pressed', String(enabled));
    el.btnHeat.classList.toggle('on', enabled);
    document.body.classList.toggle('heat-on', enabled);
    if (el.thermalScale) el.thermalScale.hidden = !enabled;
    if (App.visuals && App.visuals.setHeatEnabled) App.visuals.setHeatEnabled(enabled);
  });

  if (el.btnFlow) el.btnFlow.addEventListener('click', function () {
    var enabled = el.btnFlow.getAttribute('aria-pressed') !== 'true';
    el.btnFlow.setAttribute('aria-pressed', String(enabled));
    el.btnFlow.classList.toggle('on', enabled);
    App.flowVisible = enabled;
  });

  if (el.btnAnnotations) el.btnAnnotations.addEventListener('click', function () {
    App.annotationsEnabled = !App.annotationsEnabled;
    el.btnAnnotations.classList.toggle('on', App.annotationsEnabled);
    el.btnAnnotations.setAttribute('aria-pressed', String(App.annotationsEnabled));
    if (!App.annotationsEnabled) clearHotspot();
    else App.pushLog('3D annotations ON — click impeller, bearing, seal, casing, valve, or motor.', 'ok');
  });

  if (el.btnSound) el.btnSound.addEventListener('click', function () {
    var want = !App.sound;
    if (window.PumpAudio) App.sound = want && window.PumpAudio.enable(want);
    el.btnSound.classList.toggle('on', App.sound);
    el.btnSound.setAttribute('aria-pressed', String(App.sound));
  });

  if (el.btnAuto) el.btnAuto.addEventListener('click', function () {
    App.autoOrbit = !App.autoOrbit;
    App.controls.autoRotate = App.autoOrbit;
    el.btnAuto.classList.toggle('on', App.autoOrbit);
    el.btnAuto.setAttribute('aria-pressed', String(App.autoOrbit));
  });

  function toggleLeftSidebar() {
    var collapsed = document.body.classList.toggle('left-collapsed');
    if (el.btnToggleLeft) {
      el.btnToggleLeft.classList.toggle('on', collapsed);
      el.btnToggleLeft.setAttribute('aria-pressed', String(collapsed));
    }
    setTimeout(App.resize, 200);
  }
  if (el.btnToggleLeft) el.btnToggleLeft.addEventListener('click', toggleLeftSidebar);

  function toggleAnalysisView() {
    var on = document.body.classList.toggle('twin-mode');
    var btn = $('btnAnalysisView');
    if (btn) { btn.classList.toggle('on', on); btn.setAttribute('aria-pressed', String(on)); }
  }
  var btnAnalysisView = $('btnAnalysisView');
  if (btnAnalysisView) btnAnalysisView.addEventListener('click', toggleAnalysisView);
  var btnOpenFullAnalysis = $('btnOpenFullAnalysis');
  if (btnOpenFullAnalysis) btnOpenFullAnalysis.addEventListener('click', function () {
    if (!document.body.classList.contains('twin-mode')) toggleAnalysisView();
  });

  document.addEventListener('keydown', function (ev) {
    var tag = ev.target && ev.target.tagName;
    if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA' || (ev.target && ev.target.isContentEditable)) return;
    if (ev.metaKey || ev.ctrlKey || ev.altKey) return;
    var key = (ev.key || '').toLowerCase();
    if (key === 'h') toggleLeftSidebar();
    else if (key === 'a') toggleAnalysisView();
    else if (key === 'x' && el.btnXray) el.btnXray.click();
    else if (key === 't' && el.btnHeat) el.btnHeat.click();
    else if (key === 'f' && el.btnFlow) el.btnFlow.click();
    else if (key === '?' && el.orbitHint) el.orbitHint.classList.remove('faded');
    else if (ev.code === 'Space' && document.body.classList.contains('twin-mode') && window.__twin) {
      ev.preventDefault();
      if (window.__twin.playing) window.__twin.stop(); else window.__twin.start();
    }
  });

  /* ---------- H-Q / PD Pump Curve SVG Renderer (delegates to PumpCharts) ---------- */
  function renderHqCurve(speedFrac, restrFrac, measuredOp, isCavitating) {
    if (!el.hqCurve || !window.Physics || !window.Physics.pumpCurve) return;
    if (speedFrac === null || speedFrac === undefined || !Number.isFinite(speedFrac)) {
      el.hqCurve.innerHTML = '<div class="hq-empty">Speed unavailable — connect a source or start virtual preview to plot operating curve.</div>';
      return;
    }
    var data = window.Physics.pumpCurve(App.pumpType, speedFrac, restrFrac || 0, App.wear, 20, {}, {
      measuredOp: measuredOp,
      isCavitating: isCavitating
    });
    if (window.PumpCharts && window.PumpCharts.buildHqCurveHtml) {
      el.hqCurve.innerHTML = window.PumpCharts.buildHqCurveHtml(data);
    }
  }

  /* ---------- bounded 60s Telemetry Trends sparklines (delegates to PumpCharts) ---------- */
  function renderLiveTrends() {
    if (!el.liveTrends || !store || !window.PumpCharts || !window.PumpCharts.buildLiveTrendsHtml) return;
    el.liveTrends.innerHTML = window.PumpCharts.buildLiveTrendsHtml(store.state.trendBuffer);
  }

  var btnClearUpload = $('btnClearUpload');
  if (btnClearUpload) btnClearUpload.addEventListener('click', function () {
    try { localStorage.removeItem('pumptwin.customTelemetry'); } catch (_) {}
    App.pushLog('Cleared cached uploaded dataset from browser storage.', 'info');
  });
  var btnShortcuts = $('btnShortcuts');
  var shortcutsDlg = $('shortcutsDialog');
  if (btnShortcuts && shortcutsDlg) btnShortcuts.addEventListener('click', function () {
    if (!shortcutsDlg.open && shortcutsDlg.showModal) shortcutsDlg.showModal();
  });

  /* ---------- boot from URL params (never invents fake live telemetry) ---------- */
  var params = new URLSearchParams(location.search);
  var qsType = params.get('type');
  if (params.get('twin') === '1') document.body.classList.add('twin-mode');
  mountPumpType(qsType && window.PM && window.PM.build[qsType] ? qsType : 'centrifugal', false);
  if (params.get('restriction')) setRestrPct(params.get('restriction'));
  if (params.get('speed')) setSpeedPct(params.get('speed'));
  if (params.get('xray') === '1') { applyCutaway(100); if (el.cutawayBar) el.cutawayBar.hidden = false; }
  if (params.get('heat') === '0' && el.btnHeat) el.btnHeat.click();
  if (params.get('autoorbit') === '1' && el.btnAuto) el.btnAuto.click();

  App.stream = window.FlowStream.mount(App.scene, App.pumpType);
  if (params.get('flow') === '0' && el.btnFlow) el.btnFlow.click();

  if (params.get('stream') === '1') {
    connectExternalFeed(false);
  } else if (params.get('source') !== 'upload' && window.location && /^https?:/.test(window.location.protocol)) {
    // Auto-listen on HTTP so packets pushed by the standalone simulator are accepted immediately
    // (provenance remains UNAVAILABLE until a real packet actually arrives).
    connectExternalFeed(true);
  }
  App.renderLog();
  renderSourceCard();

  /* ---------- fixed-timestep virtual preview physics (MODEL ESTIMATE only) ---------- */
  function stepVirtualPreview(dt) {
    var spec = window.Physics.spec(App.pumpType);
    var ratedOmega = (spec.rpm0 || 2900) * Math.PI / 30;
    var J = App.pumpType === 'piston' ? 1.8 : App.pumpType === 'gear' ? 0.9 : 1.1;
    var targetOmega = ratedOmega * App.targetSpeed;
    var frictionCoeff = 0.25 + App.wear * 0.9;
    var hydLoadTorque = (virtualOmega > 0.5) ? (0.35 + App.restriction * 0.55) * (virtualOmega / Math.max(1, ratedOmega)) * 18 : 0;
    var frictionTorque = frictionCoeff * virtualOmega * 0.12;
    var motorTorque = 0;

    if (virtualStarterState === 'STARTING' || virtualStarterState === 'RUNNING') {
      // Proportional speed governor producing smooth 1.5-2.5s start ramp
      var err = targetOmega - virtualOmega;
      motorTorque = Math.max(0, Math.min(48, err * 1.4 + hydLoadTorque + frictionTorque));
      if (Math.abs(err) < ratedOmega * 0.03 && targetOmega > 1) virtualStarterState = 'RUNNING';
      else if (virtualStarterState === 'RUNNING' && Math.abs(err) > ratedOmega * 0.1) virtualStarterState = 'STARTING';
    }

    var dOmega = (motorTorque - hydLoadTorque - frictionTorque) / J;
    virtualOmega = Math.max(0, virtualOmega + dOmega * dt);
    if (virtualStarterState !== 'STARTING' && virtualStarterState !== 'RUNNING' && virtualOmega < 0.2) virtualOmega = 0;

    var speedFrac = ratedOmega > 0 ? virtualOmega / ratedOmega : 0;
    var rapidDelta = Math.abs(App.targetRestriction - prevTargetRestr);
    if (rapidDelta > 0.01 && virtualOmega > 1) {
      previewPressureTransient = Math.min(1.6, previewPressureTransient + rapidDelta * 1.4 * (App.targetRestriction > prevTargetRestr ? 1 : -0.6));
    }
    prevTargetRestr = App.targetRestriction;
    previewPressureTransient *= Math.exp(-dt / 0.45);

    var r = window.Physics.solve(App.pumpType, speedFrac, App.restriction, App.wear, null, {});
    var stoppedZero = virtualOmega === 0;
    var deadHead = !stoppedZero && App.restriction >= 0.999 && speedFrac > 0.02;
    var eff = (stoppedZero || deadHead) ? 0 : r.eff;
    var flow = (stoppedZero || deadHead) ? 0 : r.flow;
    // Forward-pump gauge pressure consistency: discharge = suction + differential head >= suction
    var suctionBar = stoppedZero ? 0 : Math.max(0, 1.45 - 0.15 * speedFrac * speedFrac - App.restriction * 0.25);
    var headBar = stoppedZero ? 0 : Math.max(0, (deadHead ? spec.head0 * speedFrac * speedFrac : r.pressure) + previewPressureTransient);
    var pressure = stoppedZero ? 0 : Math.max(suctionBar, suctionBar + headBar);
    var hydKw = (headBar * 1e5 * (flow / 60000)) / 1000;
    var churnKw = speedFrac > 0.02 ? (deadHead ? 0.65 * speedFrac : 0.08 * speedFrac) : 0;
    var shaftKw = (eff > 0.05 ? hydKw / eff : 0) + churnKw;
    var qHeat = Math.max(0, (shaftKw - hydKw) * 1000);
    virtualBearingTempC += ((qHeat * 0.09) - (virtualBearingTempC - 22) * 0.03) * dt;
    virtualMotorTempC += ((qHeat * 0.07) - (virtualMotorTempC - 22) * 0.025) * dt;

    if (virtualBearingTempC >= 120 && (virtualStarterState === 'RUNNING' || virtualStarterState === 'STARTING')) {
      overtempTimerSec += dt;
      if (overtempTimerSec >= 3.0) {
        virtualStarterState = 'TRIPPED';
        tripReason = 'bearing_temp >= 120 °C (>3s sim time)';
        App.motorRunning = false;
        lastMotorUiKey = '';
        App.pushLog('VIRTUAL TRIP: ' + tripReason + ' — torque removed, shaft coasting down.', 'bad');
        if (window.PumpAudio && window.PumpAudio.playCue) window.PumpAudio.playCue('trip');
      }
    } else {
      overtempTimerSec = 0;
    }

    // Explicit, documented health penalty during a virtual overtemperature trip (never stays 100%)
    var healthEst = r.health;
    if (virtualStarterState === 'TRIPPED') {
      healthEst = Math.min(25, Math.max(0, r.health - Math.max(55, (virtualBearingTempC - 60) * 0.85)));
    } else if (virtualBearingTempC >= 100) {
      healthEst = Math.min(healthEst, 45);
    }

    var isCav = !stoppedZero && r.cavitationRisk;
    var assetStatus = virtualStarterState === 'TRIPPED' ? 'TRIPPED'
      : virtualBearingTempC >= 100 || deadHead ? 'CRITICAL'
      : virtualBearingTempC >= 75 || isCav ? 'WARNING'
      : 'NORMAL';

    return {
      source: 'MODEL ESTIMATE',
      pressureRef: 'gauge',
      flow: flow,
      pressure: pressure,
      suctionBar: suctionBar,
      eff: eff,
      rpm: stoppedZero ? 0 : (virtualOmega * 30 / Math.PI),
      omegaRadS: virtualOmega,
      temp: virtualBearingTempC,
      motorTempC: virtualMotorTempC,
      fluidTempC: virtualBearingTempC * 0.72 + 12,
      power: hydKw,
      shaftPower: shaftKw,
      currentA: speedFrac > 0.01 ? (shaftKw / (Math.sqrt(3) * 0.404 * 0.85)) : 0,
      npshMarginBar: r.npshMarginBar,
      isCavitating: isCav,
      deadHead: deadHead,
      health: healthEst,
      anomaly: virtualStarterState === 'TRIPPED' ? 1.0 : r.anomaly,
      vibrationMmS: virtualOmega > 0.5 ? (0.8 + speedFrac * 1.6 + App.restriction * 1.4 + App.wear * 7) : 0,
      assetStatus: assetStatus
    };
  }

  /* ---------- single coherent render/simulation loop ---------- */
  var lastFrameMs = performance.now();
  var uiAcc = 0;
  var firstFrameDone = false;

  function renderTelemetryPanel(view) {
    var hasSource = !!view.hasSource;
    var isPreview = !!view.isPreview;
    var tagTxt = isPreview ? 'est.' : (hasSource ? '' : '');

    if (el.assetStatus) {
      el.assetStatus.textContent = view.assetStatus;
      el.assetStatus.className = 'asset-status ' + view.assetStatus.toLowerCase();
    }
    if (el.note) {
      el.note.textContent = hasSource
        ? (store.state.source.connectionState === 'stale'
            ? 'STALE FEED — last valid sample shown as historical only.'
            : 'Source: ' + store.state.source.provenance + (store.state.source.isStaticBaseline ? ' (static snapshot)' : ''))
        : isPreview
          ? 'MODEL ESTIMATE (virtual preview) — no live sensor feed connected.'
          : 'No data source connected — raw channels unavailable.';
    }

    function setField(node, val, unit, dec, tagEl, tagOverride) {
      if (!node) return;
      if (val === null || val === undefined || !Number.isFinite(val)) {
        node.textContent = '—';
        if (tagEl) tagEl.textContent = '';
      } else {
        node.textContent = val.toFixed(dec) + (unit ? ' ' + unit : '');
        if (tagEl) tagEl.textContent = tagOverride !== undefined ? tagOverride : tagTxt;
      }
    }

    var pUnit = view.pressureRef === 'absolute' ? 'bar(a)' : 'bar(g)';
    setField(el.flow, view.flowLpm, 'L/min', 1, el.flowTag);
    setField(el.pressure, view.dischargeBar, pUnit, 2, el.pressTag);
    setField(el.suction, view.suctionBar, pUnit, 2, el.suctTag);
    setField(el.eff, view.eff !== null ? view.eff * 100 : null, '%', 0);
    setField(el.rpm, view.rpm, 'rpm', 0);
    setField(el.temp, view.bearingTempC, '°C', 1);
    setField(el.shaftPower, view.shaftPowerKw, 'kW', 2);
    setField(el.npsh, view.npshMarginBar, 'bar', 2);
    if (el.npsh) el.npsh.style.color = view.isCavitating ? '#e0a02a' : '';
    setField(el.health, view.healthPct, '%', 0);
    if (el.bar) {
      var hp = view.healthPct !== null ? Math.max(2, Math.min(100, view.healthPct)) : 0;
      el.bar.style.width = hp + '%';
      el.bar.style.background = view.healthPct === null ? '#2b333c' : view.healthPct >= 80 ? '#35c07a' : view.healthPct >= 50 ? '#e0a02a' : '#e0492c';
    }
    setField(el.maint, view.maintHours, 'h', 0);
    if (el.anomaly) el.anomaly.textContent = view.anomaly !== null ? view.anomaly.toFixed(2) : '—';
    if (el.power) el.power.textContent = view.hydPowerKw !== null ? view.hydPowerKw.toFixed(2) + ' kW' : '—';
    if (el.status) {
      el.status.textContent = view.assetStatus;
      el.status.className = 'pill ' + (view.assetStatus === 'NORMAL' ? 'nominal' : view.assetStatus === 'WARNING' ? 'degraded' : view.assetStatus === 'CRITICAL' ? 'critical' : view.assetStatus === 'TRIPPED' ? 'fault' : 'unavailable');
    }
    if (el.conf) el.conf.textContent = hasSource ? store.state.source.provenance : (isPreview ? 'MODEL ESTIMATE' : 'no feed');
    if (el.msg) el.msg.textContent = view.message;
    if (el.thermalSourceTag) {
      el.thermalSourceTag.textContent = view.bearingTempC === null ? 'no temp data' : (isPreview ? 'MODEL ESTIMATE' : store.state.source.provenance);
    }

  }

  function frame(now) {
    if (App.contextLost) { App.rafId = null; return; }
    App.rafId = requestAnimationFrame(frame);
    var dtReal = Math.min(0.1, Math.max(0, (now - lastFrameMs) / 1000));
    lastFrameMs = now;
    App.t += dtReal;

    // Check live SSE feed staleness
    if (store && store.state.source.connectionState === 'connected' && !store.state.source.isStaticBaseline && externalEventSource) {
      if (store.state.source.lastReceivedPerfMs !== null && (now - store.state.source.lastReceivedPerfMs) > STALE_TIMEOUT_MS) {
        store.markStale('No packets received for >' + (STALE_TIMEOUT_MS / 1000) + 's — showing last valid sample as stale.');
      }
    }

    // Smooth camera preset transition
    if (camAnim) {
      var kCam = 1 - Math.exp(-dtReal / 0.16);
      App.camera.position.lerp(camAnim.pos, kCam);
      App.controls.target.lerp(camAnim.target, kCam);
      if (App.camera.position.distanceTo(camAnim.pos) < 0.02 && App.controls.target.distanceTo(camAnim.target) < 0.02) {
        App.camera.position.copy(camAnim.pos);
        App.controls.target.copy(camAnim.target);
        camAnim = null;
      }
    }
    App.controls.update();

    var replayRec = (App.replayActive && App.replayRecord) ? App.replayRecord : null;
    var hasLiveStore = !!(store && (store.state.source.connectionState === 'connected' || store.state.source.connectionState === 'stale') && store.state.source.lastSampleTs !== null || (store && store.state.source.isStaticBaseline));
    var hasFeed = !!(replayRec || hasLiveStore);

    var spec = window.Physics.spec(App.pumpType);
    var view = {
      hasSource: hasFeed,
      isPreview: false,
      flowLpm: null, dischargeBar: null, suctionBar: null, eff: null, rpm: null,
      bearingTempC: null, motorTempC: null, fluidTempC: null,
      hydPowerKw: null, shaftPowerKw: null, currentA: null,
      npshMarginBar: null, isCavitating: false, deadHead: false,
      healthPct: null, maintHours: null, anomaly: null, vibrationMmS: 0,
      assetStatus: 'UNAVAILABLE',
      message: 'Connect an external simulator, import baseline/dataset CSV or JSON, or click Start preview.'
    };
    var visualState = {
      rpm: 0, currentA: null, bearingTempC: null, motorTempC: null, fluidTempC: null,
      suctionBar: null, dischargeBar: null, vibrationMmS: 0, restriction: App.restriction,
      motorOverload: false
    };
    var shaftAngularSpeed = 0;
    var dtVisual = dtReal;

    if (replayRec) {
      dtVisual = window.__twin && !window.__twin.playing ? 0 : dtReal;
      var derivedRep = window.Physics.evaluateFromTelemetry(App.pumpType, replayRec);
      App.restriction = typeof replayRec.valve_pct === 'number' ? Math.max(0, Math.min(1, 1 - replayRec.valve_pct / 100)) : App.restriction;
      App.targetRestriction = App.restriction;
      view.flowLpm = derivedRep.flowLpm;
      view.dischargeBar = derivedRep.dischargeBar;
      view.suctionBar = derivedRep.suctionBar;
      view.eff = derivedRep.eff;
      view.rpm = derivedRep.rpm;
      view.bearingTempC = derivedRep.bearingTempC;
      view.motorTempC = derivedRep.motorTempC;
      view.fluidTempC = derivedRep.fluidTempC;
      view.hydPowerKw = derivedRep.hydraulicPowerKw;
      view.shaftPowerKw = derivedRep.shaftPowerKw;
      view.currentA = typeof replayRec.motor_current_a === 'number' ? replayRec.motor_current_a : null;
      view.npshMarginBar = derivedRep.npshMarginBar;
      view.isCavitating = !!derivedRep.isCavitating;
      view.assetStatus = derivedRep.assetStatus;
      view.message = 'Viewing supplied dataset replay (' + (replayRec.provenance || 'DATASET REPLAY') + ').';
      visualState = {
        rpm: view.rpm || 0,
        currentA: view.currentA,
        bearingTempC: view.bearingTempC,
        motorTempC: view.motorTempC,
        fluidTempC: view.fluidTempC,
        suctionBar: view.suctionBar,
        dischargeBar: view.dischargeBar,
        vibrationMmS: (window.__twin && window.__twin.playing && typeof replayRec.vibration_mms === 'number' && Number.isFinite(replayRec.vibration_mms))
          ? replayRec.vibration_mms : 0, // animate real vibration during active replay, stay still when paused or missing
        restriction: App.restriction,
        motorOverload: false
      };
      shaftAngularSpeed = view.rpm > 0 ? (view.rpm * Math.PI / 30) * 0.04 : 0;
    } else if (hasLiveStore) {
      var der = store.state.derivedState;
      var ms = store.state.measuredState;
      if (typeof ms.valve_pct === 'number') {
        App.restriction = Math.max(0, Math.min(1, 1 - ms.valve_pct / 100));
        App.targetRestriction = App.restriction;
      }
      view.flowLpm = der.flowLpm;
      view.dischargeBar = der.dischargeBar;
      view.suctionBar = der.suctionBar;
      view.eff = der.eff;
      view.rpm = der.rpm;
      view.bearingTempC = der.bearingTempC;
      view.motorTempC = der.motorTempC;
      view.fluidTempC = der.fluidTempC;
      view.hydPowerKw = der.hydraulicPowerKw;
      view.shaftPowerKw = der.shaftPowerKw;
      view.currentA = ms.motor_current_a;
      view.npshMarginBar = der.npshMarginBar;
      view.isCavitating = !!der.isCavitating;
      view.deadHead = !!der.deadHead;
      view.assetStatus = der.assetStatus;
      view.healthPct = ms.tripped ? 15 : (der.estConditionPct !== undefined ? der.estConditionPct : (der.assetStatus === 'CRITICAL' ? 35 : der.assetStatus === 'WARNING' ? 68 : der.assetStatus === 'NORMAL' ? 96 : null));
      view.pressureRef = der.pressureRef || ms.pressure_ref || 'gauge';
      view.message = store.state.source.connectionState === 'stale'
        ? 'Feed is stale — holding last valid reading without inventing new telemetry.'
        : der.pressureContradiction
          ? 'CONTRADICTION: raw discharge pressure < suction pressure while rotating (preserved unaltered).'
          : der.tripContradiction
            ? 'WARNING: bearing temp >= 120 °C reported without hardware trip flag.'
            : 'Consuming ' + store.state.source.provenance + (store.state.source.scenarioLabel ? ' · ' + store.state.source.scenarioLabel : '') + '.';
      visualState = {
        rpm: store.state.source.connectionState === 'stale' ? 0 : (view.rpm || 0),
        currentA: view.currentA,
        bearingTempC: view.bearingTempC,
        motorTempC: view.motorTempC,
        fluidTempC: view.fluidTempC,
        suctionBar: view.suctionBar,
        dischargeBar: view.dischargeBar,
        vibrationMmS: store.state.source.connectionState === 'stale' ? 0 : (ms.vibration_mms || 0),
        restriction: App.restriction,
        motorOverload: ms.event_tag === 'motor_overload'
      };
      shaftAngularSpeed = (store.state.source.connectionState === 'stale' || !view.rpm) ? 0 : (view.rpm / Math.max(1, spec.rpm0)) * 6.2;
    } else if (virtualStarterState !== 'STOPPED' || virtualOmega > 0.1) {
      // Explicit virtual inspection preview ONLY (fixed timestep; raw provenance remains UNAVAILABLE)
      view.isPreview = true;
      simAccumulator += dtReal;
      var steps = 0;
      var pv = null;
      while (simAccumulator >= FIXED_DT && steps < 6) {
        simAccumulator -= FIXED_DT;
        App.restriction += (App.targetRestriction - App.restriction) * (1 - Math.exp(-FIXED_DT / 0.14));
        App.speed += (App.targetSpeed - App.speed) * (1 - Math.exp(-FIXED_DT / 0.14));
        pv = stepVirtualPreview(FIXED_DT);
        steps++;
      }
      if (!pv) pv = stepVirtualPreview(0);
      view.flowLpm = pv.flow;
      view.dischargeBar = pv.pressure;
      view.suctionBar = pv.suctionBar;
      view.eff = pv.eff;
      view.rpm = pv.rpm;
      view.bearingTempC = pv.temp;
      view.motorTempC = pv.motorTempC;
      view.fluidTempC = pv.fluidTempC;
      view.hydPowerKw = pv.power;
      view.shaftPowerKw = pv.shaftPower;
      view.currentA = pv.currentA;
      view.npshMarginBar = pv.npshMarginBar;
      view.isCavitating = pv.isCavitating;
      view.deadHead = pv.deadHead;
      view.healthPct = pv.health;
      view.anomaly = pv.anomaly;
      view.assetStatus = pv.assetStatus;
      view.maintHours = window.Physics.maintenanceHours(App.wear, pv);
      view.message = pv.assetStatus === 'TRIPPED'
        ? 'Virtual starter TRIPPED (' + (tripReason || 'protection') + '). Reset to clear.'
        : 'Virtual inspection preview (MODEL ESTIMATE — no external sensor feed connected).';
      visualState = {
        rpm: pv.rpm, currentA: pv.currentA, bearingTempC: pv.temp, motorTempC: pv.motorTempC,
        fluidTempC: pv.fluidTempC, suctionBar: pv.suctionBar, dischargeBar: pv.pressure,
        vibrationMmS: pv.vibrationMmS, restriction: App.restriction, motorOverload: false
      };
      shaftAngularSpeed = pv.rpm > 0 ? (pv.rpm / Math.max(1, spec.rpm0)) * 6.2 : 0;
    } else {
      // Truly idle disconnected state: valve tracks inspection slider, NO fake sensor values
      App.restriction += (App.targetRestriction - App.restriction) * (1 - Math.exp(-dtReal / 0.14));
      visualState.restriction = App.restriction;
    }

    App.state = visualState;
    App.out = {
      source: hasFeed ? 'MEASURED' : (view.isPreview ? 'MODEL ESTIMATE' : 'UNAVAILABLE'),
      flow: view.flowLpm,
      pressure: view.dischargeBar,
      eff: view.eff,
      rpm: view.rpm || 0,
      temp: view.bearingTempC,
      health: view.healthPct,
      power: view.hydPowerKw,
      shaftPower: view.shaftPowerKw,
      npshMarginBar: view.npshMarginBar,
      cavitationRisk: view.isCavitating,
      anomaly: view.anomaly
    };

    if (App.pump) App.pump.update(dtVisual, shaftAngularSpeed);
    if (App.stream) {
      var flowAvailable = view.flowLpm !== null && Number.isFinite(view.flowLpm);
      App.stream.update(dtVisual, flowAvailable ? view.flowLpm : 0, view.eff, App.restriction, shaftAngularSpeed, {
        flowAvailable: flowAvailable,
        isCavitating: !!view.isCavitating,
        cutawayActive: !!(App.xray || (App.cutawayPct || 0) > 1)
      });
    }
    if (App.visuals) App.visuals.update(visualState, dtVisual);
    if (window.PumpAudio) {
      if (window.PumpAudio.setPaused) window.PumpAudio.setPaused(!!(replayRec && dtVisual === 0));
      window.PumpAudio.update(
        view.rpm && spec.rpm0 ? view.rpm / spec.rpm0 : 0,
        App.restriction, view.rpm || 0, view.bearingTempC || 25,
        { isCavitating: !!view.isCavitating, pumpType: App.pumpType }
      );
    }

    App.syncMotorControl();

    uiAcc += dtReal;
    if (uiAcc > 0.12) {
      uiAcc = 0;
      renderTelemetryPanel(view);
      renderSourceCard();
      var speedForCurve = (view.rpm !== null && Number.isFinite(view.rpm) && spec.rpm0) ? (view.rpm / spec.rpm0) : null;
      var measuredOp = (hasFeed && view.flowLpm !== null && view.dischargeBar !== null)
        ? { flowLpm: view.flowLpm, headBar: view.dischargeBar } : null;
      renderHqCurve(speedForCurve, App.restriction, measuredOp, !!view.isCavitating);
      renderLiveTrends();
    }

    App.renderer.render(App.scene, App.camera);

    // Remove loading overlay from DOM strictly after the first successfully rendered frame
    if (!firstFrameDone) {
      firstFrameDone = true;
      if (el.boot && el.boot.parentNode) el.boot.parentNode.removeChild(el.boot);
    }
  }

  App.startLoop = function () {
    if (App.rafId !== null) return;
    lastFrameMs = performance.now();
    App.rafId = requestAnimationFrame(frame);
  };
  App.frame = frame;
  App.startLoop();

  window.addEventListener('beforeunload', function () {
    if (externalEventSource) externalEventSource.close();
    if (window.PumpAudio && window.PumpAudio.dispose) window.PumpAudio.dispose();
  });
})();
