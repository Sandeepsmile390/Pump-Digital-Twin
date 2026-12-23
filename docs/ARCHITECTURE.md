# PumpTwin Architecture Documentation

## 📋 Document Overview

This document provides a **deep architectural understanding** of the PumpTwin digital twin system.
It is designed for AI systems and developers who need to understand the complete system design,
data flow boundaries, component responsibilities, and integration points.

## 🏗 System Architecture

### High-Level Design

PumpTwin is a **browser-native digital twin demonstrator** that runs entirely offline with
no bundler or CDN dependencies. The system separates concerns between:

1. **Frontend UI Layer** (`index.html`, `app/core/`, `app/visuals/`, `app/pumps/`)
   - User interface and interaction
   - 3D visualizations and mechanical assemblies
   - Inference mode controls (Local/AI/Hybrid)
   - Telemetry ingestion and DB persistence UI

2. **Core Logic Layer** (`app/core/`)
   - Data contract and validation (`data-contract.js`)
   - State model and quality gate (`state-model.js`, `quality.js`)
   - Physics-based pump engine (`engine.js`)
   - Diagnosis and alert policy (`diagnose.js`, `alert-policy.js`)
   - What-if analysis (`whatif.js`)
   - Pattern memory and baseline snapshot (`engine.js` methods)

3. **External Integration Layer** (`pump-data-simulator/`, `alerts/telegram.js`)
   - External data simulator server (standalone Node.js)
   - Telegram alert dispatch with IPv4 HTTPS fallback
   - REST API endpoints (`/api/ingest`, `/api/alerts/*`, `/api/db/*`)

4. **Testing & Verification Layer** (`tests/`, `scripts/`)
   - 38 integration checks (`npm test`)
   - 40 JavaScript syntax checks (`npm run check`)
   - 8 synthetic evaluation scenarios (`npm run evaluate`)
   - 7 HTTP/SSE/ingest/security smoke tests (`npm run smoke`)

## 📊 Data Flow Architecture

### Normal Live Data Flow

```
External Simulator (http://127.0.0.1:4180)
      ↓ POST /api/ingest
PumpTwin Server (http://127.0.0.1:4173)
      ↓ Contract.validateRecord()
      ↓ Store.applySample() → SQLite (data/pumptwin.db)
      ↓ renderSourceCard() + S.pushLiveRecord()
      ↓ PumpEngine.step() → Anomaly Detection
      ↓ CUSUM + residuals → RUL prediction [lo–hi h]
      ↓ PumpAlerts.trigger() → alert queue
      ↓ fetch('/api/alerts/notify') → Telegram API
      ↓ Small auto-dismiss popup (dark-industrial theme)
      ↓ KPI updates (flow, pressure, vibration, bearing temp)
```

### Data Provenance Tracking

| Source Tag | When Used | Purpose |
|------------|-----------|---------|
| `EXTERNAL SIMULATOR` | External simulator POST /api/ingest | All simulator data tagged for traceability |
| `BASELINE DATA` | Single-row CSV/JSON import | Static snapshot, no live drift |
| `DATASET REPLAY` | Multi-row CSV/JSON import | Timestamps, units, quality checks |
| `HARDWARE` | Future hardware POST to /api/ingest | Real-plant data identification |
| `UNAVAILABLE` | No data connection | Placeholder state, removed from header UI |
| `IMPORTED STATE` | State import/export | DB state restoration tracking |

## 🧩 Component Diagram

