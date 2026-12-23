'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const { createStore } = require('./db/store.js');
const { createTelegramService } = require('./alerts/telegram.js');

const ROOT = __dirname;
const HOST = process.env.HOST || '0.0.0.0';

// Zero-dependency .env loader (does not overwrite existing environment vars)
function loadDotEnv(envPath) {
  try {
    if (!fs.existsSync(envPath)) return;
    const raw = fs.readFileSync(envPath, 'utf8');
    raw.split(/\r?\n/).forEach(line => {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) return;
      const eq = trimmed.indexOf('=');
      if (eq <= 0) return;
      const key = trimmed.slice(0, eq).trim();
      let val = trimmed.slice(eq + 1).trim();
      if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
        val = val.slice(1, -1);
      }
      if (!Object.prototype.hasOwnProperty.call(process.env, key)) {
        process.env[key] = val;
      }
    });
  } catch (_) {
    // Ignore unreadable .env; explicit environment variables still work.
  }
}

loadDotEnv(path.join(ROOT, '.env'));

const PORT = Number(process.env.PORT || 4173);
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav'
};

function resolveAiConfig() {
  const apiEnabledFlag = String(process.env.API_ENABLED || '').toLowerCase();
  const explicitlyDisabled = apiEnabledFlag === 'false' || apiEnabledFlag === '0';
  const openAiKey = (process.env.OPENAI_API_KEY || '').trim();
  const genericKey = (process.env.API_KEY || '').trim();
  const endpointRaw = (process.env.API_ENDPOINT || '').trim();
  const fallbackToLocal = String(process.env.FALLBACK_TO_LOCAL || 'true').toLowerCase() !== 'false';
  const timeoutSec = Math.max(3, Math.min(60, Number(process.env.API_TIMEOUT_SECONDS) || 15));

  if (!explicitlyDisabled && endpointRaw && (genericKey || openAiKey)) {
    const cleanBase = endpointRaw.replace(/\/+$/, '');
    const chatUrl = /\/chat\/completions$/i.test(cleanBase)
      ? cleanBase
      : cleanBase + '/chat/completions';
    let host = '';
    try { host = new URL(chatUrl).host; } catch (_) {}
    return {
      available: true,
      protocol: 'openai-compatible',
      provider: (process.env.API_PROVIDER || 'OpenAI Compatible').trim(),
      model: (process.env.API_MODEL || process.env.OPENAI_MODEL || 'gpt-4o-mini').trim(),
      url: chatUrl,
      host: host,
      apiKey: genericKey || openAiKey,
      timeoutMs: timeoutSec * 1000,
      fallbackToLocal: fallbackToLocal
    };
  }

  if (openAiKey) {
    return {
      available: true,
      protocol: 'openai-responses',
      provider: 'OpenAI',
      model: (process.env.OPENAI_MODEL || 'gpt-4.1-mini').trim(),
      url: 'https://api.openai.com/v1/responses',
      host: 'api.openai.com',
      apiKey: openAiKey,
      timeoutMs: timeoutSec * 1000,
      fallbackToLocal: fallbackToLocal
    };
  }

  return {
    available: false,
    protocol: 'none',
    provider: (process.env.API_PROVIDER || 'none').trim(),
    model: (process.env.API_MODEL || process.env.OPENAI_MODEL || 'gpt-4.1-mini').trim(),
    url: '',
    host: '',
    apiKey: '',
    timeoutMs: timeoutSec * 1000,
    fallbackToLocal: fallbackToLocal
  };
}

function send(res, code, data) {
  const body = JSON.stringify(data);
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(body);
}

function bodyJson(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', chunk => {
      raw += chunk;
      if (raw.length > 48000) reject(new Error('Request too large'));
    });
    req.on('end', () => {
      try { resolve(JSON.parse(raw || '{}')); } catch (_) { reject(new Error('Invalid JSON')); }
    });
    req.on('error', reject);
  });
}

