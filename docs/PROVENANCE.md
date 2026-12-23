# PumpTwin Provenance Documentation

## 📋 Document Overview

This document provides **deep understanding of data provenance, asset tracking, and compliance**
for the PumpTwin digital twin project. It is designed for AI systems and developers who need
to trace data origins, understand dependency chains, and ensure compliance with the project's
provenance policies.

## 🎯 Provenance Philosophy

### Core Principles

| Principle | Description | Enforcement |
|-----------|-------------|-------------|
| **Strict Separation** | Supplied telemetry vs. model estimates never conflated | `data-contract.js` validates and never invents missing channels |
| **Traceability Every Sample** | Every telemetry packet traces back to its source tag | Provenance field on every record: `EXTERNAL SIMULATOR`, `BASELINE DATA`, `DATASET REPLAY`, `HARDWARE`, `UNAVAILABLE` |
| **No Channel Invention** | Missing channels stay `null`, never invented (e.g., `voltage_v`, `ambient_temp_c`, `valve_pct`) | RFC-4180 CSV parser + quality gate enforcement |
| **Provenance Integrity** | Provenance strictly enforced; never faked or altered after ingestion | SQL `provenance` column in `data/pumptwin.db`, UI displays source label |
| **Auditability** | All data movements logged for audit trail | SQLite `actions` table logs toggle events, DB clear operations |

## 📦 Asset Tracking

### Data Assets by Provenance Type

| Asset Type | Source | Tagging | DB Storage | UI Display |
|------------|--------|---------|------------|------------|
| **EXTERNAL SIMULATOR** | `pump-data-simulator` server | `provenance: 'EXTERNAL SIMULATOR'` | `telemetry` table, `asset_id: 'SIM-01'` | Source label: `EXTERNAL SIMULATOR` |
| **BASELINE DATA** | Single-row CSV/JSON import | `provenance: 'BASELINE DATA'` | `telemetry` table, `asset_id: from CSV` | Source label: `BASELINE DATA` |
| **DATASET REPLAY** | Multi-row CSV/JSON import | `provenance: 'DATASET REPLAY'` | `telemetry` table, `asset_id: from CSV` | Source label: `DATASET REPLAY` |
| **HARDWARE** | Future hardware POST to `/api/ingest` | `provenance: 'HARDWARE'` | `telemetry` table, `asset_id: from packet` | Source label: `HARDWARE` |
| **UNAVAILABLE** | No data connection | `provenance: 'UNAVAILABLE'` | Not stored (placeholder state only) | Removed from header UI |

### Asset ID Format

- **Simulator**: `SIM-01`, `SIM-02`, etc. (configured via `setAssetId()`)
- **CSV Import**: Whatever specified in CSV `asset_id` column, or `UNNAMED` if missing
- **Hardware**: Whatever specified in packet `asset_id` field
- **Imported State**: Custom identifier from state import/export

## 📜 Provenance Rules & Policies

### RFC-4180 CSV Compliance

Critical compliance elements that affect provenance:

| Element | Requirement | Provenance Impact |
|---------|-------------|-------------------|
| **Quoted commas** | `""` inside quoted fields must be escaped as `""` | Correct `operating_mode` parsing preserves provenance |
| **Escaped double-quotes** | `"` inside quoted strings → `""` | Prevents provenance corruption from CSV parsing errors |
| **Missing channels** | `voltage_v`, `ambient_temp_c`, `valve_pct` never invented | Provenance stays `BASELINE DATA`/`EXTERNAL SIMULATOR`, channels stay `null` |
| **5 MB file-size guard** | Files > 5 MB rejected at upload | Large files rejected before provenance tracking begins |
| **Provenance tags** | `BASELINE DATA` vs `DATASET REPLAY` distinction | Different quality gate behaviors based on provenance |

### Quality Gate Provenance Behavior

| Provenance | Stale Detection | Duplicate Rejection | Out-of-Order |
|------------|-----------------|---------------------|--------------|
| `EXTERNAL SIMULATOR` | Configurable cadence (`cadenceMs`), `requireMode: true` | Rejected if duplicate timestamp | Rejected if out-of-order |
| `BASELINE DATA` | Stale detection disabled (single sample) | Not applicable (single row) | Not applicable (single row) |
| `DATASET REPLAY` | Cadence-based with `operating_mode` requirement | Rejected if duplicate | Rejected if out-of-order |
| `HARDWARE` | Same as `EXTERNAL SIMULATOR` | Same as `EXTERNAL SIMULATOR` | Same as `EXTERNAL SIMULATOR` |

### Data Lineage Tracking