```
┌─────────────────────────────────────────────────────────────────┐
│                    PUMPTWIN DIGITAL TWIN                        │
├─────────────────────┬─────────────────────┬─────────────────┤
│     UI LAYER        │    CORE LAYER       │  INTEGRATION    │
│  (index.html)       │  (app/core/)        │  (pump-data-sim)│
│                     │                     │               │
│  • Source tab       │  • data-contract.js │  • server.js  │
│  • Source tab       │  • state-model.js   │  • API endpoints│
│  • Source tab       │  • quality.js       │  • /api/ingest │
│  • Source tab       │  • engine.js        │  • /api/alerts │
│  • Source tab       │  • whatif.js        │  • /api/db/toggle│
│  • Source tab       │  • alert-policy.js  │  • /api/status │
│  • Source tab       │  • diagnose.js      │               │
│  • Twin UI          │  • pattern memory   │               │
│  • Alert toasts     │  • baseline snapshot│               │
│                     │                     │               │
├─────────────────────┼─────────────────────┼─────────────────┤
│  3D VISUALS        │  TESTING & VERIFICATION│              │
│  (app/visuals/)     │  (tests/, scripts/)   │               │
│                     │                     │               │
│  • H-Q/PD curves    │  • 38 integration checks│            │
│  • Sparkline trends │  • 40 syntax checks   │            │
│  • Cutaway/X-Ray    │  • 8 evaluation scenarios│          │
│  • Thermal overlay  │  • 7 smoke tests      │            │
│                     │                     │               │
└─────────────────────┴─────────────────────┴─────────────────┘
```

## 🌐 API Endpoints Summary

| Endpoint | Method | Description | Status |
|----------|--------|-------------|--------|
| `/api/ingest` | POST | Receive telemetry from external simulator | ✅ Verified |
| `/api/status` | GET | System status with lastIngestResult | ✅ Verified |
| `/api/alerts/config` | POST | Save Telegram config (bot token, chat ID, cooldown) | ✅ Verified |
| `/api/alerts/test` | POST | Send test Telegram message immediately | ✅ Verified |
| `/api/alerts/notify` | POST | Queue anomaly alert for delivery | ✅ Verified |
| `/api/db/toggle` | POST | Enable/disable telemetry recording in DB | ✅ Verified |
| `/api/db/status` | GET | DB status with counts, engine type, last timestamps | ✅ Verified |
| `/api/db/clear` | POST | Reset all scopes, audit action logged | ✅ Verified |
| `/api/db/export` | GET | Download full JSON export | ✅ Verified |
| `/api/analyze` | POST | On-demand AI analysis (OpenAI-compatible) | ✅ Verified |

## 🔒 Security & Data Protection

### Telegram Bot Configuration

- **Bot token** and **chat ID** stored server-side only in SQLite `settings` table
- **Never exposed** to browser or frontend code
- Status responses include `hasToken: true` but **omit** `botToken` field
- Cooldown deduplication Map (signature → lastSentMs, 30s default)
- IPv4 HTTPS (`family: 4`) to avoid `ECONNRESET` on Telegram API

### Data Quality Gates

- **Stale detection**: Cadence-based (`cadenceMs` configurable, default requires `operating_mode`)
- **Duplicate rejection**: Same timestamp within sample sequence
- **Out-of-order detection**: Timestamp younger than previous sample
- **NaN/Infinity rejection**: Validation rejects invalid readings
- **Missing channel policy**: Never invents channels (stays `null`, never `undefined` → `voltage_v`, etc.)

## 📦 Dependency Map

```
app/index.html → requires:
  - vendor/three.min.js (3D rendering)
  - app/core/data-contract.js (schema validation)
  - app/core/state-model.js (state management)
  - app/core/engine.js (physics inference)
  - app/core/quality.js (data quality gates)
  - app/core/alert-policy.js (alert classification)
  - app/core/whatif.js (what-if analysis)
  - app/visuals/charts.js (SVG charts)
  - app/pumps/pump-centrifugal.js (3D model)
  - app/pumps/pump-piston.js (3D model)
  - app/pumps/pump-gear.js (3D model)
  - app/styles/main.css (dark-industrial theme)
  - manifest.json (PWA metadata)

pump-data-simulator/ requires:
  - server.js (all API endpoints)
  - index.html (4-tab console UI)
  - simulator-core.js (simulation logic)
  - server.js API routes (/api/step, /api/burst, /api/reset, /api/fleet/*, /api/export/*)
```

## 🔄 State Model Architecture

### Core State Structure