function safeTelemetry(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Telemetry must be an object');
  const out = {};
  const numeric = ['flow_m3h', 'discharge_kpa', 'suction_kpa', 'vibration_mms', 'bearing_temp_c',
    'motor_temp_c', 'fluid_temp_c', 'motor_current_a', 'voltage_v', 'speed_rpm', 'valve_pct',
    'ambient_temp_c', 'sequence'];
  numeric.forEach(key => {
    if (value[key] !== undefined && value[key] !== null) {
      const n = Number(value[key]);
      if (!Number.isFinite(n)) throw new Error('Invalid telemetry value: ' + key);
      out[key] = n;
    }
  });
  ['schema_version', 'asset_id', 'pump_type', 'operating_mode', 'timestamp',
    'provenance', 'pressure_ref', 'scenario_label', 'event_tag', 'trip_reason'].forEach(key => {
    if (value[key] !== undefined && value[key] !== null) out[key] = String(value[key]).slice(0, 80);
  });
  if (typeof value.is_cavitating === 'boolean') out.is_cavitating = value.is_cavitating;
  if (typeof value.tripped === 'boolean') out.tripped = value.tripped;
  if (value.units && typeof value.units === 'object' && !Array.isArray(value.units)) {
    out.units = {};
    Object.keys(value.units).slice(0, 20).forEach(k => {
      out.units[String(k).slice(0, 32)] = String(value.units[k]).slice(0, 24);
    });
  }
  return out;
}

function parseAdvisoryJson(text) {
  if (typeof text !== 'string') return null;
  let cleaned = text.trim();
  const fence = cleaned.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence) cleaned = fence[1].trim();
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start >= 0 && end > start) cleaned = cleaned.slice(start, end + 1);
  let obj;
  try { obj = JSON.parse(cleaned); } catch (_) { return null; }
  if (!obj || typeof obj !== 'object') return null;
  const toStrings = arr => Array.isArray(arr) ? arr.map(x => String(x)).filter(Boolean).slice(0, 8) : [];
  return {
    assessment: String(obj.assessment || 'Advisory summary').slice(0, 160),
    summary: String(obj.summary || '').slice(0, 1000),
    agreement: obj.agreement ? String(obj.agreement).slice(0, 320) : '',
    evidence: toStrings(obj.evidence),
    actions: toStrings(obj.actions)
  };
}

function buildLocalFallback(telemetry, localResult, reason) {
  const local = localResult || {};
  const top = Array.isArray(local.diagnosis) && local.diagnosis[0] ? local.diagnosis[0] : null;
  const stage = local.stage || 'unknown';
  const evidence = [];
  if (top && Array.isArray(top.evidence)) {
    top.evidence.forEach(e => evidence.push(e.channel + ': ' + e.signal + ' (' + Math.round((e.score || 0) * 100) + '%)'));
  }
  if (local.residuals && local.residuals.npshMarginKpa !== undefined) {
    evidence.push('Estimated NPSH margin: ' + local.residuals.npshMarginKpa + ' kPa');
  }
  if (local.rul && local.rul.overall !== null && local.rul.overall !== undefined) {
    const band = (local.rul.lowerHours !== null && local.rul.upperHours !== null)
      ? ' (80% band ' + local.rul.lowerHours.toFixed(1) + '-' + local.rul.upperHours.toFixed(1) + ' h)' : '';
    evidence.push('Projected RUL: ' + Number(local.rul.overall).toFixed(1) + ' h' + band);
  }
  if (!evidence.length && telemetry.vibration_mms !== undefined) {
    evidence.push('Vibration ' + telemetry.vibration_mms + ' mm/s, bearing ' + telemetry.bearing_temp_c + ' C, flow ' + telemetry.flow_m3h + ' m3/h');
  }
  const actions = top && Array.isArray(top.checks) && top.checks.length
    ? top.checks.slice(0, 4)
    : ['Continue local baseline monitoring and confirm readings manually if operating duty changed.'];
  return {
    assessment: top ? (top.label + ' [' + stage.toUpperCase() + ']') : ('Stage: ' + stage.toUpperCase()),
    summary: 'Remote AI unavailable (' + reason + '). Showing PumpTwin deterministic local advisory for this simulated sample.',
    agreement: 'Local engine only — no remote comparison performed.',
    evidence: evidence,
    actions: actions,
    model: 'local-deterministic',
    source: 'local-fallback',
    fallback: true,
    fallbackReason: reason
  };
}

