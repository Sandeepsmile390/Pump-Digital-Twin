'use strict';
/* Standalone External Data Simulator Server for PumpTwin.
   Runs independently from D:\Digital Twin\www\pump-simulation (default port 4180).
   Hosts ALL synthetic generators: Live Single-Pump Streamer, Multi-Asset Fleet Simulator,
   Baseline/Replay Dataset Generator (JSON & CSV), Burst Warmer, and Hidden-Truth Challenges. */

const http = require('http');
const fs = require('fs');
const path = require('path');
const SimCore = require('./simulator-core.js');

const ROOT = __dirname;
const HOST = '127.0.0.1';
const PORT = Number(process.env.SIM_PORT || 4180);
const DEFAULT_TARGET = process.env.PUMPTWIN_INGEST_URL || 'http://127.0.0.1:4173/api/ingest';

const session = SimCore.createSession({ assetId: 'SIM-PUMP-01', scenario: 'normal_bep', pumpType: 'centrifugal', speedPct: 80, valvePct: 80 });
const fleetSessions = [
  { id: 'SIM-PUMP-01', session: SimCore.createSession({ assetId: 'SIM-PUMP-01', scenario: 'normal_bep', pumpType: 'centrifugal', speedPct: 82, valvePct: 80, seed: 11 }) },
  { id: 'SIM-PUMP-02', session: SimCore.createSession({ assetId: 'SIM-PUMP-02', scenario: 'bearing_overheat', pumpType: 'piston', speedPct: 78, valvePct: 75, seed: 22 }) },
  { id: 'SIM-PUMP-03', session: SimCore.createSession({ assetId: 'SIM-PUMP-03', scenario: 'suction_cavitation', pumpType: 'gear', speedPct: 85, valvePct: 70, seed: 33 }) }
];

let pushTimer = null;
let fleetTimer = null;
let targetUrl = DEFAULT_TARGET;
let intervalMs = 1000;
let sentCount = 0;
let failedCount = 0;
let lastError = null;
let lastSample = null;
let lastIngestResult = null;
const recentHistory = [];
const eventLog = [];
const sseClients = new Set();

function pushLog(msg, kind) {
  eventLog.unshift({ at: new Date().toISOString(), kind: kind || 'info', msg: String(msg) });
  if (eventLog.length > 40) eventLog.pop();
}

function sendJson(res, code, data) {
  res.writeHead(code, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Access-Control-Allow-Origin': '*'
  });
  res.end(JSON.stringify(data));
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', chunk => {
      raw += chunk;
      if (raw.length > 32000) reject(new Error('Body too large'));
    });
    req.on('end', () => {
      try { resolve(JSON.parse(raw || '{}')); } catch (_) { reject(new Error('Invalid JSON')); }
    });
    req.on('error', reject);
  });
}

async function postPacket(sample) {
  const packet = { source: SimCore.PROVENANCE, record: sample };
  const sseLine = 'data: ' + JSON.stringify(packet) + '\n\n';
  sseClients.forEach(c => { try { c.write(sseLine); } catch (_) {} });
  try {
    const r = await fetch(targetUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(packet),
      signal: AbortSignal.timeout(3000)
    });
    if (!r.ok) throw new Error('Ingest HTTP ' + r.status);
    lastIngestResult = await r.json().catch(() => ({ ok: true }));
    sentCount++;
    lastError = null;
    return { ok: true, ingest: lastIngestResult };
  } catch (err) {
    failedCount++;
    lastError = err.message || 'Unable to reach PumpTwin ingest endpoint';
    return { ok: false, error: lastError };
  }
}

async function emitOnce() {
  const sample = session.nextSample(undefined, intervalMs);
  lastSample = sample;
  recentHistory.push({
    t: sample.timestamp,
    q: sample.flow_m3h,
    pd: sample.discharge_kpa,
    ps: sample.suction_kpa,
    vib: sample.vibration_mms,
    brg: sample.bearing_temp_c
  });
  if (recentHistory.length > 60) recentHistory.shift();
  const out = await postPacket(sample);
  if (sample.event_tag) pushLog(sample.asset_id + ' · ' + sample.event_tag.replace(/_/g, ' '), 'warn');
  if (!out.ok) pushLog('Send error: ' + out.error, 'bad');
  return { sample, out };
}

async function emitFleetTick() {
  const results = [];
  for (const item of fleetSessions) {
    const sample = item.session.nextSample(undefined, intervalMs);
    const out = await postPacket(sample);
    results.push({ id: item.id, scenario: item.session.getConfig().scenarioId, ok: out.ok, event: sample.event_tag || null });
  }
  return results;
}

function startStream() {
  if (pushTimer) return;
  pushLog('Live stream started (' + session.getConfig().scenarioId + ', ' + intervalMs + ' ms)', 'ok');
  emitOnce();
  pushTimer = setInterval(emitOnce, intervalMs);
}

