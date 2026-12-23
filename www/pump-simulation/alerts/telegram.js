'use strict';
/* Server-side Telegram anomaly alert dispatcher with cooldown deduplication.
   Never leaks the bot token to browser responses. Zero external npm dependencies.
   Uses IPv4 HTTPS by default to avoid IPv6 ECONNRESET on networks with flaky v6 routes. */

const https = require('https');

function postJsonIpv4(urlStr, payload, timeoutMs) {
  return new Promise((resolve, reject) => {
    const u = new URL(urlStr);
    const body = JSON.stringify(payload);
    const req = https.request({
      hostname: u.hostname,
      port: u.port || 443,
      path: u.pathname + u.search,
      method: 'POST',
      family: 4,
      timeout: timeoutMs || 8000,
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(body)
      }
    }, res => {
      let raw = '';
      res.on('data', chunk => { raw += chunk; });
      res.on('end', () => {
        resolve({
          ok: res.statusCode >= 200 && res.statusCode < 300,
          status: res.statusCode,
          json: () => Promise.resolve().then(() => JSON.parse(raw || '{}')).catch(() => ({}))
        });
      });
    });
    req.on('timeout', () => { req.destroy(new Error('Telegram request timed out')); });
    req.on('error', reject);
    req.write(body);
    req.end();
  });
}