const SYSTEM_PROMPT =
  'You are a cautious industrial pump maintenance assistant. Treat supplied telemetry as a SIMULATION sample, not certified field data. ' +
  'Keep reasoning minimal and return ONLY compact JSON (<180 words) with keys: ' +
  'assessment (string), summary (string), agreement (string comparing against local_result), ' +
  'evidence (string[], max 4), actions (string[], max 4 inspection checks, never control commands).';

async function callUpstream(cfg, payloadObj) {
  if (cfg.protocol === 'openai-compatible') {
    const reqBody = {
      model: cfg.model,
      temperature: 0.1,
      max_tokens: 2200,
      response_format: { type: 'json_object' },
      messages: [
        { role: 'system', content: SYSTEM_PROMPT },
        { role: 'user', content: JSON.stringify(payloadObj) }
      ]
    };
    let res = await fetch(cfg.url, {
      method: 'POST',
      headers: {
        'Authorization': 'Bearer ' + cfg.apiKey,
        'Content-Type': 'application/json'
      },
      signal: AbortSignal.timeout(cfg.timeoutMs),
      body: JSON.stringify(reqBody)
    });
    // Retry once without response_format if an OpenAI-compatible provider rejects it
    if (res.status === 400) {
      delete reqBody.response_format;
      res = await fetch(cfg.url, {
        method: 'POST',
        headers: {
          'Authorization': 'Bearer ' + cfg.apiKey,
          'Content-Type': 'application/json'
        },
        signal: AbortSignal.timeout(cfg.timeoutMs),
        body: JSON.stringify(reqBody)
      });
    }
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      const msg = (body.error && (body.error.message || body.error)) || ('Provider HTTP ' + res.status);
      const err = new Error(String(msg));
      err.status = res.status;
      throw err;
    }
    const msg = (body.choices && body.choices[0] && body.choices[0].message) || {};
    const text = (msg.content && String(msg.content).trim())
      || (msg.reasoning && String(msg.reasoning).trim())
      || (msg.reasoning_content && String(msg.reasoning_content).trim())
      || '';
    const advisory = parseAdvisoryJson(text);
    if (!advisory) {
      const err = new Error('AI response was not valid advisory JSON.');
      err.status = 502;
      throw err;
    }
    advisory.resolvedModel = body.model || cfg.model;
    return advisory;
  }

  // OpenAI Responses API
  const res = await fetch(cfg.url, {
    method: 'POST',
    headers: {
      'Authorization': 'Bearer ' + cfg.apiKey,
      'Content-Type': 'application/json'
    },
    signal: AbortSignal.timeout(cfg.timeoutMs),
    body: JSON.stringify({
      model: cfg.model,
      instructions: SYSTEM_PROMPT,
      input: JSON.stringify(payloadObj),
      text: {
        format: {
          type: 'json_schema',
          name: 'pump_advisory',
          strict: true,
          schema: {
            type: 'object',
            additionalProperties: false,
            properties: {
              assessment: { type: 'string' },
              summary: { type: 'string' },
              agreement: { type: 'string' },
              evidence: { type: 'array', items: { type: 'string' } },
              actions: { type: 'array', items: { type: 'string' } }
            },
            required: ['assessment', 'summary', 'agreement', 'evidence', 'actions']
          }
        }
      },
      max_output_tokens: 700
    })
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = (body.error && body.error.message) || ('Provider HTTP ' + res.status);
    const err = new Error(String(msg));
    err.status = res.status;
    throw err;
  }
  const text = body.output_text || (body.output || []).flatMap(i => i.content || []).map(c => c.text || '').join('');
  const advisory = parseAdvisoryJson(text);
  if (!advisory) {
    const err = new Error('AI response did not match the expected advisory format.');
    err.status = 502;
    throw err;
  }
  return advisory;
}

