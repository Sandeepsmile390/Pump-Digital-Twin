'use strict';
/* Local persistent database store for PumpTwin telemetry, past actions, and analyses.
   Uses built-in Node 22+ `node:sqlite` (zero npm dependencies) with a safe JSON-file
   fallback for older Node runtimes. Recording is controlled by a persisted toggle. */

const fs = require('fs');
const path = require('path');

let DatabaseSync = null;
try {
  ({ DatabaseSync } = require('node:sqlite'));
} catch (_) {
  DatabaseSync = null;
}

const DEFAULT_DATA_DIR = path.resolve(__dirname, '..', 'data');
const MAX_QUERY_LIMIT = 2000;

function finiteOrNull(v) {
  if (v === undefined || v === null || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function clampLimit(val, fallback) {
  const n = Number(val);
  if (!Number.isFinite(n) || n <= 0) return fallback || 200;
  return Math.max(1, Math.min(MAX_QUERY_LIMIT, Math.floor(n)));
}

function createStore(opts) {
  opts = opts || {};
  const dataDir = opts.dataDir || DEFAULT_DATA_DIR;
  const dbPath = opts.dbPath || path.join(dataDir, 'pumptwin.db');
  const jsonFallbackPath = opts.jsonPath || path.join(dataDir, 'pumptwin-db.json');
  const forceJson = !!opts.forceJson;

  // Optional Supabase Postgres REST sync (activated when both env vars are set)
  const supabaseUrl = String(opts.supabaseUrl || process.env.SUPABASE_URL || '').trim().replace(/\/+$/, '');
  const supabaseKey = String(opts.supabaseKey || process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  const supabasePrefix = String(opts.supabasePrefix || process.env.SUPABASE_TABLE_PREFIX || 'pumptwin_').trim();
  const supabaseEnabled = !!(supabaseUrl && supabaseKey && typeof fetch === 'function');
  const supabaseState = { enabled: supabaseEnabled, url: supabaseEnabled ? supabaseUrl : null, lastError: null, lastSyncAt: null, hydrated: false };

  function sbHeaders(extra) {
    return Object.assign({
      apikey: supabaseKey,
      Authorization: 'Bearer ' + supabaseKey,
      'Content-Type': 'application/json'
    }, extra || {});
  }

  function sbPost(table, payload, prefer) {
    if (!supabaseEnabled) return;
    const url = supabaseUrl + '/rest/v1/' + supabasePrefix + table;
    fetch(url, {
      method: 'POST',
      headers: sbHeaders({ Prefer: prefer || 'return=minimal' }),
      body: JSON.stringify(payload)
    }).then(r => {
      if (!r.ok) {
        supabaseState.lastError = 'HTTP ' + r.status + ' on ' + table;
      } else {
        supabaseState.lastError = null;
        supabaseState.lastSyncAt = new Date().toISOString();
      }
    }).catch(err => {
      supabaseState.lastError = String(err && err.message || err);
    });
  }

  function sbDeleteAll(table) {
    if (!supabaseEnabled) return;
    const url = supabaseUrl + '/rest/v1/' + supabasePrefix + table + '?id=gt.0';
    fetch(url, {
      method: 'DELETE',
      headers: sbHeaders({ Prefer: 'return=minimal' })
    }).catch(err => {
      supabaseState.lastError = String(err && err.message || err);
    });
  }

  async function sbGet(table, query) {
    if (!supabaseEnabled) return [];
    const url = supabaseUrl + '/rest/v1/' + supabasePrefix + table + (query ? ('?' + query) : '');
    const res = await fetch(url, { method: 'GET', headers: sbHeaders() });
    if (!res.ok) throw new Error('Supabase GET ' + table + ' failed: HTTP ' + res.status);
    return res.json();
  }

  if (!fs.existsSync(dataDir)) {
    fs.mkdirSync(dataDir, { recursive: true });
  }

  let db = null;
  let engine = 'json-file';

  // ---------- SQLite backend (Node 22+) ----------
  if (!forceJson && DatabaseSync) {
    try {
      db = new DatabaseSync(dbPath);
      db.exec(`
        PRAGMA journal_mode = WAL;
        PRAGMA synchronous = NORMAL;

        CREATE TABLE IF NOT EXISTS settings (
          key TEXT PRIMARY KEY,
          value TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS telemetry (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          received_at TEXT NOT NULL,
          timestamp TEXT,
          source TEXT,
          provenance TEXT,
          asset_id TEXT,
          pump_type TEXT,
          operating_mode TEXT,
          scenario_label TEXT,
          event_tag TEXT,
          pressure_ref TEXT,
          flow_m3h REAL,
          suction_kpa REAL,
          discharge_kpa REAL,
          vibration_mms REAL,
          bearing_temp_c REAL,
          motor_temp_c REAL,
          fluid_temp_c REAL,
          motor_current_a REAL,
          voltage_v REAL,
          speed_rpm REAL,
          valve_pct REAL,
          ambient_temp_c REAL,
          is_cavitating INTEGER,
          tripped INTEGER,
          sensor_quality_json TEXT,
          raw_json TEXT
        );

        CREATE INDEX IF NOT EXISTS idx_tel_received ON telemetry(received_at DESC);
        CREATE INDEX IF NOT EXISTS idx_tel_asset ON telemetry(asset_id);
        CREATE INDEX IF NOT EXISTS idx_tel_event ON telemetry(event_tag);

        CREATE TABLE IF NOT EXISTS actions (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          created_at TEXT NOT NULL,
          actor TEXT,
          action_type TEXT NOT NULL,
          target TEXT,
          provenance TEXT,
          summary TEXT NOT NULL,
          details_json TEXT
        );

        CREATE INDEX IF NOT EXISTS idx_act_created ON actions(created_at DESC);
        CREATE INDEX IF NOT EXISTS idx_act_type ON actions(action_type);

        CREATE TABLE IF NOT EXISTS analyses (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          created_at TEXT NOT NULL,
          mode TEXT,
          source TEXT,
          model TEXT,
          assessment TEXT,
          summary TEXT,
          agreement TEXT,
          local_top TEXT,
          latency_ms REAL,
          telemetry_json TEXT
        );

        CREATE INDEX IF NOT EXISTS idx_ana_created ON analyses(created_at DESC);
      `);
      engine = 'sqlite';
      const existingToggle = db.prepare('SELECT value FROM settings WHERE key = ?').get('db_enabled');
      if (!existingToggle) {
        const initVal = opts.defaultEnabled === false ? '0' : '1';
        db.prepare('INSERT INTO settings(key, value, updated_at) VALUES (?, ?, ?)').run('db_enabled', initVal, new Date().toISOString());
      }
    } catch (_) {
      db = null;
      engine = 'json-file';
    }
  }

  // ---------- JSON-file fallback backend ----------
  let mem = null;
  function loadJson() {
    if (mem) return mem;
    try {
      if (fs.existsSync(jsonFallbackPath)) {
        const parsed = JSON.parse(fs.readFileSync(jsonFallbackPath, 'utf8'));
        if (parsed && typeof parsed === 'object') {
          mem = {
            dbEnabled: parsed.dbEnabled !== false,
            nextTelId: Number(parsed.nextTelId) || 1,
            nextActId: Number(parsed.nextActId) || 1,
            nextAnaId: Number(parsed.nextAnaId) || 1,
            telemetry: Array.isArray(parsed.telemetry) ? parsed.telemetry : [],
            actions: Array.isArray(parsed.actions) ? parsed.actions : [],
            analyses: Array.isArray(parsed.analyses) ? parsed.analyses : []
          };
          return mem;
        }
      }
    } catch (_) {}
    mem = {
      dbEnabled: opts.defaultEnabled !== false,
      nextTelId: 1, nextActId: 1, nextAnaId: 1,
      telemetry: [], actions: [], analyses: []
    };
    return mem;
  }
  function saveJson() {
    if (!mem) return;
    try {
      fs.writeFileSync(jsonFallbackPath, JSON.stringify(mem), 'utf8');
    } catch (_) {}
  }

  function getSetting(key, fallback) {
    if (db) {
      const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(String(key));
      return row ? row.value : (fallback !== undefined ? fallback : null);
    }
    const store = loadJson();
    if (!store.settings) store.settings = {};
    return Object.prototype.hasOwnProperty.call(store.settings, key) ? store.settings[key] : (fallback !== undefined ? fallback : null);
  }

  function setSetting(key, val) {
    const now = new Date().toISOString();
    const sKey = String(key).slice(0, 64);
    const sVal = val === null || val === undefined ? '' : String(val);
    if (db) {
      db.prepare(`
        INSERT INTO settings(key, value, updated_at) VALUES (?, ?, ?)
        ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
      `).run(sKey, sVal, now);
    } else {
      const store = loadJson();
      if (!store.settings) store.settings = {};
      store.settings[sKey] = sVal;
      saveJson();
    }
    sbPost('settings', { key: sKey, value: sVal, updated_at: now }, 'resolution=merge-duplicates,return=minimal');
    return { key: sKey, updatedAt: now };
  }

  function isRecordingEnabled() {
    if (db) {
      const row = db.prepare('SELECT value FROM settings WHERE key = ?').get('db_enabled');
      return !row || row.value === '1';
    }
    return loadJson().dbEnabled;
  }

  function setRecordingEnabled(enabled) {
    const flag = !!enabled;
    const now = new Date().toISOString();
    if (db) {
      db.prepare(`
        INSERT INTO settings(key, value, updated_at) VALUES (?, ?, ?)
        ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
      `).run('db_enabled', flag ? '1' : '0', now);
    } else {
      loadJson().dbEnabled = flag;
      saveJson();
    }
    sbPost('settings', { key: 'db_enabled', value: flag ? '1' : '0', updated_at: now }, 'resolution=merge-duplicates,return=minimal');
    insertAction({
      actor: 'operator',
      actionType: 'db_recording_toggled',
      target: 'database',
      provenance: 'SYSTEM',
      summary: flag ? 'Database recording enabled' : 'Database recording paused',
      details: { recordingEnabled: flag },
      force: true
    });
    return { recordingEnabled: flag, updatedAt: now };
  }

  function insertTelemetry(source, rec, optsIns) {
    const skipRemote = !!(optsIns && optsIns.skipRemote);
    if (!skipRemote && !isRecordingEnabled()) return { stored: false, reason: 'disabled' };
    if (!rec || typeof rec !== 'object') return { stored: false, reason: 'invalid_record' };
    const receivedAt = (optsIns && optsIns.receivedAt) ? String(optsIns.receivedAt) : new Date().toISOString();
    const row = {
      received_at: receivedAt,
      timestamp: rec.timestamp ? String(rec.timestamp).slice(0, 80) : receivedAt,
      source: String(source || rec.provenance || 'EXTERNAL SIMULATOR').slice(0, 64),
      provenance: String(rec.provenance || source || 'EXTERNAL SIMULATOR').slice(0, 64),
      asset_id: rec.asset_id ? String(rec.asset_id).slice(0, 64) : 'SIM-PUMP-01',
      pump_type: rec.pump_type ? String(rec.pump_type).slice(0, 32) : null,
      operating_mode: rec.operating_mode ? String(rec.operating_mode).slice(0, 32) : 'normal',
      scenario_label: rec.scenario_label ? String(rec.scenario_label).slice(0, 80) : null,
      event_tag: rec.event_tag ? String(rec.event_tag).slice(0, 64) : null,
      pressure_ref: rec.pressure_ref === 'absolute' ? 'absolute' : 'gauge',
      flow_m3h: finiteOrNull(rec.flow_m3h),
      suction_kpa: finiteOrNull(rec.suction_kpa),
      discharge_kpa: finiteOrNull(rec.discharge_kpa),
      vibration_mms: finiteOrNull(rec.vibration_mms),
      bearing_temp_c: finiteOrNull(rec.bearing_temp_c),
      motor_temp_c: finiteOrNull(rec.motor_temp_c),
      fluid_temp_c: finiteOrNull(rec.fluid_temp_c),
      motor_current_a: finiteOrNull(rec.motor_current_a),
      voltage_v: finiteOrNull(rec.voltage_v),
      speed_rpm: finiteOrNull(rec.speed_rpm),
      valve_pct: finiteOrNull(rec.valve_pct),
      ambient_temp_c: finiteOrNull(rec.ambient_temp_c),
      is_cavitating: rec.is_cavitating === true ? 1 : (rec.is_cavitating === false ? 0 : null),
      tripped: rec.tripped === true ? 1 : (rec.tripped === false ? 0 : null),
      sensor_quality_json: JSON.stringify(Array.isArray(rec.sensor_quality) ? rec.sensor_quality.map(String) : ['ok']),
      raw_json: JSON.stringify(rec)
    };
    if (!skipRemote) {
      sbPost('telemetry', {
        received_at: row.received_at, timestamp: row.timestamp, source: row.source,
        provenance: row.provenance, asset_id: row.asset_id, pump_type: row.pump_type,
        operating_mode: row.operating_mode, scenario_label: row.scenario_label,
        event_tag: row.event_tag, pressure_ref: row.pressure_ref,
        flow_m3h: row.flow_m3h, suction_kpa: row.suction_kpa, discharge_kpa: row.discharge_kpa,
        vibration_mms: row.vibration_mms, bearing_temp_c: row.bearing_temp_c,
        motor_temp_c: row.motor_temp_c, fluid_temp_c: row.fluid_temp_c,
        motor_current_a: row.motor_current_a, voltage_v: row.voltage_v,
        speed_rpm: row.speed_rpm, valve_pct: row.valve_pct, ambient_temp_c: row.ambient_temp_c,
        is_cavitating: rec.is_cavitating === true ? true : (rec.is_cavitating === false ? false : null),
        tripped: rec.tripped === true ? true : (rec.tripped === false ? false : null),
        sensor_quality_json: Array.isArray(rec.sensor_quality) ? rec.sensor_quality.map(String) : ['ok'],
        raw_json: rec
      });
    }
    if (db) {
      const stmt = db.prepare(`
        INSERT INTO telemetry (
          received_at, timestamp, source, provenance, asset_id, pump_type, operating_mode,
          scenario_label, event_tag, pressure_ref, flow_m3h, suction_kpa, discharge_kpa,
          vibration_mms, bearing_temp_c, motor_temp_c, fluid_temp_c, motor_current_a,
          voltage_v, speed_rpm, valve_pct, ambient_temp_c, is_cavitating, tripped,
          sensor_quality_json, raw_json
        ) VALUES (
          ?, ?, ?, ?, ?, ?, ?,
          ?, ?, ?, ?, ?, ?,
          ?, ?, ?, ?, ?,
          ?, ?, ?, ?, ?, ?,
          ?, ?
        )
      `);
      const info = stmt.run(
        row.received_at, row.timestamp, row.source, row.provenance, row.asset_id, row.pump_type, row.operating_mode,
        row.scenario_label, row.event_tag, row.pressure_ref, row.flow_m3h, row.suction_kpa, row.discharge_kpa,
        row.vibration_mms, row.bearing_temp_c, row.motor_temp_c, row.fluid_temp_c, row.motor_current_a,
        row.voltage_v, row.speed_rpm, row.valve_pct, row.ambient_temp_c, row.is_cavitating, row.tripped,
        row.sensor_quality_json, row.raw_json
      );
      return { stored: true, id: Number(info.lastInsertRowid), receivedAt };
    }
    const store = loadJson();
    const id = store.nextTelId++;
    store.telemetry.push(Object.assign({ id }, row));
    if (store.telemetry.length > 5000) store.telemetry.splice(0, store.telemetry.length - 5000);
    saveJson();
    return { stored: true, id, receivedAt };
  }

  function insertAction(input) {
    input = input || {};
    if (!input.force && !isRecordingEnabled()) return { stored: false, reason: 'disabled' };
    const createdAt = new Date().toISOString();
    const row = {
      created_at: createdAt,
      actor: String(input.actor || 'operator').slice(0, 40),
      action_type: String(input.actionType || input.action_type || 'event').slice(0, 64),
      target: input.target ? String(input.target).slice(0, 64) : null,
      provenance: input.provenance ? String(input.provenance).slice(0, 48) : null,
      summary: String(input.summary || '').slice(0, 280) || 'Action logged',
      details_json: input.details ? JSON.stringify(input.details).slice(0, 4000) : null
    };
    if (!input.skipRemote) {
      sbPost('actions', {
        created_at: row.created_at, actor: row.actor, action_type: row.action_type,
        target: row.target, provenance: row.provenance, summary: row.summary,
        details_json: input.details || null
      });
    }
    if (db) {
      const info = db.prepare(`
        INSERT INTO actions(created_at, actor, action_type, target, provenance, summary, details_json)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `).run(row.created_at, row.actor, row.action_type, row.target, row.provenance, row.summary, row.details_json);
      return { stored: true, id: Number(info.lastInsertRowid), createdAt };
    }
    const store = loadJson();
    const id = store.nextActId++;
    store.actions.push(Object.assign({ id }, row));
    if (store.actions.length > 2000) store.actions.splice(0, store.actions.length - 2000);
    saveJson();
    return { stored: true, id, createdAt };
  }

  function insertAnalysis(input) {
    input = input || {};
    if (!isRecordingEnabled()) return { stored: false, reason: 'disabled' };
    const createdAt = new Date().toISOString();
    const row = {
      created_at: createdAt,
      mode: String(input.mode || 'local').slice(0, 24),
      source: String(input.source || 'local').slice(0, 40),
      model: String(input.model || '').slice(0, 80),
      assessment: String(input.assessment || '').slice(0, 200),
      summary: String(input.summary || '').slice(0, 1000),
      agreement: String(input.agreement || '').slice(0, 320),
      local_top: input.localTop ? String(input.localTop).slice(0, 120) : null,
      latency_ms: finiteOrNull(input.latencyMs),
      telemetry_json: input.telemetry ? JSON.stringify(input.telemetry).slice(0, 4000) : null
    };
    if (!input.skipRemote) {
      sbPost('analyses', {
        created_at: row.created_at, mode: row.mode, source: row.source, model: row.model,
        assessment: row.assessment, summary: row.summary, agreement: row.agreement,
        local_top: row.local_top, latency_ms: row.latency_ms, telemetry_json: input.telemetry || null
      });
    }
    if (db) {
      const info = db.prepare(`
        INSERT INTO analyses(created_at, mode, source, model, assessment, summary, agreement, local_top, latency_ms, telemetry_json)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(row.created_at, row.mode, row.source, row.model, row.assessment, row.summary, row.agreement, row.local_top, row.latency_ms, row.telemetry_json);
      return { stored: true, id: Number(info.lastInsertRowid), createdAt };
    }
    const store = loadJson();
    const id = store.nextAnaId++;
    store.analyses.push(Object.assign({ id }, row));
    if (store.analyses.length > 500) store.analyses.splice(0, store.analyses.length - 500);
    saveJson();
    return { stored: true, id, createdAt };
  }

  function parseTelemetryRow(r) {
    let quality = ['ok'];
    try { quality = JSON.parse(r.sensor_quality_json || '["ok"]'); } catch (_) {}
    return {
      id: r.id,
      received_at: r.received_at,
      timestamp: r.timestamp,
      source: r.source,
      provenance: r.provenance,
      asset_id: r.asset_id,
      pump_type: r.pump_type,
      operating_mode: r.operating_mode,
      scenario_label: r.scenario_label,
      event_tag: r.event_tag,
      pressure_ref: r.pressure_ref,
      flow_m3h: r.flow_m3h,
      suction_kpa: r.suction_kpa,
      discharge_kpa: r.discharge_kpa,
      vibration_mms: r.vibration_mms,
      bearing_temp_c: r.bearing_temp_c,
      motor_temp_c: r.motor_temp_c,
      fluid_temp_c: r.fluid_temp_c,
      motor_current_a: r.motor_current_a,
      voltage_v: r.voltage_v,
      speed_rpm: r.speed_rpm,
      valve_pct: r.valve_pct,
      ambient_temp_c: r.ambient_temp_c,
      is_cavitating: r.is_cavitating === 1 ? true : (r.is_cavitating === 0 ? false : null),
      tripped: r.tripped === 1 ? true : (r.tripped === 0 ? false : null),
      sensor_quality: quality
    };
  }

  function getTelemetry(query) {
    query = query || {};
    const limit = clampLimit(query.limit, 200);
    const assetId = query.assetId ? String(query.assetId) : null;
    const source = query.source ? String(query.source) : null;
    const order = query.order === 'asc' ? 'ASC' : 'DESC';
    if (db) {
      const where = [];
      const params = [];
      if (assetId) { where.push('asset_id = ?'); params.push(assetId); }
      if (source) { where.push('source = ?'); params.push(source); }
      const clause = where.length ? ('WHERE ' + where.join(' AND ')) : '';
      const rows = db.prepare(`SELECT * FROM telemetry ${clause} ORDER BY id ${order} LIMIT ?`).all(...params, limit);
      return rows.map(parseTelemetryRow);
    }
    let rows = loadJson().telemetry.slice();
    if (assetId) rows = rows.filter(r => r.asset_id === assetId);
    if (source) rows = rows.filter(r => r.source === source);
    if (order === 'DESC') rows.reverse();
    return rows.slice(0, limit).map(parseTelemetryRow);
  }

  function getActions(query) {
    query = query || {};
    const limit = clampLimit(query.limit, 200);
    const actionType = query.actionType ? String(query.actionType) : null;
    if (db) {
      const rows = actionType
        ? db.prepare('SELECT * FROM actions WHERE action_type = ? ORDER BY id DESC LIMIT ?').all(actionType, limit)
        : db.prepare('SELECT * FROM actions ORDER BY id DESC LIMIT ?').all(limit);
      return rows.map(r => {
        let details = null;
        try { details = r.details_json ? JSON.parse(r.details_json) : null; } catch (_) {}
        return { id: r.id, created_at: r.created_at, actor: r.actor, action_type: r.action_type, target: r.target, provenance: r.provenance, summary: r.summary, details };
      });
    }
    let rows = loadJson().actions.slice().reverse();
    if (actionType) rows = rows.filter(r => r.action_type === actionType);
    return rows.slice(0, limit).map(r => {
      let details = null;
      try { details = r.details_json ? JSON.parse(r.details_json) : null; } catch (_) {}
      return { id: r.id, created_at: r.created_at, actor: r.actor, action_type: r.action_type, target: r.target, provenance: r.provenance, summary: r.summary, details };
    });
  }

  function getAnalyses(query) {
    query = query || {};
    const limit = clampLimit(query.limit, 100);
    if (db) {
      return db.prepare('SELECT * FROM analyses ORDER BY id DESC LIMIT ?').all(limit).map(r => ({
        id: r.id, created_at: r.created_at, mode: r.mode, source: r.source, model: r.model,
        assessment: r.assessment, summary: r.summary, agreement: r.agreement,
        local_top: r.local_top, latency_ms: r.latency_ms
      }));
    }
    return loadJson().analyses.slice().reverse().slice(0, limit).map(r => ({
      id: r.id, created_at: r.created_at, mode: r.mode, source: r.source, model: r.model,
      assessment: r.assessment, summary: r.summary, agreement: r.agreement,
      local_top: r.local_top, latency_ms: r.latency_ms
    }));
  }

  function getSummaryAnalytics() {
    if (db) {
      const tel = db.prepare(`
        SELECT COUNT(*) as total,
               AVG(vibration_mms) as avg_vib, MAX(vibration_mms) as max_vib,
               AVG(bearing_temp_c) as avg_brg, MAX(bearing_temp_c) as max_brg,
               AVG(flow_m3h) as avg_flow, MIN(flow_m3h) as min_flow,
               AVG(discharge_kpa) as avg_disc, MAX(discharge_kpa) as max_disc,
               MIN(timestamp) as first_ts, MAX(timestamp) as last_ts
        FROM telemetry
      `).get();
      const events = db.prepare(`
        SELECT COALESCE(event_tag, 'none') as tag, COUNT(*) as count
        FROM telemetry GROUP BY tag ORDER BY count DESC LIMIT 10
      `).all();
      const scenarios = db.prepare(`
        SELECT COALESCE(scenario_label, 'unlabeled') as label, COUNT(*) as count
        FROM telemetry GROUP BY label ORDER BY count DESC LIMIT 10
      `).all();
      const actionTypes = db.prepare(`
        SELECT action_type, COUNT(*) as count
        FROM actions GROUP BY action_type ORDER BY count DESC LIMIT 12
      `).all();
      const actCount = db.prepare('SELECT COUNT(*) as c FROM actions').get().c;
      const anaCount = db.prepare('SELECT COUNT(*) as c FROM analyses').get().c;
      return {
        telemetryCount: Number(tel.total) || 0,
        actionCount: Number(actCount) || 0,
        analysisCount: Number(anaCount) || 0,
        firstTimestamp: tel.first_ts || null,
        lastTimestamp: tel.last_ts || null,
        metrics: {
          avgVibrationMmS: tel.avg_vib !== null ? Math.round(tel.avg_vib * 100) / 100 : null,
          maxVibrationMmS: tel.max_vib !== null ? Math.round(tel.max_vib * 100) / 100 : null,
          avgBearingTempC: tel.avg_brg !== null ? Math.round(tel.avg_brg * 10) / 10 : null,
          maxBearingTempC: tel.max_brg !== null ? Math.round(tel.max_brg * 10) / 10 : null,
          avgFlowM3h: tel.avg_flow !== null ? Math.round(tel.avg_flow * 10) / 10 : null,
          minFlowM3h: tel.min_flow !== null ? Math.round(tel.min_flow * 10) / 10 : null,
          avgDischargeKpa: tel.avg_disc !== null ? Math.round(tel.avg_disc * 10) / 10 : null,
          maxDischargeKpa: tel.max_disc !== null ? Math.round(tel.max_disc * 10) / 10 : null
        },
        events: events.map(r => ({ tag: r.tag, count: Number(r.count) })),
        scenarios: scenarios.map(r => ({ label: r.label, count: Number(r.count) })),
        actionTypes: actionTypes.map(r => ({ actionType: r.action_type, count: Number(r.count) }))
      };
    }
    const store = loadJson();
    const avg = arr => arr.length ? Math.round((arr.reduce((a, b) => a + b, 0) / arr.length) * 100) / 100 : null;
    const nums = k => store.telemetry.map(r => r[k]).filter(v => typeof v === 'number' && Number.isFinite(v));
    const vibs = nums('vibration_mms'), brgs = nums('bearing_temp_c'), flows = nums('flow_m3h'), discs = nums('discharge_kpa');
    const countBy = (arr, fn) => {
      const m = {};
      arr.forEach(x => { const k = fn(x); m[k] = (m[k] || 0) + 1; });
      return Object.keys(m).map(k => ({ k, count: m[k] })).sort((a, b) => b.count - a.count).slice(0, 10);
    };
    return {
      telemetryCount: store.telemetry.length,
      actionCount: store.actions.length,
      analysisCount: store.analyses.length,
      firstTimestamp: store.telemetry[0] ? store.telemetry[0].timestamp : null,
      lastTimestamp: store.telemetry.length ? store.telemetry[store.telemetry.length - 1].timestamp : null,
      metrics: {
        avgVibrationMmS: avg(vibs), maxVibrationMmS: vibs.length ? Math.max(...vibs) : null,
        avgBearingTempC: avg(brgs), maxBearingTempC: brgs.length ? Math.max(...brgs) : null,
        avgFlowM3h: avg(flows), minFlowM3h: flows.length ? Math.min(...flows) : null,
        avgDischargeKpa: avg(discs), maxDischargeKpa: discs.length ? Math.max(...discs) : null
      },
      events: countBy(store.telemetry, r => r.event_tag || 'none').map(x => ({ tag: x.k, count: x.count })),
      scenarios: countBy(store.telemetry, r => r.scenario_label || 'unlabeled').map(x => ({ label: x.k, count: x.count })),
      actionTypes: countBy(store.actions, r => r.action_type).map(x => ({ actionType: x.k, count: x.count }))
    };
  }

  function getStatus() {
    let counts = { telemetry: 0, actions: 0, analyses: 0 };
    let lastTelemetryAt = null, lastActionAt = null;
    if (db) {
      counts.telemetry = Number(db.prepare('SELECT COUNT(*) as c FROM telemetry').get().c) || 0;
      counts.actions = Number(db.prepare('SELECT COUNT(*) as c FROM actions').get().c) || 0;
      counts.analyses = Number(db.prepare('SELECT COUNT(*) as c FROM analyses').get().c) || 0;
      const lt = db.prepare('SELECT received_at FROM telemetry ORDER BY id DESC LIMIT 1').get();
      const la = db.prepare('SELECT created_at FROM actions ORDER BY id DESC LIMIT 1').get();
      lastTelemetryAt = lt ? lt.received_at : null;
      lastActionAt = la ? la.created_at : null;
    } else {
      const store = loadJson();
      counts = { telemetry: store.telemetry.length, actions: store.actions.length, analyses: store.analyses.length };
      lastTelemetryAt = store.telemetry.length ? store.telemetry[store.telemetry.length - 1].received_at : null;
      lastActionAt = store.actions.length ? store.actions[store.actions.length - 1].created_at : null;
    }
    const targetFile = db ? dbPath : jsonFallbackPath;
    let storageBytes = 0;
    try { if (fs.existsSync(targetFile)) storageBytes = fs.statSync(targetFile).size; } catch (_) {}
    return {
      available: true,
      engine: supabaseEnabled ? (engine + '+supabase') : engine,
      dbPath: targetFile,
      recordingEnabled: isRecordingEnabled(),
      counts,
      lastTelemetryAt,
      lastActionAt,
      storageBytes,
      supabase: {
        enabled: supabaseState.enabled,
        hydrated: supabaseState.hydrated,
        lastSyncAt: supabaseState.lastSyncAt,
        lastError: supabaseState.lastError
      }
    };
  }

  function exportAll(optsExp) {
    const limit = clampLimit(optsExp && optsExp.limit, 1000);
    return {
      exportedAt: new Date().toISOString(),
      schemaVersion: '1.0',
      dbStatus: getStatus(),
      analytics: getSummaryAnalytics(),
      telemetry: getTelemetry({ limit, order: 'asc' }),
      actions: getActions({ limit }),
      analyses: getAnalyses({ limit: 500 })
    };
  }

  function clear(scope) {
    const s = scope || 'all';
    if (db) {
      if (s === 'telemetry' || s === 'all') db.exec('DELETE FROM telemetry');
      if (s === 'actions' || s === 'all') db.exec('DELETE FROM actions');
      if (s === 'analyses' || s === 'all') db.exec('DELETE FROM analyses');
    } else {
      const store = loadJson();
      if (s === 'telemetry' || s === 'all') store.telemetry = [];
      if (s === 'actions' || s === 'all') store.actions = [];
      if (s === 'analyses' || s === 'all') store.analyses = [];
      saveJson();
    }
    if (s === 'telemetry' || s === 'all') sbDeleteAll('telemetry');
    if (s === 'actions' || s === 'all') sbDeleteAll('actions');
    if (s === 'analyses' || s === 'all') sbDeleteAll('analyses');
    insertAction({
      actor: 'operator',
      actionType: 'db_cleared',
      target: s,
      provenance: 'SYSTEM',
      summary: 'Cleared stored DB scope: ' + s,
      force: true
    });
    return getStatus();
  }

  function close() {
    if (db) {
      try { db.close(); } catch (_) {}
      db = null;
    }
  }

  async function hydrateFromSupabase() {
    if (!supabaseEnabled) return { ok: false, reason: 'disabled' };
    try {
      const settings = await sbGet('settings', 'select=key,value,updated_at');
      if (Array.isArray(settings)) {
        settings.forEach(s => {
          if (s.key === 'db_enabled') {
            const flag = s.value === '1';
            if (db) {
              db.prepare(`
                INSERT INTO settings(key, value, updated_at) VALUES (?, ?, ?)
                ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
              `).run('db_enabled', flag ? '1' : '0', s.updated_at || new Date().toISOString());
            } else {
              loadJson().dbEnabled = flag;
            }
          } else if (s.key) {
            if (db) {
              db.prepare(`
                INSERT INTO settings(key, value, updated_at) VALUES (?, ?, ?)
                ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
              `).run(String(s.key), String(s.value || ''), s.updated_at || new Date().toISOString());
            } else {
              const store = loadJson();
              if (!store.settings) store.settings = {};
              store.settings[String(s.key)] = String(s.value || '');
            }
          }
        });
      }
      const existing = getStatus().counts;
      if (existing.telemetry === 0) {
        const telRows = await sbGet('telemetry', 'select=*&order=id.desc&limit=500');
        if (Array.isArray(telRows)) {
          telRows.reverse().forEach(r => {
            const rec = (r.raw_json && typeof r.raw_json === 'object') ? r.raw_json : r;
            insertTelemetry(r.source || r.provenance, rec, { skipRemote: true, receivedAt: r.received_at });
          });
        }
      }
      if (existing.actions === 0) {
        const actRows = await sbGet('actions', 'select=*&order=id.desc&limit=200');
        if (Array.isArray(actRows)) {
          actRows.reverse().forEach(r => {
            insertAction({
              actor: r.actor, actionType: r.action_type, target: r.target,
              provenance: r.provenance, summary: r.summary, details: r.details_json,
              force: true, skipRemote: true
            });
          });
        }
      }
      if (existing.analyses === 0) {
        const anaRows = await sbGet('analyses', 'select=*&order=id.desc&limit=100');
        if (Array.isArray(anaRows)) {
          anaRows.reverse().forEach(r => {
            insertAnalysis({
              mode: r.mode, source: r.source, model: r.model,
              assessment: r.assessment, summary: r.summary, agreement: r.agreement,
              localTop: r.local_top, latencyMs: r.latency_ms, telemetry: r.telemetry_json,
              skipRemote: true
            });
          });
        }
      }
      supabaseState.hydrated = true;
      supabaseState.lastError = null;
      supabaseState.lastSyncAt = new Date().toISOString();
      return { ok: true, counts: getStatus().counts };
    } catch (err) {
      supabaseState.lastError = String(err && err.message || err);
      return { ok: false, error: supabaseState.lastError };
    }
  }

  return {
    getStatus,
    getSetting,
    setSetting,
    isRecordingEnabled,
    setRecordingEnabled,
    insertTelemetry,
    insertAction,
    insertAnalysis,
    getTelemetry,
    getActions,
    getAnalyses,
    getSummaryAnalytics,
    exportAll,
    clear,
    hydrateFromSupabase,
    close
  };
}

module.exports = { createStore };

