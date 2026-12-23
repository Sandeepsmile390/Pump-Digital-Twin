/* Pure SVG chart builders for H-Q / PD pump curves and bounded 60s trend sparklines.
   Works identically in browser and Node so SVG output is unit-testable without DOM. */
(function (root, factory) {
  'use strict';
  var api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.PumpCharts = api;
})(typeof window !== 'undefined' ? window : this, function () {
  'use strict';

  function esc(v) {
    return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) {
      return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c];
    });
  }

  function buildHqCurveHtml(data) {
    if (!data || data.status === 'unavailable' || !Array.isArray(data.curve) || !data.curve.length) {
      return '<div class="hq-empty">' + esc((data && data.note) || 'Curve unavailable') + '</div>';
    }
    var W = 240, H = 98, padL = 24, padB = 16, padR = 8, padT = 8;
    var pw = W - padL - padR, ph = H - padT - padB;
    var qMax = Math.max(1, Number(data.qMax) || 1);
    var hMax = Math.max(1, Number(data.hMax) || 1);
    function sx(q) { return padL + Math.min(1, Math.max(0, q / qMax)) * pw; }
    function sy(h) { return padT + ph - Math.min(1, Math.max(0, h / hMax)) * ph; }
    var pumpPts = data.curve.map(function (p) { return sx(p.q).toFixed(1) + ',' + sy(p.h).toFixed(1); }).join(' ');
    var sysPts = (data.systemCurve || []).map(function (p) { return sx(p.q).toFixed(1) + ',' + sy(p.h).toFixed(1); }).join(' ');
    var opColor = data.status === 'dead_head' ? '#e0492c' : data.status === 'cavitation' ? '#e0a02a' : '#ff6b35';
    var kindLabel = data.curveType === 'positive_displacement' ? 'PD Q–P' : 'H–Q';
    return '<svg viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="' + kindLabel + ' pump curve">' +
      '<line x1="' + padL + '" y1="' + padT + '" x2="' + padL + '" y2="' + (H - padB) + '" stroke="#303841" stroke-width="1"/>' +
      '<line x1="' + padL + '" y1="' + (H - padB) + '" x2="' + (W - padR) + '" y2="' + (H - padB) + '" stroke="#303841" stroke-width="1"/>' +
      '<polyline fill="none" stroke="#5ee7ff" stroke-width="1.6" points="' + pumpPts + '"/>' +
      '<polyline fill="none" stroke="#7d878f" stroke-width="1.2" stroke-dasharray="3,2" points="' + sysPts + '"/>' +
      (data.bep ? '<circle cx="' + sx(data.bep.q).toFixed(1) + '" cy="' + sy(data.bep.h).toFixed(1) + '" r="3" fill="#35c07a"/>' : '') +
      (data.op ? '<circle cx="' + sx(data.op.q).toFixed(1) + '" cy="' + sy(data.op.h).toFixed(1) + '" r="4.4" fill="#0b0d10" stroke="' + opColor + '" stroke-width="2"/>' : '') +
      '<text x="3" y="' + (padT + 6) + '" fill="#7d878f" font-size="8">' + hMax.toFixed(0) + '</text>' +
      '<text x="3" y="' + (H - padB) + '" fill="#7d878f" font-size="8">bar</text>' +
      '<text x="' + (W - padR) + '" y="' + (H - 3) + '" fill="#7d878f" font-size="8" text-anchor="end">' + qMax.toFixed(0) + ' L/m</text>' +
      '</svg>' +
      '<div class="hq-meta"><span><b style="color:#5ee7ff">—</b> ' + kindLabel + ' (' + esc(data.opSource || 'model') + ')</span>' +
      '<span><b style="color:' + opColor + '">●</b> ' + (data.op ? data.op.q.toFixed(0) + ' L/m · ' + data.op.h.toFixed(1) + ' bar' : '—') + '</span></div>';
  }

  function buildSparkSvg(series, color, maxVal, unit) {
    var arr = Array.isArray(series) ? series : [];
    var vals = arr.filter(function (v) { return typeof v === 'number' && Number.isFinite(v); });
    if (!vals.length) return '<div class="trend-empty">Unavailable</div>';
    var hi = Math.max(maxVal || 1, Math.max.apply(null, vals));
    var W = 120, H = 26, pad = 2;
    var pts = arr.map(function (v, idx) {
      if (typeof v !== 'number' || !Number.isFinite(v)) return null;
      var x = pad + (idx / Math.max(1, arr.length - 1)) * (W - pad * 2);
      var y = H - pad - Math.min(1, Math.max(0, v / hi)) * (H - pad * 2);
      return x.toFixed(1) + ',' + y.toFixed(1);
    }).filter(Boolean).join(' ');
    var last = vals[vals.length - 1];
    return '<svg viewBox="0 0 ' + W + ' ' + H + '"><polyline fill="none" stroke="' + esc(color) + '" stroke-width="1.5" points="' + pts + '"/></svg>' +
      '<b>' + last.toFixed(1) + ' ' + esc(unit) + '</b>';
  }

  function buildLiveTrendsHtml(trendBuffer) {
    if (!Array.isArray(trendBuffer) || !trendBuffer.length) {
      return '<p class="trend-empty">No trend samples yet (waiting for feed).</p>';
    }
    return '<div class="lt-row"><span>Flow</span>' + buildSparkSvg(trendBuffer.map(function (p) { return p.flowLpm; }), '#45baff', 70, 'L/m') + '</div>' +
      '<div class="lt-row"><span>Discharge</span>' + buildSparkSvg(trendBuffer.map(function (p) { return p.discBar; }), '#ff6b35', 8, 'bar') + '</div>' +
      '<div class="lt-row"><span>Bearing T</span>' + buildSparkSvg(trendBuffer.map(function (p) { return p.bearingTempC; }), '#eab308', 120, '°C') + '</div>' +
      '<div class="lt-row"><span>Health</span>' + buildSparkSvg(trendBuffer.map(function (p) { return p.healthPct; }), '#35c07a', 100, '%') + '</div>';
  }

  return {
    buildHqCurveHtml: buildHqCurveHtml,
    buildSparkSvg: buildSparkSvg,
    buildLiveTrendsHtml: buildLiveTrendsHtml
  };
});