const RATE_LIMIT_WINDOW_MS = 60000;
const RATE_LIMIT_MAX = 30;
const rateBuckets = new Map();

function checkRateLimit(req) {
  const ip = (req.socket && req.socket.remoteAddress) || 'local';
  const now = Date.now();
  const hits = (rateBuckets.get(ip) || []).filter(t => now - t < RATE_LIMIT_WINDOW_MS);
  if (hits.length >= RATE_LIMIT_MAX) return false;
  hits.push(now);
  rateBuckets.set(ip, hits);
  return true;
}

function isAllowedOrigin(req) {
  const origin = req.headers.origin;
  if (!origin) return true; // CLI / same-origin non-CORS requests
  try {
    const host = new URL(origin).hostname;
    return host === '127.0.0.1' || host === 'localhost' || host === '::1';
  } catch (_) {
    return false;
  }
}

async function analyze(req, res) {
  if (req.method !== 'POST') return send(res, 405, { error: 'POST required' });
  if (!isAllowedOrigin(req)) return send(res, 403, { error: 'Cross-origin requests are not allowed.' });
  if (!checkRateLimit(req)) return send(res, 429, { error: 'Rate limit exceeded. Wait a minute and retry.' });
  const cfg = resolveAiConfig();
  let input;
  try {
    input = await bodyJson(req);
  } catch (error) {
    return send(res, error.message === 'Request too large' ? 413 : 400, { error: error.message });
  }

  let telemetry;
  try {
    telemetry = safeTelemetry(input.telemetry);
  } catch (error) {
    return send(res, 400, { error: error.message });
  }

  const mode = ['ai', 'hybrid'].includes(input.mode) ? input.mode : 'ai';
  const local = mode === 'hybrid' && input.local_result && typeof input.local_result === 'object'
    ? input.local_result : null;

  if (!cfg.available) {
    if (cfg.fallbackToLocal) {
      return send(res, 200, buildLocalFallback(telemetry, input.local_result, 'no API key configured'));
    }
    return send(res, 503, { error: 'AI is not configured. Set API_KEY/API_ENDPOINT or OPENAI_API_KEY in .env or environment, then restart npm start.' });
  }

  try {
    const compactLocal = local ? {
      stage: local.stage,
      urgency: local.urgency,
      quality: local.quality,
      baseline_ready: local.baseline_ready,
      baseline_progress: local.baseline_progress,
      multivariate_score: local.multivariate_score,
      top_diagnosis: Array.isArray(local.diagnosis) && local.diagnosis[0]
        ? {
            label: local.diagnosis[0].label,
            confidence: local.diagnosis[0].confidence,
            differential: local.diagnosis[0].differential,
            ranking_reason: local.diagnosis[0].ranking_reason
          }
        : null,
      rul: local.rul ? { overall: local.rul.overall, band: [local.rul.lowerHours, local.rul.upperHours], ruling: local.rul.ruling } : null,
      residuals: local.residuals || null,
      what_if: local.what_if_recommended || null,
      what_if_summary: local.what_if_summary || null
    } : null;
    const t0 = Date.now();
    const advisory = await callUpstream(cfg, { mode, telemetry, local_result: compactLocal });
    const resolvedModel = advisory.resolvedModel || cfg.model;
    delete advisory.resolvedModel;
    const resultPayload = {
      ...advisory,
      model: resolvedModel,
      provider: cfg.provider,
      protocol: cfg.protocol,
      source: 'remote-ai',
      fallback: false,
      latencyMs: Date.now() - t0
    };
    if (req._dbStore) {
      req._dbStore.insertAnalysis({
        mode, source: resultPayload.source, model: resolvedModel,
        assessment: resultPayload.assessment, summary: resultPayload.summary,
        agreement: resultPayload.agreement,
        localTop: compactLocal && compactLocal.top_diagnosis ? compactLocal.top_diagnosis.label : null,
        latencyMs: resultPayload.latencyMs, telemetry
      });
    }
    return send(res, 200, resultPayload);
  } catch (error) {
    const reason = error.name === 'TimeoutError' ? 'AI request timed out' : (error.message || 'AI provider request failed');
    if (cfg.fallbackToLocal) {
      const fb = buildLocalFallback(telemetry, input.local_result, reason);
      if (req._dbStore) {
        req._dbStore.insertAnalysis({
          mode, source: fb.source, model: fb.model,
          assessment: fb.assessment, summary: fb.summary, agreement: fb.agreement,
          localTop: input.local_result && Array.isArray(input.local_result.diagnosis) && input.local_result.diagnosis[0]
            ? input.local_result.diagnosis[0].label : null,
          latencyMs: null, telemetry
        });
      }
      return send(res, 200, fb);
    }
    return send(res, error.status === 429 ? 429 : 502, { error: reason });
  }
}