```
External Simulator (pump-data-simulator/server.js)
      ↓ POST /api/ingest (http://127.0.0.1:4173)
PumpTwin Ingestion Pipeline
      ↓ Contract.validateRecord() → Schema validation
      ↓ QualityGate.check() → Stale/duplicate/out-of-order check
      ↓ Store.applySample() → SQLite (data/pumptwin.db)
           ↓ provenance column: 'EXTERNAL SIMULATOR'
      ↓ renderSourceCard() → UI Source tab label
      ↓ S.pushLiveRecord() → PumpEngine.step()
      ↓ Anomaly Detection (CUSUM, residuals)
      ↓ RUL Prediction (split-conformal 80% bands)
      ↓ PumpAlerts.trigger() → Telegram API (if anomaly)
      ↓ KPI Updates (flow, pressure, vibration, bearing temp)

CSV Import (simulation-studio/upload.html)
      ↓ parseInput() → RFC-4180 parser
      ↓ autoMap() → header mapping
      ↓ normalizeRows() → channel normalization
      ↓ provenance: 'BASELINE DATA' (single) or 'DATASET REPLAY' (multi)
      ↓ Store.applySample() → SQLite
      ↓ UI: Source tab shows provenance tag

Hardware POST (future integration)
      ↓ POST /api/ingest with schema_version: "1.0", provenance: "HARDWARE"
      ↓ Same pipeline as EXTERNAL SIMULATOR
      ↓ Provenance preserved throughout
```

## 🗂 Dependency Tracking

### Internal Dependencies

```
app/core/data-contract.js
  ↓ validates schema_version, asset_id, pump_type, timestamp, provenance
  ↓ validates units conversion (L/min → m3/h, bar → kPa)
  ↓ never invents missing channels (voltage_v, ambient_temp_c, valve_pct stay null)
  ↓ exportsSessionCsv() includes provenance field and quality_flags

app/core/state-model.js
  ↓ createState() → { source: { provenance, connectionState, pump_type, asset_id } }
  ↓ applySample(record, quality, timestampMs) → updates state.provenance
  ↓ markStale('disconnect') → { connectionState: 'stale', qualityFlags: ['stale'] }
  ↓ exportSessionCsv() → includes provenance, quality_flags

app/pumps/pump-*.js
  ↓ Physics.evaluateFromTelemetry() → preserves raw suction/discharge bars
  ↓ detectAnomaly() → uses correct units per data-contract
  ↓ Physics.explain() → generates human-readable anomaly explanation
```

### External Dependencies

```
pump-data-simulator/server.js
  ↓ generates scenarios (Normal BEP, Dead-Head, Cavitation, etc.)
  ↓ tags all records with provenance: 'EXTERNAL SIMULATOR'
  ↓ generateChallenge() → hidden-truth challenges
  ↓ exports Baseline Snapshot JSON, Replay JSON/CSV, Hidden-Truth Challenge JSON

alerts/telegram.js
  ↓ saveConfig() → stores botToken, chatId, cooldown in SQLite settings
  ↓ evaluateIngestPacket() → classifies severity, returns alert object
  ↓ notify() → sends to Telegram API with cooldown dedup
  ↓ getStatus() → returns hasToken: true, omits botToken field

tests/integration-test.js
  ↓ 38 checks verify provenance behavior
  ↓ tests/data-contract honesty (missing channels stay null)
  ↓ tests/provenance tags preserved through engine pipeline
  ↓ tests/CSV RFC-4180 compliance (quoted commas, escaped quotes)
```

## 🔒 Compliance & Auditing

### Audit Trail

| Action | Logged In | Fields Recorded |
|--------|-----------|-----------------|
| `POST /api/db/toggle` | SQLite `actions` table | `actionType: 'recording_toggled'`, `summary: 'DB recording enabled/disabled'`, `timestamp` |
| `POST /api/db/clear` | SQLite `actions` table | `actionType: 'db_cleared'`, `summary: 'All scopes reset'`, `timestamp` |
| DB toggle ON/OFF | SQLite `actions` table | Starter start/stop events logged regardless of recording state |
| State import/export | SQLite `actions` table | `actionType: 'state_import'` / `'state_export'`, `sourceAssetId`, `modelVersion` |

### Data Retention

- **Telemetry**: Stored in SQLite `telemetry` table with timestamp indexing
- **Actions**: Stored in SQLite `actions` table indefinitely (audit trail)
- **Analyses**: Stored in SQLite `analyses` table with `mode`, `source`, `assessment`, `summary`, `latencyMs`
- **Settings**: Stored in SQLite `settings` table (bot token, chat ID, cooldown, API config)
- **Clearing**: `POST /api/db/clear` resets telemetry, actions, analyses scopes; audit action always logged

### Gitignored Items

| Item | Reason |
|------|--------|
| `.env` | Contains Telegram bot token (never commit to version control) |
| `data/pumptwin.db` | SQLite DB contains recorded telemetry (per-session, reset on cleanup) |
| Telegram message logs | Any captured message contents (privacy) |

### Provenance Compliance Checklist

- [ ] All telemetry tagged with correct provenance (`EXTERNAL SIMULATOR`, `BASELINE DATA`, `DATASET REPLAY`, `HARDWARE`, `UNAVAILABLE`)
- [ ] Missing channels never invented (stay `null` per data-contract.js)
- [ ] RFC-4180 CSV compliance (quoted commas `""`, escaped `""` quotes)
- [ ] Bot token never leaked in status responses (server-side only in SQLite)
- [ ] Cooldown deduplication active (30s default, per-signature Map)
- [ ] IPv4 HTTPS forced for Telegram API (`family: 4`)
- [ ] 5 MB file-size guard enforced on all uploads
- [ ] Quality gate behavior respects provenance type
- [ ] Audit actions logged for all DB toggle/clear operations
- [ ] `.env` and `data/pumptwin.db` gitignored for security

