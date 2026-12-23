/* Multi-pump Fleet Monitor: drives 6 independent PumpEngine instances over
   synchronized synthetic telemetry streams and ranks assets by urgency + RUL. */
(function () {
  'use strict';

  var FLEET_SPEC = [
    { id: 'PUMP-A1', type: 'centrifugal', scenario: 'bearing_wear', opts: { seed: 42, faultType: 'bearing_wear', faultStart: 150, sensorDropouts: true } },
    { id: 'PUMP-B2', type: 'piston',      scenario: 'motor_overload', opts: { seed: 17, faultType: 'motor_overload', faultStart: 150, faultDuration: 150, sensorDropouts: true } },
    { id: 'PUMP-C3', type: 'centrifugal', scenario: 'impeller_degradation', opts: { seed: 23, faultType: 'impeller_degradation', faultStart: 150, faultDuration: 150, sensorDropouts: true } },
    { id: 'PUMP-D4', type: 'gear',        scenario: 'suction_starved', opts: { seed: 31, faultType: 'suction_starved', faultStart: 150, faultDuration: 150, sensorDropouts: true } },
    { id: 'PUMP-E5', type: 'gear',        scenario: 'sensor_fault', opts: { seed: 7, faultType: 'none', faultStart: 999999, sensorDropouts: true } },
    { id: 'PUMP-F6', type: 'piston',      scenario: 'healthy', opts: { seed: 8, faultType: 'none', faultStart: 999999, sensorDropouts: false } }
  ];

  var URG_RANK = { immediate: 4, urgent: 3, schedule: 2, monitor: 1, normal: 0 };

  var fleet = FLEET_SPEC.map(function (spec) {
    var run = window.TelemetrySim.simulate(spec.opts);
    var eng = window.PumpEngine.create();
    var results = run.records.map(function (r) { return eng.step(r); });
    return { id: spec.id, type: spec.type, scenario: spec.scenario, run: run, results: results };
  });

  var idx = 180;
  var playing = false;
  var timer = null;

  var scrub = document.getElementById('fleetScrub');
  var clock = document.getElementById('fleetClock');
  var btnPlay = document.getElementById('fleetPlay');
  var typeFilter = document.getElementById('fleetTypeFilter');
  var urgFilter = document.getElementById('fleetUrgFilter');
  var grid = document.getElementById('fleetGrid');
  var kpis = document.getElementById('fleetKpis');

  function esc(v) {
    return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) {
      return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c];
    });
  }

  function buildSpark(asset) {
    var start = Math.max(0, idx - 80);
    var pts = [];
    var denom = Math.max(1, idx - start);
    for (var i = start; i <= idx; i++) {
      var res = asset.results[i];
      var mv = res && res.detection ? (res.detection.multivariateScore || 0) : 0;
      var x = ((i - start) / denom) * 200;
      var y = 44 - Math.min(1, mv) * 38;
      pts.push(x.toFixed(1) + ',' + y.toFixed(1));
    }
    var cur = asset.results[idx];
    var urg = cur ? (cur.urgency || 'normal') : 'normal';
    var stroke = (urg === 'immediate' || urg === 'urgent') ? '#e0492c' : (urg === 'schedule' || urg === 'monitor') ? '#e0a02a' : '#35c07a';
    return '<svg class="spark" viewBox="0 0 200 48" preserveAspectRatio="none">' +
      '<polyline fill="none" stroke="' + stroke + '" stroke-width="1.8" points="' + pts.join(' ') + '"/></svg>';
  }

  function render() {
    if (scrub) scrub.value = idx;
    var sampleTs = fleet[0].run.records[idx] ? fleet[0].run.records[idx].timestamp.slice(11, 16) : '--:--';
    if (clock) clock.textContent = sampleTs + ' · sample ' + idx + ' / ' + (window.TelemetrySim.STEPS - 1);

    var ranked = fleet.map(function (a) {
      var res = a.results[idx];
      var rec = a.run.records[idx];
      return { asset: a, res: res, rec: rec, score: URG_RANK[res.urgency || 'normal'] || 0, rulLo: res.rul && res.rul.lowerHours !== null ? res.rul.lowerHours : 999 };
    }).sort(function (a, b) {
      return (b.score - a.score) || (a.rulLo - b.rulLo);
    });

    var immediate = 0, warning = 0, qualityIssues = 0, lowestRul = null;
    ranked.forEach(function (item) {
      if (item.score >= 3) immediate++;
      else if (item.score >= 1) warning++;
      if (item.res.stage === 'data-quality') qualityIssues++;
      if (item.res.rul && item.res.rul.overall !== null && (lowestRul === null || item.res.rul.overall < lowestRul)) {
        lowestRul = item.res.rul.overall;
      }
    });

    if (kpis) {
      kpis.innerHTML =
        '<div class="kpi"><span>Total assets</span><b>' + fleet.length + '</b></div>' +
        '<div class="kpi ' + (immediate ? 'bad' : 'ok') + '"><span>Urgent / Immediate</span><b>' + immediate + '</b></div>' +
        '<div class="kpi ' + (warning ? 'warn' : 'ok') + '"><span>Monitor / Schedule</span><b>' + warning + '</b></div>' +
        '<div class="kpi"><span>Quality rejects (now)</span><b>' + qualityIssues + '</b></div>' +
        '<div class="kpi"><span>Lowest RUL</span><b>' + (lowestRul !== null ? lowestRul.toFixed(1) + ' h' : '—') + '</b></div>';
    }

    if (grid) {
      var tf = typeFilter ? typeFilter.value : 'all';
      var uf = urgFilter ? urgFilter.value : 'all';
      var visible = ranked.filter(function (item) {
        if (tf !== 'all' && item.asset.type !== tf) return false;
        if (uf === 'urgent_plus' && item.score < 3) return false;
        if (uf === 'warning_plus' && item.score < 1) return false;
        if (uf === 'normal' && item.score > 0) return false;
        return true;
      });
      grid.innerHTML = visible.map(function (item) {
        var a = item.asset, res = item.res, rec = item.rec;
        var urg = res.urgency || 'normal';
        var top = res.diagnosis && res.diagnosis[0] ? res.diagnosis[0] : null;
        var health = res.graph && res.graph.pump_assembly ? Math.round(res.graph.pump_assembly.condition * 100) : 100;
        var rulTxt = res.rul && res.rul.overall !== null
          ? res.rul.overall.toFixed(1) + ' h' : '—';
        var qTxt = res.quality && res.quality.flags ? res.quality.flags.join(', ') : 'ok';
        var link = 'index.html?twin=1&source=upload&type=' + encodeURIComponent(a.type) + '&rate=0.5&start=' + idx;
        return '<article class="card ' + esc(urg) + '">' +
          '<div class="card-head"><div><b>' + esc(a.id) + '</b> <small>· ' + esc(a.type) + ' (' + esc(a.scenario.replace(/_/g, ' ')) + ')</small></div>' +
          '<span class="pill ' + esc(urg) + '">' + esc(urg) + '</span></div>' +
          buildSpark(a) +
          '<div class="metrics">' +
            '<div class="m"><span>Health</span><b>' + health + '%</b></div>' +
            '<div class="m"><span>RUL</span><b>' + esc(rulTxt) + '</b></div>' +
            '<div class="m"><span>Vib</span><b>' + (typeof rec.vibration_mms === 'number' ? rec.vibration_mms.toFixed(2) : '—') + '</b></div>' +
          '</div>' +
          '<div class="diag-line">' + esc(top ? (top.label + ' (' + Math.round(top.confidence * 100) + '% match*)') : res.summary) + '</div>' +
          '<div class="card-foot"><span class="mono">Quality: ' + esc(qTxt) + '</span><a class="link" data-launch-asset="' + esc(a.id) + '" href="' + link + '">Open 3D Twin ↗</a></div>' +
        '</article>';
      }).join('') || '<p class="mono" style="grid-column:1/-1;text-align:center;padding:24px">No assets match the active filters.</p>';
    }
  }

  function stop() {
    playing = false;
    if (timer) { clearInterval(timer); timer = null; }
    if (btnPlay) btnPlay.textContent = '▶ Play Fleet';
  }
  function start() {
    playing = true;
    if (btnPlay) btnPlay.textContent = '❚❚ Pause Fleet';
    timer = setInterval(function () {
      idx = (idx + 1) % window.TelemetrySim.STEPS;
      render();
    }, 500);
  }

  if (btnPlay) btnPlay.addEventListener('click', function () { if (playing) stop(); else start(); });
  if (scrub) scrub.addEventListener('input', function () { stop(); idx = parseInt(scrub.value, 10) || 0; render(); });
  if (typeFilter) typeFilter.addEventListener('change', render);
  if (urgFilter) urgFilter.addEventListener('change', render);
  if (grid) grid.addEventListener('click', function (ev) {
    var link = ev.target && ev.target.closest ? ev.target.closest('[data-launch-asset]') : null;
    if (!link) return;
    var assetId = link.getAttribute('data-launch-asset');
    var asset = fleet.filter(function (f) { return f.id === assetId; })[0];
    if (!asset) return;
    try {
      var tagged = asset.run.records.map(function (r) {
        return Object.assign({}, r, { asset_id: asset.id, pump_type: asset.type, provenance: 'DATASET REPLAY', scenario_label: asset.scenario });
      });
      localStorage.setItem('pumptwin.customTelemetry', JSON.stringify(tagged));
    } catch (_) {}
  });

  window.__fleet = { fleet: fleet, render: render, setIndex: function (n) { idx = Math.max(0, Math.min(window.TelemetrySim.STEPS - 1, n)); render(); } };
  render();
})();