const TelemetrySim = require('./sim/telemetry-sim.js');
const sseClients = new Set();
let latestExternalPacket = null;
const recentExternalBuffer = [];
const MAX_EXTERNAL_BUFFER = 200;
const defaultDbStore = createStore();
const defaultTelegram = createTelegramService({ dbStore: defaultDbStore });
const SCENARIO_OPTS = {
  bearing_wear: { faultType: 'bearing_wear', faultStart: 150, sensorDropouts: true },
  motor_overload: { faultType: 'motor_overload', faultStart: 150, faultDuration: 150, sensorDropouts: true },
  impeller_degradation: { faultType: 'impeller_degradation', faultStart: 150, faultDuration: 150, sensorDropouts: true },
  suction_starved: { faultType: 'suction_starved', faultStart: 150, faultDuration: 150, sensorDropouts: true },
  sensor_fault: { faultType: 'none', faultStart: 999999, sensorDropouts: true },
  healthy: { faultType: 'none', faultStart: 999999, sensorDropouts: false }
};

function handleStream(req, res, url) {
  const scenario = SCENARIO_OPTS[url.searchParams.get('scenario')] ? url.searchParams.get('scenario') : 'bearing_wear';
  const mode = url.searchParams.get('source') === 'external' ? 'external' : 'simulated';
  const intervalMs = Math.max(200, Math.min(5000, Number(url.searchParams.get('intervalMs')) || 1000));
  const startIdx = Math.max(0, Math.min(TelemetrySim.STEPS - 1, Number(url.searchParams.get('start')) || 0));

  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    'Connection': 'keep-alive',
    'X-Content-Type-Options': 'nosniff'
  });
  res.write('retry: 2000\n\n');

  const client = { res, mode };
  sseClients.add(client);
  let timer = null;

  if (mode === 'simulated') {
    const run = TelemetrySim.simulate(Object.assign({ seed: 42 }, SCENARIO_OPTS[scenario]));
    let idx = startIdx;
    const emit = () => {
      if (idx >= run.records.length) {
        res.write('event: end\ndata: ' + JSON.stringify({ scenario, samples: idx }) + '\n\n');
        clearInterval(timer);
        timer = null;
        return;
      }
      const payload = { source: 'SIMULATED (SSE)', scenario, index: idx, record: run.records[idx] };
      res.write('data: ' + JSON.stringify(payload) + '\n\n');
      idx++;
    };
    emit();
    timer = setInterval(emit, intervalMs);
  } else {
    const st = (req._dbStore || defaultDbStore).getStatus();
    res.write('event: ready\ndata: ' + JSON.stringify({
      source: 'EXTERNAL (SSE)',
      dbRecording: st.recordingEnabled,
      bufferedCount: recentExternalBuffer.length,
      hasLatest: !!latestExternalPacket
    }) + '\n\n');
    // Immediately replay the latest buffered packet so late-connecting browsers don't sit idle at "connecting"
    if (latestExternalPacket && url.searchParams.get('replayLatest') !== '0') {
      res.write('data: ' + JSON.stringify(latestExternalPacket) + '\n\n');
    }
  }

  req.on('close', () => {
    if (timer) clearInterval(timer);
    sseClients.delete(client);
  });
}