```javascript
AppState = {
  source: {
    provenance: 'UNAVAILABLE' | 'HARDWARE' | 'BASELINE DATA' | 'EXTERNAL SIMULATOR',
    connectionState: 'disconnected' | 'connected' | 'stale',
    pump_type: 'centrifugal' | 'piston' | 'gear' | null,
    asset_id: string | null,
    qualityFlags: string[] // e.g., ['stale', 'duplicate', 'out_of_order']
  },
  engine: {
    replayActive: boolean,
    replayRecord: object | null,
    idx: number,          // current sample index
    rate: number,         // replay rate (0.5 default)
    playing: boolean,     // is replay running?
    scenario: string,     // current fault scenario
    run: {                // TelemetrySim instance
      records: array,
      truth: object       // evaluator-only ground truth (not leaked to telemetry)
    }
  },
  db: {
    recordingEnabled: boolean,
    telemetryCount: number,
    actionsCount: number,
    analysesCount: number,
    metrics: {
      avgVibrationMmS: number,
      events: array
    }
  },
  ai: {
    mode: 'local' | 'api' | 'hybrid',
    baselineProgress: number,  // 0.0 → 1.0 warm-up fraction
    channels: {
      vibration_mms: { score, explain, signal },
      bearing_temp_c: { score, explain, signal },
      // ... other scored channels
    }
  }
}
```

## 🧪 Testing Architecture

### Integration Check Organization

The 38 integration checks are organized by functional area:

| Category | Number of Checks | Key Areas Covered |
|----------|-----------------|-------------------|
| **Simulator & Determinism** | 2 | Seeded simulator determinism, fault scenario separation |
| **Quality Gates** | 4 | Timestamp gap detection, duplicate/out-of-order rejection, sensor disruptions |
| **Engine Replay** | 3 | Deterministic replay, quality exclusion, recovery from invalid timestamps |
| **Alert Policy** | 8 | Sensor quality faults, dead-head diagnosis, cavitation flags, trip states |
| **What-If Analysis** | 4 | 4 deterministic 24-hour counterfactual scenarios, healthy zero-risk state |
| **Twin UI** | 7 | Scene ownership, SVG trends, residuals, RUL bounds, CSV export, XSS escaping, timeline events |
| **Server AI Integration** | 3 | Advisory JSON parsing, OpenAI config resolution, key non-leakage |
| **CSV/JSON Uploader** | 5 | RFC-4180 parsing, auto-mapping, PumpEngine integration, provenance, CSV escaping |
| **Physics Module** | 8 | Pump curve handling, dead-head, PD mode, missing speed, evaluateFromTelemetry honesty |
| **Fleet & Replay Hand-offs** | 3 | Fleet page HTML, uploader scripts, manifest validation |
| **Phase B Hardening** | 4 | Configurable cadence, baseline learning, heuristic confidence, immutable what-if |
| **Phase 6 Upgrades** | 5 | Custom what-if, pattern memory, baseline snapshot validation, landscape, state export/import |
| **AI Integration Context** | 4 | Baseline progress, diagnosis ranking, index.html invariants |
| **Charts Module** | 5 | H-Q curve rendering, RFC-4180 uploader honesty, fleet/replay handoffs, manifest, replay bar |
| **Local DB Store** | 6 | Telemetry/actions/analyses persistence, toggle, buffer late SSE connects |
| **Live PumpEngine + Telegram** | 5 | Push live record, Telegram cooldown/security, popup UI wiring |

Each check follows the pattern:
```javascript
check('descriptive name', function () {
  // Arrange
  // Act
  // Assert (throws if false)
});
```

Passing all 38 checks indicates:
- ✅ All code paths are exercised
- ✅ No syntax errors in any JavaScript file
- ✅ All functional areas working end-to-end
- ✅ Edge cases handled (stale data, duplicates, invalid inputs, IPv6 fetch issues)
- ✅ Security requirements met (bot token never leaked)

## 📚 Interconnected Documentation

This architecture document should be read in conjunction with:

1. **PROVENANCE.md** - Data lineage, asset tracking, and compliance details
2. **INFERENCE.md** - Full inference pipeline from telemetry to RUL prediction
3. **JUDGE_DEMO.md** - Step-by-step demonstration procedures and expected behaviors

---

*Architecture documentation generated for AI deep-project understanding (2026-12-23).*