function createTelegramService(opts) {
  opts = opts || {};
  const dbStore = opts.dbStore || null;
  const fetchFn = opts.fetchFn || null;

  const cooldownMap = new Map(); // signature -> lastSentMs
  const recentAlerts = [];
  const MAX_RECENT = 30;
  let sentCount = 0;
  let failedCount = 0;
  let lastSentAt = null;
  let lastError = null;

  function readConfig() {
    const envEnabled = String(process.env.TELEGRAM_ENABLED || '').toLowerCase() === 'true';
    const envToken = (process.env.TELEGRAM_BOT_TOKEN || '').trim();
    const envChat = (process.env.TELEGRAM_CHAT_ID || '').trim();
    const envCooldown = Number(process.env.TELEGRAM_COOLDOWN_SECONDS);

    const dbEnabledRaw = dbStore && dbStore.getSetting ? dbStore.getSetting('tg_enabled', null) : null;
    const dbToken = dbStore && dbStore.getSetting ? (dbStore.getSetting('tg_bot_token', '') || '').trim() : '';
    const dbChat = dbStore && dbStore.getSetting ? (dbStore.getSetting('tg_chat_id', '') || '').trim() : '';
    const dbCooldown = dbStore && dbStore.getSetting ? Number(dbStore.getSetting('tg_cooldown_sec', '')) : NaN;

    const enabled = dbEnabledRaw !== null ? dbEnabledRaw === '1' : envEnabled;
    const botToken = dbToken || envToken;
    const chatId = dbChat || envChat;
    const cooldownSec = Number.isFinite(dbCooldown) && dbCooldown >= 5
      ? Math.min(600, Math.floor(dbCooldown))
      : (Number.isFinite(envCooldown) && envCooldown >= 5 ? Math.min(600, Math.floor(envCooldown)) : 30);

    return { enabled, botToken, chatId, cooldownSec, source: dbToken ? 'ui' : (envToken ? 'env' : 'none') };
  }

  function getStatus() {
    const cfg = readConfig();
    return {
      enabled: cfg.enabled,
      hasToken: !!cfg.botToken,
      chatId: cfg.chatId ? (cfg.chatId.length > 4 ? '…' + cfg.chatId.slice(-4) : cfg.chatId) : '',
      chatIdConfigured: !!cfg.chatId,
      cooldownSec: cfg.cooldownSec,
      tokenSource: cfg.source,
      ready: !!(cfg.enabled && cfg.botToken && cfg.chatId),
      sentCount,
      failedCount,
      lastSentAt,
      lastError,
      recentAlerts: recentAlerts.slice(0, 15)
    };
  }

  function saveConfig(input) {
    input = input || {};
    if (!dbStore || !dbStore.setSetting) return getStatus();
    if (input.enabled !== undefined) dbStore.setSetting('tg_enabled', input.enabled ? '1' : '0');
    if (typeof input.botToken === 'string' && input.botToken.trim()) {
      dbStore.setSetting('tg_bot_token', input.botToken.trim());
    } else if (input.clearToken === true) {
      dbStore.setSetting('tg_bot_token', '');
    }
    if (typeof input.chatId === 'string') {
      dbStore.setSetting('tg_chat_id', input.chatId.trim());
    }
    if (input.cooldownSec !== undefined && Number.isFinite(Number(input.cooldownSec))) {
      const clamped = Math.max(5, Math.min(600, Math.floor(Number(input.cooldownSec))));
      dbStore.setSetting('tg_cooldown_sec', String(clamped));
    }
    if (dbStore.insertAction) {
      dbStore.insertAction({
        actor: 'operator',
        actionType: 'telegram_config_updated',
        target: 'telegram',
        provenance: 'SYSTEM',
        summary: 'Telegram alerts ' + (readConfig().enabled ? 'enabled' : 'disabled') + ' (cooldown ' + readConfig().cooldownSec + 's)',
        force: true
      });
    }
    return getStatus();
  }

  function formatMessage(alert) {
    const sev = String(alert.severity || 'WARN').toUpperCase();
    const icon = sev === 'CRITICAL' || sev === 'TRIPPED' || sev === 'SEVERE' ? '🚨'
      : sev === 'FAULT' || sev === 'MODERATE' ? '⚠️' : 'ℹ️';
    const lines = [
      icon + ' PumpTwin Alert [' + sev + ']',
      'Title: ' + String(alert.title || 'Anomaly detected'),
      'Asset: ' + String(alert.assetId || 'SIM-PUMP-01') + ' (' + String(alert.pumpType || 'pump') + ')',
      'Source: ' + String(alert.provenance || 'EXTERNAL SIMULATOR')
    ];
    if (alert.detail) lines.push('Detail: ' + String(alert.detail));
    if (alert.metrics) lines.push('Metrics: ' + String(alert.metrics));
    if (alert.prediction) lines.push('Prediction: ' + String(alert.prediction));
    if (alert.suggestion) lines.push('Suggestion: ' + String(alert.suggestion));
    lines.push('Time: ' + (alert.timestamp || new Date().toISOString()));
    lines.push('Note: Decision-support alert only (simulated/model estimates unless HARDWARE).');
    return lines.join('\n').slice(0, 3800);
  }

  function recordRecent(entry) {
    recentAlerts.unshift(entry);
    if (recentAlerts.length > MAX_RECENT) recentAlerts.pop();
  }

  async function notify(alert, optsNotify) {
    optsNotify = optsNotify || {};
    const cfg = readConfig();
    const signature = String(alert.signature || alert.title || 'anomaly').slice(0, 120);
    const now = Date.now();
    const prev = cooldownMap.get(signature) || 0;
    const isTest = !!optsNotify.force;

    if (!isTest && now - prev < cfg.cooldownSec * 1000) {
      return { ok: true, skipped: true, reason: 'cooldown', retryAfterSec: Math.ceil((cfg.cooldownSec * 1000 - (now - prev)) / 1000) };
    }

    const baseEntry = {
      at: new Date(now).toISOString(),
      signature,
      severity: String(alert.severity || 'warning'),
      title: String(alert.title || 'Anomaly detected'),
      prediction: alert.prediction || null,
      suggestion: alert.suggestion || null,
      provenance: alert.provenance || 'EXTERNAL SIMULATOR',
      telegramSent: false,
      telegramStatus: 'disabled'
    };

    if (!isTest && !cfg.enabled) {
      recordRecent(baseEntry);
      return { ok: true, skipped: true, reason: 'disabled' };
    }
    if (!cfg.botToken || !cfg.chatId) {
      baseEntry.telegramStatus = 'not_configured';
      recordRecent(baseEntry);
      lastError = 'Telegram bot token or chat ID not configured';
      return { ok: false, skipped: true, reason: 'not_configured', error: lastError };
    }
    const url = 'https://api.telegram.org/bot' + cfg.botToken + '/sendMessage';
    const text = formatMessage(alert);
    try {
      const reqPayload = {
        chat_id: cfg.chatId,
        text,
        disable_web_page_preview: true
      };
      const resp = fetchFn
        ? await fetchFn(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(reqPayload),
            signal: typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? AbortSignal.timeout(8000) : undefined
          })
        : await postJsonIpv4(url, reqPayload, 8000);
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok || data.ok === false) {
        const errMsg = data.description || ('Telegram HTTP ' + resp.status);
        failedCount++;
        lastError = String(errMsg).slice(0, 200);
        baseEntry.telegramStatus = 'failed: ' + lastError;
        recordRecent(baseEntry);
        if (dbStore && dbStore.insertAction) {
          dbStore.insertAction({
            actor: 'system', actionType: 'telegram_alert_failed', target: signature,
            provenance: alert.provenance || 'SYSTEM',
            summary: 'Telegram alert failed: ' + lastError
          });
        }
        return { ok: false, error: lastError };
      }
      cooldownMap.set(signature, now);
      sentCount++;
      lastSentAt = baseEntry.at;
      lastError = null;
      baseEntry.telegramSent = true;
      baseEntry.telegramStatus = 'sent';
      recordRecent(baseEntry);
      if (dbStore && dbStore.insertAction) {
        dbStore.insertAction({
          actor: 'system', actionType: 'telegram_alert_sent', target: signature,
          provenance: alert.provenance || 'SYSTEM',
          summary: '[' + String(alert.severity || 'WARN').toUpperCase() + '] ' + baseEntry.title,
          details: { suggestion: alert.suggestion || null, prediction: alert.prediction || null }
        });
      }
      return { ok: true, sent: true, messageId: data.result && data.result.message_id ? data.result.message_id : null };
    } catch (err) {
      failedCount++;
      lastError = String(err.message || 'Network error reaching Telegram API').slice(0, 200);
      baseEntry.telegramStatus = 'failed: ' + lastError;
      recordRecent(baseEntry);
      return { ok: false, error: lastError };
    }
  }

  function evaluateIngestPacket(sourceLabel, telemetry) {
    if (!telemetry || typeof telemetry !== 'object') return null;
    let severity = null;
    let title = null;
    let suggestion = 'Inspect pump readings and verify operating duty.';
    if (telemetry.tripped) {
      severity = 'TRIPPED';
      title = 'Protective trip reported' + (telemetry.trip_reason ? ': ' + telemetry.trip_reason : '');
      suggestion = 'Isolate cause before resetting or restarting.';
    } else if (telemetry.is_cavitating) {
      severity = 'CRITICAL';
      title = 'Cavitation detected (low suction / NPSH margin)';
      suggestion = 'Inspect suction strainer, tank level, and inlet valve.';
    } else if (telemetry.event_tag && ['dead_head', 'bearing_overheat', 'motor_overload', 'impeller_degradation', 'cavitation'].indexOf(telemetry.event_tag) !== -1) {
      severity = telemetry.event_tag === 'dead_head' ? 'CRITICAL' : 'FAULT';
      title = 'Source fault event: ' + String(telemetry.event_tag).replace(/_/g, ' ');
      suggestion = telemetry.event_tag === 'dead_head' ? 'Open discharge valve immediately to restore flow.'
        : telemetry.event_tag === 'bearing_overheat' ? 'Check bearing lubrication, alignment, and vibration spectrum.'
        : telemetry.event_tag === 'motor_overload' ? 'Verify phase current, voltage balance, and cooling.'
        : 'Compare operating point against OEM pump curve.';
    } else if (typeof telemetry.bearing_temp_c === 'number' && telemetry.bearing_temp_c >= 95) {
      severity = telemetry.bearing_temp_c >= 115 ? 'CRITICAL' : 'WARNING';
      title = 'High bearing temperature (' + telemetry.bearing_temp_c.toFixed(1) + ' °C)';
      suggestion = 'Check bearing lubrication and load immediately.';
    } else if (typeof telemetry.vibration_mms === 'number' && telemetry.vibration_mms >= 8.5) {
      severity = telemetry.vibration_mms >= 12 ? 'CRITICAL' : 'WARNING';
      title = 'Elevated broadband vibration (' + telemetry.vibration_mms.toFixed(2) + ' mm/s)';
      suggestion = 'Inspect alignment, bearing race wear, and cavitation cues.';
    }
    if (!severity) return null;
    const metrics = [
      telemetry.flow_m3h !== undefined ? 'Q=' + telemetry.flow_m3h + ' m³/h' : null,
      telemetry.discharge_kpa !== undefined ? 'Pd=' + telemetry.discharge_kpa + ' kPa' : null,
      telemetry.suction_kpa !== undefined ? 'Ps=' + telemetry.suction_kpa + ' kPa' : null,
      telemetry.vibration_mms !== undefined ? 'Vib=' + telemetry.vibration_mms + ' mm/s' : null,
      telemetry.bearing_temp_c !== undefined ? 'Brg=' + telemetry.bearing_temp_c + ' °C' : null
    ].filter(Boolean).join(' · ');
    return {
      signature: 'ingest:' + (telemetry.asset_id || 'SIM-PUMP-01') + ':' + (telemetry.event_tag || severity),
      severity,
      title,
      assetId: telemetry.asset_id || 'SIM-PUMP-01',
      pumpType: telemetry.pump_type || 'centrifugal',
      provenance: telemetry.provenance || sourceLabel || 'EXTERNAL SIMULATOR',
      metrics,
      suggestion,
      timestamp: telemetry.timestamp
    };
  }

  return {
    getStatus,
    saveConfig,
    notify,
    evaluateIngestPacket,
    formatMessage
  };
}

module.exports = { createTelegramService };