async function handleIngest(req, res) {
  if (req.method !== 'POST') return send(res, 405, { error: 'POST required' });
  if (!isAllowedOrigin(req)) return send(res, 403, { error: 'Cross-origin requests are not allowed.' });
  let input;
  try { input = await bodyJson(req); } catch (error) { return send(res, 400, { error: error.message }); }
  let telemetry;
  try { telemetry = safeTelemetry(input.record || input); } catch (error) { return send(res, 400, { error: error.message }); }
  const rawRec = input.record || input;
  if (!telemetry.timestamp) telemetry.timestamp = new Date().toISOString();
  if (!telemetry.operating_mode) telemetry.operating_mode = 'normal';
  telemetry.sensor_quality = Array.isArray(rawRec.sensor_quality) ? rawRec.sensor_quality.map(String)
    : (Array.isArray(input.sensor_quality) ? input.sensor_quality.map(String) : ['ok']);
  const sourceLabel = input.source ? String(input.source).slice(0, 48)
    : (telemetry.provenance || 'HARDWARE');
  telemetry.provenance = telemetry.provenance || sourceLabel;
  const packetObj = { source: sourceLabel, record: telemetry };
  latestExternalPacket = packetObj;
  recentExternalBuffer.push(packetObj);
  if (recentExternalBuffer.length > MAX_EXTERNAL_BUFFER) recentExternalBuffer.shift();
  const dbStore = req._dbStore || defaultDbStore;
  const dbResult = dbStore.insertTelemetry(sourceLabel, telemetry);
  const tgSvc = req._tgService || defaultTelegram;
  let alertQueued = false;
  const serverAlert = tgSvc.evaluateIngestPacket(sourceLabel, telemetry);
  if (serverAlert && tgSvc.getStatus().ready) {
    alertQueued = true;
    tgSvc.notify(serverAlert).catch(() => {});
  }
  const msg = 'data: ' + JSON.stringify(Object.assign({}, packetObj, { stored: dbResult.stored, dbId: dbResult.id || null })) + '\n\n';
  let delivered = 0;
  sseClients.forEach(c => {
    if (c.mode === 'external') {
      try { c.res.write(msg); delivered++; } catch (_) {}
    }
  });
  return send(res, 200, {
    ok: true,
    delivered,
    stored: !!dbResult.stored,
    dbRecording: dbStore.isRecordingEnabled(),
    alertQueued,
    bufferSize: recentExternalBuffer.length,
    sequence: telemetry.sequence !== undefined ? telemetry.sequence : null
  });
}

