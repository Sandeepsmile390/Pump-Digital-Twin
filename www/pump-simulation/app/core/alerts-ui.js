/* Real-time small alert popup toasts + Telegram bot settings & delivery log UI.
   Deduplicates repeated signatures with cooldowns so 1 Hz live feeds never spam. */
(function () {
  'use strict';

  var isHttp = !!(window.location && /^https?:/.test(window.location.protocol));
  var toastStack = document.getElementById('alertToasts');
  var btnAlerts = document.getElementById('btnAlerts');
  var alertBadge = document.getElementById('alertUnreadBadge');
  var dialog = document.getElementById('alertsDialog');
  var chkPopups = document.getElementById('chkPopupAlerts');
  var chkTg = document.getElementById('chkTgEnabled');
  var inpToken = document.getElementById('inpTgToken');
  var inpChat = document.getElementById('inpTgChat');
  var inpCooldown = document.getElementById('inpTgCooldown');
  var tokenHint = document.getElementById('tgTokenState');
  var statusLine = document.getElementById('tgStatusLine');
  var recentEl = document.getElementById('alertsRecentList');
  var btnSave = document.getElementById('btnSaveTg');
  var btnTest = document.getElementById('btnTestTg');

  var POPUP_PREF_KEY = 'pumptwin.popupAlertsEnabled';
  var TOAST_COOLDOWN_MS = 12000;
  var MAX_VISIBLE_TOASTS = 2;
  var toastCooldowns = {};
  var unread = 0;
  var tgStatus = { enabled: false, ready: false, hasToken: false, recentAlerts: [] };

  function esc(v) {
    return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) {
      return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c];
    });
  }

  function popupsEnabled() {
    try { return localStorage.getItem(POPUP_PREF_KEY) !== '0'; } catch (_) { return true; }
  }
  function setPopupsEnabled(on) {
    try { localStorage.setItem(POPUP_PREF_KEY, on ? '1' : '0'); } catch (_) {}
  }

  function updateBadge() {
    if (!alertBadge) return;
    if (unread > 0) {
      alertBadge.hidden = false;
      alertBadge.textContent = unread > 9 ? '9+' : String(unread);
    } else {
      alertBadge.hidden = true;
    }
  }

  function paintTgStatus(st) {
    if (!st) return;
    tgStatus = st;
    if (chkTg) chkTg.checked = !!st.enabled;
    if (inpCooldown && st.cooldownSec) inpCooldown.value = String(st.cooldownSec);
    if (tokenHint) {
      tokenHint.textContent = st.hasToken
        ? ('Saved ✓ (' + (st.tokenSource || 'server') + ') — leave blank to keep')
        : 'Not set yet';
    }
    if (statusLine) {
      statusLine.textContent = st.ready
        ? ('Telegram READY · sent ' + (st.sentCount || 0) + (st.failedCount ? ' · failed ' + st.failedCount : '') + ' · cooldown ' + st.cooldownSec + 's')
        : (st.enabled ? 'Telegram enabled, waiting for bot token & chat ID' : 'Telegram auto-send is OFF') +
          (st.lastError ? ' · ' + st.lastError : '');
    }
    if (recentEl) {
      var list = st.recentAlerts || [];
      recentEl.innerHTML = list.length
        ? list.map(function (a) {
            return '<div class="al-row">' +
              '<div class="al-head"><span class="al-sev ' + esc(String(a.severity || '').toLowerCase()) + '">' + esc(a.severity) + '</span>' +
              '<b>' + esc(a.title) + '</b><small>' + esc(String(a.at || '').slice(11, 19)) + '</small></div>' +
              (a.prediction ? '<div class="al-meta">Prediction: ' + esc(a.prediction) + '</div>' : '') +
              (a.suggestion ? '<div class="al-meta">Suggestion: ' + esc(a.suggestion) + '</div>' : '') +
              '<div class="al-meta">Telegram: ' + esc(a.telegramStatus || (a.telegramSent ? 'sent' : 'off')) + '</div>' +
              '</div>';
          }).join('')
        : '<p class="muted">No alerts triggered yet.</p>';
    }
  }

  async function refreshStatus() {
    if (!isHttp) return null;
    try {
      var r = await fetch('/api/alerts/status');
      if (!r.ok) return null;
      var st = await r.json();
      paintTgStatus(st);
      return st;
    } catch (_) { return null; }
  }

  function severityIcon(kind) {
    if (kind === 'crit') {
      return '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3.5L2.8 19.5h18.4L12 3.5Z"/><path d="M12 9.5v4.5m0 3h.01"/></svg>';
    }
    if (kind === 'fault') {
      return '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 8v5m0 3.2h.01"/></svg>';
    }
    return '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M13 2L4.5 13H11l-1 9 8.5-11H12l1-9Z"/></svg>';
  }

  function showToast(alert, tgBadgeText) {
    if (!toastStack || !popupsEnabled()) return;
    var rawSev = String(alert.severity || 'warning').toLowerCase();
    var kind = (rawSev === 'critical' || rawSev === 'tripped' || rawSev === 'severe') ? 'crit'
      : (rawSev === 'fault' || rawSev === 'moderate') ? 'fault' : 'warn';
    var metricChips = alert.metrics
      ? String(alert.metrics).split(/\s*·\s*/).filter(Boolean).slice(0, 4).map(function (m) {
          return '<span class="at-chip">' + esc(m) + '</span>';
        }).join('')
      : '';
    var tgOn = tgBadgeText && /TG sent|TG sending/i.test(tgBadgeText);
    var node = document.createElement('div');
    node.className = 'alert-toast ' + kind;
    node.setAttribute('role', 'alert');
    node.setAttribute('data-alert-signature', String(alert.signature || alert.title || 'anomaly'));
    node.setAttribute('data-repeat-count', '1');
    node.innerHTML =
      '<div class="at-head">' +
        '<span class="at-icon">' + severityIcon(kind) + '</span>' +
        '<span class="at-sev">' + esc(String(alert.severity || 'ALERT').toUpperCase()) + '</span>' +
        '<span class="at-repeat" hidden aria-label="Repeated alert">×1</span>' +
        '<span class="at-tg' + (tgOn ? ' active' : '') + '"><i class="at-tg-dot"></i>' + esc(tgBadgeText || 'Popup') + '</span>' +
        '<button type="button" class="at-close" aria-label="Dismiss alert">×</button>' +
      '</div>' +
      '<strong class="at-title">' + esc(alert.title || 'Anomaly detected') + '</strong>' +
      (metricChips ? '<div class="at-chips">' + metricChips + '</div>' : '') +
      ((alert.prediction || alert.suggestion)
        ? '<div class="at-details">' +
            (alert.prediction ? '<div class="at-kv"><span>Prediction</span><b>' + esc(alert.prediction) + '</b></div>' : '') +
            (alert.suggestion ? '<div class="at-kv"><span>Action</span><b>' + esc(alert.suggestion) + '</b></div>' : '') +
          '</div>'
        : '') +
      '<div class="at-foot">' +
        '<span class="at-prov">' + esc(alert.provenance || '') + '</span>' +
        '<button type="button" class="at-open-analysis">Inspect →</button>' +
      '</div>' +
      '<div class="at-progress" aria-hidden="true"><i></i></div>';

    var dismissed = false;
    var remaining = 7500;
    var startedAt = Date.now();
    var timer = null;
    var hovered = false;
    function dismiss() {
      if (dismissed) return;
      dismissed = true;
      if (timer) clearTimeout(timer);
      node.classList.add('leaving');
      setTimeout(function () { if (node.parentNode) node.remove(); }, 220);
    }
    function startTimer() {
      if (timer) clearTimeout(timer);
      startedAt = Date.now();
      timer = setTimeout(dismiss, remaining);
    }
    node.addEventListener('mouseenter', function () {
      hovered = true;
      if (timer) clearTimeout(timer);
      remaining = Math.max(1200, remaining - (Date.now() - startedAt));
      node.classList.add('paused');
    });
    node.addEventListener('mouseleave', function () {
      hovered = false;
      node.classList.remove('paused');
      if (!dismissed) startTimer();
    });
    node._mergeRepeat = function () {
      if (dismissed) return;
      var count = Number(node.getAttribute('data-repeat-count') || 1) + 1;
      node.setAttribute('data-repeat-count', String(count));
      var badge = node.querySelector('.at-repeat');
      if (badge) {
        badge.textContent = '×' + count;
        badge.hidden = false;
      }
      var progress = node.querySelector('.at-progress i');
      if (progress) {
        progress.style.animation = 'none';
        void progress.offsetWidth;
        progress.style.animation = '';
      }
      remaining = 7500;
      if (!hovered) startTimer();
    };
    node._discard = function () {
      dismissed = true;
      if (timer) clearTimeout(timer);
      if (node.parentNode) node.remove();
    };

    var closeBtn = node.querySelector('.at-close');
    if (closeBtn) closeBtn.addEventListener('click', function (ev) { ev.stopPropagation(); dismiss(); });
    var openBtn = node.querySelector('.at-open-analysis');
    if (openBtn) openBtn.addEventListener('click', function () {
      document.body.classList.add('twin-mode');
      var btnView = document.getElementById('btnAnalysisView');
      if (btnView) { btnView.classList.add('on'); btnView.setAttribute('aria-pressed', 'true'); }
      dismiss();
    });

    while (toastStack.children.length >= MAX_VISIBLE_TOASTS) {
      var oldest = toastStack.firstChild;
      if (oldest && oldest._discard) oldest._discard();
      else if (oldest) toastStack.removeChild(oldest);
      else break;
    }
    toastStack.appendChild(node);
    startTimer();
    return node;
  }

  function trigger(alert) {
    if (!alert || !alert.title) return;
    var sig = String(alert.signature || alert.title);
    var now = Date.now();
    if (toastCooldowns[sig] && now - toastCooldowns[sig] < TOAST_COOLDOWN_MS) {
      if (toastStack) {
        for (var i = 0; i < toastStack.children.length; i++) {
          var active = toastStack.children[i];
          if (active.getAttribute('data-alert-signature') === sig && active._mergeRepeat) {
            active._mergeRepeat();
            break;
          }
        }
      }
      return;
    }
    toastCooldowns[sig] = now;
    unread++;
    updateBadge();

    var tgTag = tgStatus.ready ? 'TG sending…' : (tgStatus.enabled ? 'TG setup' : 'Popup');
    var toastNode = showToast(alert, tgTag);

    if (isHttp) {
      fetch('/api/alerts/notify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(alert)
      }).then(function (r) { return r.json(); }).then(function (res) {
        if (res && res.status) paintTgStatus(res.status);
        if (toastNode) {
          var badge = toastNode.querySelector('.at-tg');
          if (badge) {
            if (res && res.sent) {
              badge.classList.add('active');
              badge.innerHTML = '<i class="at-tg-dot"></i>TG sent';
            } else if (res && res.reason === 'cooldown') {
              badge.innerHTML = '<i class="at-tg-dot"></i>TG cooldown';
            } else if (res && res.reason === 'disabled') {
              badge.innerHTML = '<i class="at-tg-dot"></i>Popup';
            } else if (res && !res.ok) {
              badge.innerHTML = '<i class="at-tg-dot"></i>TG failed';
            }
          }
        }
      }).catch(function () {});
    }
  }

  if (chkPopups) {
    chkPopups.checked = popupsEnabled();
    chkPopups.addEventListener('change', function () { setPopupsEnabled(chkPopups.checked); });
  }
  if (btnAlerts && dialog) {
    btnAlerts.addEventListener('click', function () {
      unread = 0;
      updateBadge();
      if (!dialog.open) dialog.showModal();
      refreshStatus();
    });
  }
  if (btnSave) {
    btnSave.addEventListener('click', async function () {
      if (!isHttp) return;
      var payload = {
        enabled: !!(chkTg && chkTg.checked),
        chatId: inpChat ? inpChat.value.trim() : '',
        cooldownSec: inpCooldown ? Number(inpCooldown.value) : 30
      };
      if (inpToken && inpToken.value.trim()) payload.botToken = inpToken.value.trim();
      try {
        var data = await (await fetch('/api/alerts/config', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload)
        })).json();
        if (inpToken) inpToken.value = '';
        if (data && data.status) paintTgStatus(data.status);
      } catch (_) {}
    });
  }
  if (btnTest) {
    btnTest.addEventListener('click', async function () {
      if (!isHttp) return;
      if (statusLine) statusLine.textContent = 'Sending test message to Telegram…';
      var payload = {
        enabled: !!(chkTg && chkTg.checked),
        chatId: inpChat ? inpChat.value.trim() : undefined,
        cooldownSec: inpCooldown ? Number(inpCooldown.value) : 30
      };
      if (inpToken && inpToken.value.trim()) payload.botToken = inpToken.value.trim();
      try {
        var res = await fetch('/api/alerts/test', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload)
        });
        var data = await res.json();
        if (inpToken && data.ok) inpToken.value = '';
        if (data && data.status) paintTgStatus(data.status);
        if (statusLine) {
          statusLine.textContent = data.ok
            ? 'Test message SENT to Telegram! Check your chat.'
            : ('Telegram test failed: ' + (data.error || 'Unknown error'));
        }
      } catch (err) {
        if (statusLine) statusLine.textContent = 'Test error: ' + err.message;
      }
    });
  }

  window.PumpAlerts = {
    trigger: trigger,
    showToast: showToast,
    refreshStatus: refreshStatus,
    getStatus: function () { return tgStatus; }
  };

  if (isHttp) refreshStatus();
})();