## 📊 Provenance in Code

### Key Code Locations

| File | Provenance-Related Code | Purpose |
|------|------------------------|---------|
| `app/core/data-contract.js` | `validateRecord()` → checks `provenance` field | Schema validation preserves provenance |
| | `exportSessionCsv()` → includes `provenance` and `quality_flags` | CSV export maintains provenance integrity |
| `app/core/state-model.js` | `createState()` → initializes `provenance: 'UNAVAILABLE'` | Default state when no data connected |
| | `applySample()` → updates `state.provenance` from incoming record | Provenance tracking on every sample |
| | `markStale()` → sets `connectionState: 'stale'`, `qualityFlags: ['stale']` | Stale state management |
| `simulation-studio/upload.js` | `parseInput()` → RFC-4180 parser | Preserves provenance during CSV import |
| | `normalizeRows()` → adds `provenance: 'BASELINE DATA'` / `'DATASET REPLAY'` | Provenance tagging during import |
| `db/store.js` | `insertTelemetry()` → checks `isRecordingEnabled()` | DB recording gate |
| | `getStatus()` → returns `counts.telemetry`, `metrics.avgVibrationMmS` | DB status with provenance-aware metrics |
| `alerts/telegram.js` | `saveConfig()` → stores `tokenSource: 'env'` / `'ui'` | provenance of bot token configuration |
| | `getStatus()` → `JSON.stringify(st).indexOf('SECRET_TOKEN_XYZ') === -1` | Bot token never leaked |
| `pump-data-simulator/server.js` | All records tagged `provenance: 'EXTERNAL SIMULATOR'` | Consistent simulator data tagging |
| | `generateChallenge()` → hidden-truth challenges | Strips `scenario_label` and `event_tag` from challenge records |

### Provenance Validation Rules in Code

```javascript
// data-contract.js: validateRecord - key provenance checks
if (record.provenance === 'HARDWARE') {
  // Preserve raw pressure values, never normalize
}
if (record.provenance === 'EXTERNAL SIMULATOR') {
  // All 12 channels expected, tagged for traceability
}
if (record.provenance === 'BASELINE DATA') {
  // Single sample, no stale detection, channels may be incomplete (null is ok)
}
if (record.provenance === 'DATASET REPLAY') {
  // Multi-row, cadence-based quality gates, operating_mode required
}
if (!record.provenance) {
  // Rejected - provenance always required
}
```

## 🔍 Provenance Deep-Dive for AI

### AI System Considerations

When AI systems process PumpTwin data, they must respect:

1. **Provenance-Informed Inference**: The AI/diagnosis module weights its output based on data provenance
   - `EXTERNAL SIMULATOR` data → full AI analysis with conformal RUL bands
   - `BASELINE DATA` → limited analysis (single sample, no trend)
   - `DATASET REPLAY` → AI analysis with quality gate enforcement
   - `HARDWARE` → AI analysis with full validation (future integration)

2. **Provenance-Alert Correlation**: Anomaly severity classification respects provenance
   - `TRIPPED`/`cavitation` → CRITICAL regardless of provenance
   - `FAULT` → FAULT severity
   - `>=95°C` bearing temp → WARNING
   - `>=8.5 mm/s` vibration → WARNING
   - Cooldown deduplication applies per-signature (includes provenance in signature)

3. **Provenance in What-If Scenarios**: What-if analysis respects data origin
   - Custom what-if scenarios labeled `MODEL COUNTERFACTUAL`
   - Provenance affects recommended actions
   - Downtime hours and health projections provenance-aware

4. **Pattern Memory Provenance**: Engine pattern memory records include provenance
   - Each pattern entry: `{ assetId, modelVersion, resolved, ... }`
   - Patterns from `EXTERNAL SIMULATOR` data tracked separately
   - Resolution records include provenance context

### AI Prompt Template Example

```
You are analyzing PumpTwin telemetry data. The data provenance is: {provenance}

Based on the provenance, apply these rules:
- If provenance is EXTERNAL SIMULATOR: Full AI analysis permitted, use conformal RUL bands
- If provenance is BASELINE DATA: Limited analysis, single sample only, no trend evaluation
- If provenance is DATASET REPLAY: AI analysis with quality gate enforcement
- If provenance is HARDWARE: Full validation pending future integration

The data includes these channels (if present):
- flow_m3h, suction_kpa, discharge_kpa, vibration_mms, bearing_temp_c,
  motor_temp_c, fluid_temp_c, motor_current_a, speed_rpm, valve_pct,
  ambient_temp_c (note: voltage_v is NEVER invented, stays null if missing)

Diagnose component faults considering:
- CUSUM change-points
- Residual analysis (NPSH margin, pressure contradiction)
- Fault-specific diagnosis (bearing_wear, dead_head, cavitation, etc.)
- RUL with 80% conformal prediction bands
- What-if scenarios for maintenance decisions
```

---

*Provenance documentation generated for AI deep-project understanding (2026-12-23).*