async function handleAlertsApi(req, res, url) {
  const tgSvc = req._tgService || defaultTelegram;
  if (!isAllowedOrigin(req)) return send(res, 403, { error: 'Cross-origin requests are not allowed.' });
  const p = url.pathname;
  if (p === '/api/alerts/status' && req.method === 'GET') {
    return send(res, 200, tgSvc.getStatus());
  }
  if (p === '/api/alerts/config' && req.method === 'POST') {
    let body;
    try { body = await bodyJson(req); } catch (e) { return send(res, 400, { error: e.message }); }
    return send(res, 200, { ok: true, status: tgSvc.saveConfig(body) });
  }
  if (p === '/api/alerts/notify' && req.method === 'POST') {
    let body;
    try { body = await bodyJson(req); } catch (e) { return send(res, 400, { error: e.message }); }
    const result = await tgSvc.notify(body);
    return send(res, result.ok || result.skipped ? 200 : 502, Object.assign({}, result, { status: tgSvc.getStatus() }));
  }
  if (p === '/api/alerts/test' && req.method === 'POST') {
    let body;
    try { body = await bodyJson(req); } catch (_) { body = {}; }
    if (body && (body.botToken || body.chatId !== undefined || body.enabled !== undefined)) {
      tgSvc.saveConfig(body);
    }
    const result = await tgSvc.notify({
      signature: 'test-alert',
      severity: 'INFO',
      title: 'PumpTwin Telegram connection test',
      assetId: 'TEST-ASSET',
      pumpType: 'centrifugal',
      provenance: 'SYSTEM',
      metrics: 'Test packet — no active fault',
      suggestion: 'Telegram alerts are connected and ready.'
    }, { force: true });
    return send(res, result.ok ? 200 : 400, Object.assign({}, result, { status: tgSvc.getStatus() }));
  }
  return send(res, 404, { error: 'Unknown alerts endpoint' });
}

async function handleDbApi(req, res, url) {
  const dbStore = req._dbStore || defaultDbStore;
  if (!isAllowedOrigin(req)) return send(res, 403, { error: 'Cross-origin requests are not allowed.' });
  const p = url.pathname;
  if (p === '/api/db/status' && req.method === 'GET') {
    return send(res, 200, Object.assign(dbStore.getStatus(), {
      sseClients: sseClients.size,
      bufferedCount: recentExternalBuffer.length,
      hasLatestPacket: !!latestExternalPacket,
      latestSource: latestExternalPacket ? latestExternalPacket.source : null,
      latestTimestamp: latestExternalPacket && latestExternalPacket.record ? latestExternalPacket.record.timestamp : null
    }));
  }
  if (p === '/api/db/toggle' && req.method === 'POST') {
    let body;
    try { body = await bodyJson(req); } catch (e) { return send(res, 400, { error: e.message }); }
    const next = dbStore.setRecordingEnabled(!!body.enabled);
    return send(res, 200, Object.assign({ ok: true }, next, dbStore.getStatus()));
  }
  if (p === '/api/db/telemetry' && req.method === 'GET') {
    return send(res, 200, {
      records: dbStore.getTelemetry({
        limit: url.searchParams.get('limit'),
        assetId: url.searchParams.get('assetId'),
        source: url.searchParams.get('source'),
        order: url.searchParams.get('order')
      }),
      recordingEnabled: dbStore.isRecordingEnabled()
    });
  }
  if (p === '/api/db/actions') {
    if (req.method === 'GET') {
      return send(res, 200, {
        actions: dbStore.getActions({
          limit: url.searchParams.get('limit'),
          actionType: url.searchParams.get('actionType')
        })
      });
    }
    if (req.method === 'POST') {
      let body;
      try { body = await bodyJson(req); } catch (e) { return send(res, 400, { error: e.message }); }
      const saved = dbStore.insertAction(body);
      return send(res, 200, Object.assign({ ok: true }, saved));
    }
    return send(res, 405, { error: 'GET or POST required' });
  }
  if (p === '/api/db/analyses' && req.method === 'GET') {
    return send(res, 200, { analyses: dbStore.getAnalyses({ limit: url.searchParams.get('limit') }) });
  }
  if (p === '/api/db/analytics' && req.method === 'GET') {
    return send(res, 200, { analytics: dbStore.getSummaryAnalytics(), status: dbStore.getStatus() });
  }
  if (p === '/api/db/export' && req.method === 'GET') {
    const dump = dbStore.exportAll({ limit: url.searchParams.get('limit') });
    res.writeHead(200, {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Disposition': 'attachment; filename="pumptwin-db-export.json"',
      'Cache-Control': 'no-store'
    });
    return res.end(JSON.stringify(dump, null, 2));
  }
  if (p === '/api/db/clear' && req.method === 'POST') {
    let body;
    try { body = await bodyJson(req); } catch (_) { body = {}; }
    const allowedScopes = ['telemetry', 'actions', 'analyses', 'all'];
    const scope = allowedScopes.includes(body.scope) ? body.scope : 'all';
    const status = dbStore.clear(scope);
    return send(res, 200, { ok: true, scope, status });
  }
  return send(res, 404, { error: 'Unknown DB endpoint' });
}