function stopStream() {
  if (pushTimer) { clearInterval(pushTimer); pushTimer = null; pushLog('Live stream stopped', 'info'); }
}

function startFleetStream() {
  if (fleetTimer) return;
  pushLog('Fleet stream started (3 assets)', 'ok');
  emitFleetTick();
  fleetTimer = setInterval(emitFleetTick, Math.max(800, intervalMs));
}

function stopFleetStream() {
  if (fleetTimer) { clearInterval(fleetTimer); fleetTimer = null; pushLog('Fleet stream stopped', 'info'); }
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8'
};

function createServer() {
  return http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://' + HOST + ':' + PORT);
    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type'
      });
      return res.end();
    }
    if (url.pathname === '/api/status') {
      return sendJson(res, 200, {
        running: !!pushTimer,
        fleetRunning: !!fleetTimer,
        targetUrl,
        intervalMs,
        sentCount,
        failedCount,
        lastError,
        lastIngestResult,
        config: session.getConfig(),
        scenarios: SimCore.SCENARIOS,
        fleet: fleetSessions.map(f => ({ id: f.id, config: f.session.getConfig() })),
        lastSample,
        recentHistory,
        eventLog: eventLog.slice(0, 20),
        sseClients: sseClients.size
      });
    }
    if (url.pathname === '/api/config' && req.method === 'POST') {
      try {
        const body = await readJson(req);
        if (body.assetId) session.setAssetId(body.assetId);
        if (body.scenario) session.setScenario(body.scenario);
        if (body.pumpType) session.setPumpType(body.pumpType);
        if (body.faults) session.setFaults(body.faults);
        session.setControls({ speedPct: body.speedPct, valvePct: body.valvePct });
        if (body.targetUrl && (/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?\//i.test(body.targetUrl) || /^https:\/\/[a-z0-9.-]+\/api\/ingest$/i.test(body.targetUrl.trim()))) {
          targetUrl = body.targetUrl.trim();
        }
        if (Number.isFinite(Number(body.intervalMs))) {
          intervalMs = Math.max(250, Math.min(5000, Number(body.intervalMs)));
          if (pushTimer) { stopStream(); startStream(); }
          if (fleetTimer) { stopFleetStream(); startFleetStream(); }
        }
        pushLog('Config applied: ' + session.getConfig().pumpType + ' · ' + session.getConfig().scenarioId, 'info');
        return sendJson(res, 200, { ok: true, config: session.getConfig(), targetUrl, intervalMs });
      } catch (err) {
        return sendJson(res, 400, { error: err.message });
      }
    }
    if (url.pathname === '/api/start' && req.method === 'POST') { startStream(); return sendJson(res, 200, { running: true }); }
    if (url.pathname === '/api/stop' && req.method === 'POST') { stopStream(); return sendJson(res, 200, { running: false }); }
    if (url.pathname === '/api/step' && req.method === 'POST') {
      const r = await emitOnce();
      return sendJson(res, 200, { ok: r.out.ok, sample: r.sample, ingest: r.out.ingest || null, error: r.out.error || null });
    }
    if (url.pathname === '/api/burst' && req.method === 'POST') {
      let body = {};
      try { body = await readJson(req); } catch (_) {}
      const count = Math.max(1, Math.min(60, Number(body.count) || 20));
      let okCount = 0;
      for (let i = 0; i < count; i++) {
        const r = await emitOnce();
        if (r.out.ok) okCount++;
      }
      pushLog('Burst sent: ' + okCount + '/' + count + ' packets', okCount === count ? 'ok' : 'warn');
      return sendJson(res, 200, { ok: okCount > 0, requested: count, sent: okCount, lastError });
    }
    if (url.pathname === '/api/reset' && req.method === 'POST') {
      stopStream();
      session.reset();
      recentHistory.length = 0;
      sentCount = 0;
      failedCount = 0;
      lastError = null;
      lastSample = null;
      lastIngestResult = null;
      pushLog('Session reset to sequence 0', 'info');
      return sendJson(res, 200, { ok: true, config: session.getConfig() });
    }
    if (url.pathname === '/api/fleet/config' && req.method === 'POST') {
      try {
        const body = await readJson(req);
        if (Array.isArray(body.assets)) {
          body.assets.forEach(a => {
            const target = fleetSessions.find(f => f.id === a.id);
            if (!target) return;
            if (a.scenario) target.session.setScenario(a.scenario);
            if (a.pumpType) target.session.setPumpType(a.pumpType);
          });
        }
        return sendJson(res, 200, { ok: true, fleet: fleetSessions.map(f => ({ id: f.id, config: f.session.getConfig() })) });
      } catch (err) {
        return sendJson(res, 400, { error: err.message });
      }
    }
    if (url.pathname === '/api/fleet/start' && req.method === 'POST') { startFleetStream(); return sendJson(res, 200, { fleetRunning: true }); }
    if (url.pathname === '/api/fleet/stop' && req.method === 'POST') { stopFleetStream(); return sendJson(res, 200, { fleetRunning: false }); }
    if (url.pathname === '/api/fleet/step' && req.method === 'POST') {
      const results = await emitFleetTick();
      return sendJson(res, 200, { ok: true, results });
    }
    if (url.pathname === '/api/export/snapshot') {
      const scenario = url.searchParams.get('scenario') || session.getConfig().scenarioId;
      const pumpType = url.searchParams.get('pumpType') || session.getConfig().pumpType;
      const s = SimCore.createSession({ assetId: session.getConfig().assetId, scenario, pumpType, speedPct: session.getConfig().speedPct, valvePct: session.getConfig().valvePct });
      const rec = s.nextSample(0, 60000);
      rec.provenance = 'BASELINE DATA';
      res.writeHead(200, {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Disposition': 'attachment; filename="baseline-' + pumpType + '-' + scenario + '.json"'
      });
      return res.end(JSON.stringify({ schema_version: SimCore.SCHEMA_VERSION, provenance: 'BASELINE DATA', pump_type: pumpType, records: [rec] }, null, 2));
    }
    if (url.pathname === '/api/export/baseline') {
      const scenario = url.searchParams.get('scenario') || session.getConfig().scenarioId;
      const pumpType = url.searchParams.get('pumpType') || session.getConfig().pumpType;
      const count = Math.max(1, Math.min(2000, Number(url.searchParams.get('count')) || 60));
      const s = SimCore.createSession({ assetId: session.getConfig().assetId, scenario, pumpType, speedPct: session.getConfig().speedPct, valvePct: session.getConfig().valvePct });
      res.writeHead(200, {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Disposition': 'attachment; filename="replay-' + pumpType + '-' + scenario + '-' + count + '.json"'
      });
      return res.end(JSON.stringify({
        schema_version: SimCore.SCHEMA_VERSION,
        provenance: SimCore.PROVENANCE,
        pump_type: pumpType,
        records: s.generateDataset(count, { stepIntervalMs: 60000 })
      }, null, 2));
    }
    if (url.pathname === '/api/export/csv') {
      const scenario = url.searchParams.get('scenario') || session.getConfig().scenarioId;
      const pumpType = url.searchParams.get('pumpType') || session.getConfig().pumpType;
      const count = Math.max(1, Math.min(2000, Number(url.searchParams.get('count')) || 60));
      const s = SimCore.createSession({ assetId: session.getConfig().assetId, scenario, pumpType, speedPct: session.getConfig().speedPct, valvePct: session.getConfig().valvePct });
      res.writeHead(200, {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': 'attachment; filename="replay-' + pumpType + '-' + scenario + '-' + count + '.csv"'
      });
      return res.end(s.generateCsv(count, { stepIntervalMs: 60000 }));
    }
    if (url.pathname === '/api/export/challenge') {
      const scenario = url.searchParams.get('scenario') || 'bearing_overheat';
      const pumpType = url.searchParams.get('pumpType') || session.getConfig().pumpType;
      const count = Math.max(30, Math.min(300, Number(url.searchParams.get('count')) || 90));
      const seed = Number(url.searchParams.get('seed')) || Math.floor(Math.random() * 9999);
      const s = SimCore.createSession({ assetId: session.getConfig().assetId, scenario, pumpType, seed });
      res.writeHead(200, {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Disposition': 'attachment; filename="challenge-' + pumpType + '-' + scenario + '.json"'
      });
      return res.end(JSON.stringify(s.generateChallenge(count), null, 2));
    }
    if (url.pathname === '/stream') {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache',
        'Connection': 'keep-alive',
        'Access-Control-Allow-Origin': '*'
      });
      res.write('event: ready\ndata: ' + JSON.stringify({ source: SimCore.PROVENANCE }) + '\n\n');
      sseClients.add(res);
      req.on('close', () => sseClients.delete(res));
      return;
    }

    let pathname = decodeURIComponent(url.pathname);
    if (pathname === '/') pathname = '/index.html';
    const file = path.resolve(ROOT, '.' + pathname);
    if (!file.startsWith(ROOT + path.sep) && file !== ROOT) { res.writeHead(403).end('Forbidden'); return; }
    fs.stat(file, (err, stat) => {
      if (err || !stat.isFile()) { res.writeHead(404).end('Not found'); return; }
      res.writeHead(200, { 'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream' });
      fs.createReadStream(file).pipe(res);
    });
  });
}

if (require.main === module) {
  createServer().listen(PORT, HOST, () => {
    console.log('External Pump Data Simulator at http://' + HOST + ':' + PORT + ' (target: ' + targetUrl + ')');
  });
}

module.exports = { createServer, startStream, stopStream };