function createServer(opts) {
  const dbStore = (opts && opts.dbStore) || defaultDbStore;
  const tgSvc = (opts && opts.tgService) || (opts && opts.dbStore ? createTelegramService({ dbStore }) : defaultTelegram);
  return http.createServer((req, res) => {
    req._dbStore = dbStore;
    req._tgService = tgSvc;
    const url = new URL(req.url, 'http://' + HOST + ':' + PORT);
    if (url.pathname === '/api/health') {
      const cfg = resolveAiConfig();
      const dbStatus = dbStore.getStatus();
      const tgStatus = tgSvc.getStatus();
      return send(res, 200, {
        available: cfg.available,
        provider: cfg.provider,
        protocol: cfg.protocol,
        model: cfg.model,
        host: cfg.host,
        fallbackToLocal: cfg.fallbackToLocal,
        sseClients: sseClients.size,
        db: { engine: dbStatus.engine, recordingEnabled: dbStatus.recordingEnabled, counts: dbStatus.counts, supabase: dbStatus.supabase },
        telegram: { enabled: tgStatus.enabled, ready: tgStatus.ready, sentCount: tgStatus.sentCount }
      });
    }
    if (url.pathname === '/api/analyze') return analyze(req, res);
    if (url.pathname === '/api/stream') return handleStream(req, res, url);
    if (url.pathname === '/api/ingest') return handleIngest(req, res);
    if (url.pathname.startsWith('/api/db/')) return handleDbApi(req, res, url);
    if (url.pathname.startsWith('/api/alerts/')) return handleAlertsApi(req, res, url);
    if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, { error: 'Method not allowed' });
    let pathname;
    try { pathname = decodeURIComponent(url.pathname); } catch (_) { res.writeHead(400).end('Bad path'); return; }
    if (pathname === '/') pathname = '/index.html';
    const segments = pathname.split('/').filter(Boolean);
    if (segments.some(seg => seg.startsWith('.'))) { res.writeHead(403).end('Forbidden'); return; }
    const file = path.resolve(ROOT, '.' + pathname);
    if (!file.startsWith(ROOT + path.sep) && file !== ROOT) { res.writeHead(403).end('Forbidden'); return; }
    fs.stat(file, (err, stat) => {
      if (err || !stat.isFile()) { res.writeHead(404).end('Not found'); return; }
      res.writeHead(200, {
        'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream',
        'X-Content-Type-Options': 'nosniff',
        'X-Frame-Options': 'DENY',
        'Referrer-Policy': 'no-referrer'
      });
      if (req.method === 'HEAD') return res.end();
      fs.createReadStream(file).pipe(res);
    });
  });
}

if (require.main === module) {
  createServer().listen(PORT, HOST, () => {
    const cfg = resolveAiConfig();
    console.log('PumpTwin available at http://' + HOST + ':' + PORT +
      ' (AI: ' + (cfg.available ? cfg.protocol + ' / ' + cfg.model : 'local-only') + ')');
    if (defaultDbStore.hydrateFromSupabase) {
      defaultDbStore.hydrateFromSupabase().then(res => {
        if (res && res.ok) console.log('Supabase hydrated:', JSON.stringify(res.counts));
        else if (res && res.error) console.warn('Supabase hydrate warning:', res.error);
      });
    }
  });
}

module.exports = { createServer, resolveAiConfig, parseAdvisoryJson, loadDotEnv };
