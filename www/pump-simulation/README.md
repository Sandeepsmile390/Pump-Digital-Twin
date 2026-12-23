# PumpTwin — Explainable Digital Twin for Centrifugal, Piston & Gear Pumps

A browser-native **digital twin demonstrator** for centrifugal, triplex piston, and
external gear pumps. It separates supplied telemetry from model estimates, validates
data quality before inference, diagnoses component faults with inspectable evidence,
estimates remaining useful life with uncertainty bounds, and compares 24-hour
what-if maintenance choices.

Runs **offline** with no bundler or CDN dependencies.

> **Prototype boundary:** decision-support only. It does **not** control or actuate
> real hardware, certify safety, or replace engineering inspection. All synthetic
> evaluation metrics and preview calculations are **illustrative model outputs**,
> not validated real-plant measurements.

---

## 🛠 Tech Stack

| Layer | Technology |
|-------|-----------|
| **Frontend** | HTML5, CSS3, vanilla JavaScript (no bundler, no CDN) |
| **3D Graphics** | Three.js (`vendor/three.min.js`) |
| **Physics Engine** | Custom deterministic browser engine (`app/core/engine.js`) |
| **Data Contract** | `app/core/data-contract.js` with RFC-4180 CSV parser |
| **State Management** | `app/core/state-model.js` |
| **Inference & Diagnosis** | `app/core/quality.js`, `app/core/alert-policy.js`, `app/core/diagnose.js` |
| **What-If Analysis** | `app/core/whatif.js` with conformal RUL bands |
| **Pattern Memory** | Engine pattern deduplication, caps at 50 entries |
| **Database** | SQLite (`data/pumptwin.db`) via Node 22+ `node:sqlite` with JSON-file fallback (`db/store.js`) |
| **Telegram Alerts** | Server-side dispatcher (`alerts/telegram.js`) with IPv4 HTTPS fallback, cooldown deduplication |
| **External Simulator** | Standalone Node.js server (`pump-data-simulator/server.js`) with 4-tab console |
| **Testing** | `npm test` (38 integration checks), `npm run check` (40 syntax), `npm run smoke` (7 HTTP/SSE), `npm run evaluate` (8 scenarios) |
| **Documentation** | `docs/ARCHITECTURE.md`, `docs/PROVENANCE.md`, `docs/INFERENCE.md`, `docs/JUDGE_DEMO.md` |

---

## 🚀 Quick Start

### 1. Start the Pump Digital Twin (`http://127.0.0.1:4173`)

```powershell
cd "D:\Digital Twin\www\pump-simulation"
npm start
```

On first load with no feed connected, raw sensor channels show `—` and provenance is
`UNAVAILABLE`. No fake live telemetry or in-app fault injection runs inside `index.html`.

### 2. Optional: Start the Standalone External Data Simulator (`http://127.0.0.1:4180`)

```powershell
cd "D:\Digital Twin\pump-data-simulator"
node server.js
```

Pick a synthetic scenario (`Normal BEP`, `Dead-Head Shutoff`, `Suction Cavitation`,
`Bearing Overheat`, `Noisy Sensor Fault`, `Motor Overload`, `Impeller Degradation`),
click **Start stream**, then click **Connect External Feed** inside PumpTwin's **Source** tab.
Every record arrives tagged `EXTERNAL SIMULATOR`. Stopping the simulator freezes the
last valid sample and marks the feed `stale` without inventing new readings.

### 3. Import Baseline / Replay / Challenge Files

Inside PumpTwin's top-left **Source** tab (or [`simulation-studio/upload.html`](simulation-studio/upload.html)):

- **Single-row CSV/JSON** → static `BASELINE DATA` snapshot (no fake live drift).
- **Multi-row CSV/JSON** → `DATASET REPLAY` with timestamps, units, and quality checks.
- **Hidden-truth challenge JSON** (exported from `pump-data-simulator`) → unlocks
  **Diagnostic Challenge**; ground truth stays hidden until you submit a diagnosis.

### 4. Future Hardware Integration

`POST` versioned `schema_version: "1.0"` JSON packets (with `provenance: "HARDWARE"`) to
`http://127.0.0.1:4173/api/ingest`. See [`app/core/data-contract.js`](app/core/data-contract.js)
and [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md).

---

## ⚙️ Verification Commands & Latest Observed Results

Run from `D:\Digital Twin\www\pump-simulation`:

```powershell
npm test        # 38 integration checks (PASS)
npm run check   # 40 active JS syntax checks incl. external simulator (PASS)
npm run evaluate # 8 synthetic evaluation scenarios (PASS)
npm run smoke   # 7 HTTP/SSE/ingest/security/AI proxy smoke checks (PASS)
```

---

## 📊 Latest Synthetic Evaluator Metrics (`npm run evaluate`, Node runtime; **not** real-plant validation)

| Scenario | Precision | Recall | F1 | Healthy FAR | Latency | Diag Acc | RUL MAE |
|---|---:|---:|---:|---:|---:|---:|---:|
| Bearing wear, seed 42 | 99.6% | 82.8% | 90.4% | 0.67% | 34 min | 100.0% | 0.26 h |
| Bearing wear, seed 99 | 100.0% | 83.8% | 91.2% | 0.00% | 33 min | 100.0% | 0.26 h |
| Motor overload, seed 17 | 100.0% | 74.2% | 85.2% | 0.00% | 24 min | 100.0% | 0.72 h |
| Impeller degradation, seed 23 | 99.6% | 72.6% | 84.0% | 0.67% | 28 min | 100.0% | 1.17 h |
| Suction starvation, seed 31 | 100.0% | 75.5% | 86.0% | 0.00% | 12 min | 96.2% | 0.88 h |
| Late bearing wear, seed 5 | 100.0% | 86.4% | 92.7% | 0.00% | 16 min | 100.0% | 0.46 h |
| Healthy baseline, seed 8 | — | — | — | 0.00% | — | — | — |
| Sensor disruption (healthy), seed 7 | — | — | — | 0.00% | — | — | — |

Sensor-event detection (upstream quality labels stripped): **89.7% F1** (100.0% precision, 81.3% recall).

---

## 🏗 Key Features

### 3D Mechanical Assemblies (`app/pumps/`)

- **Centrifugal:** expanding spiral volute casing with solid closed front/back cover plates,
  6 swept impeller vanes, grounded cast pedestals, floor-flush skid feet, anchor/flange hex bolts,
  mechanical seal sleeve, pillow-block bearing housing, flexible shaft coupling, vented TEFC rear
  motor fan cowl, discharge butterfly valve (`0%` open → `100%` closed), calibrated `0..maxBar`
  `bar(g)` suction & discharge dial gauges (exponentially damped 270° CW sweep), and grounded
  conduit clearing the motor shell, cooling fins, and rear cowl with distinct `L1/L2/L3` conductors.
- **Triplex Piston & External Gear:** crank–slider kinematics and counter-rotating meshing gears
  with floor-flush feet, flange bolts, TEFC rear fan cowls, and calibrated dial gauges.

### Inspection & Ergonomics

- **Cutaway / X-Ray slider** (`0–100%`, `X` key) hiding internal flow behind the solid
  casing at `0%` (`depthTest = true`) and restoring exact material state when turned off.
- **Thermal overlay** (`T` key) with fixed `25–150 °C` scale (`top: 64px; right: 16px; z-index: 20`)
  and neutral base material when temperature is unavailable.
- **Camera presets** (`Overview`, `Impeller Eye`, `Bearing & Seal`, `Motor Drive`, `Reset View`),
  toggleable **3D Annotations** popover, collapsible left panel (`H` key), drag-fading orbit hint
  (restorable via `?`), **Telemetry / Source** sticky accessible tabs, paired numeric slider inputs,
  bounded 60 s **Telemetry Trends** drawer, and RFC-4180 escaped **CSV/JSON export**.

### Inference Modes (`Local` / `AI` / `Hybrid`)

- **Local:** deterministic browser engine (works offline, no API key required).
- **AI / Hybrid:** on-demand proxy via `/api/analyze` supporting OpenAI-compatible Chat Completions
  or OpenAI Responses API configured through `.env` (see `.env`). Falls back transparently
  to an explicitly labeled local fallback when unreachable.

### Companion Pages

- [`simulation-studio/index.html`](simulation-studio/index.html) — Live, Replay, and Upload setup
- [`fleet.html`](fleet.html) — 6-asset fleet replay monitor ranked by urgency & conformal RUL bound

---

## 📁 Project Structure

```
d:\Digital Twin\www\pump-simulation\
├── index.html              # Main application entry point
├── package.json            # Project dependencies & scripts
├── .env                    # Configuration (Telegram bot, API settings)
├── manifest.json           # PWA manifest
├── scripts/                # check-syntax.js, smoke-http.js
├── tests/                  # integration-test.js (1272 lines, 38 checks)
├── db/                     # SQLite store (store.js)
├── alerts/                 # telegram.js - server-side dispatcher
├── app/
│   ├── core/               # data-contract, state-model, quality, engine,
│   │   ├── whatif, alert-policy, diagnose, twin-ui
│   │   └── charts.js
│   ├── visuals/            # charts module, simulation-visuals.js
│   ├── pumps/              # centrifugal, piston, gear models (mat.js, pump-*.js)
│   └── styles/             # main.css
├── sim/                    # telemetry-sim.js
├── simulation-studio/        # upload.html, index.html
├── fleet.html              # 6-asset fleet replay monitor
├── docs/                   # ARCHITECTURE.md, PROVENANCE.md, INFERENCE.md, JUDGE_DEMO.md
├── pump-data-simulator/    # External simulator (server.js, index.html, simulator-core.js)
└── vendor/                 # three.min.js
```

---

## 📚 Documentation

- [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) — Active layout and data-source boundary diagram
- [`docs/PROVENANCE.md`](docs/PROVENANCE.md) — Asset, dependency, licensing, and dataset provenance
- [`docs/INFERENCE.md`](docs/INFERENCE.md) — Detection, diagnosis, conformal RUL, and what-if methods
- [`docs/JUDGE_DEMO.md`](docs/JUDGE_DEMO.md) — Demonstration walkthrough notes

---

## 🔧 Configuration (`.env`)

Copy `.env.example` to `.env` and fill in your own local credentials (never commit `.env` or real tokens):

```ini
# API Configuration
API_ENABLED=false
API_KEY=<your-api-key>
API_PROVIDER=OpenAI Compatible
API_MODE=hybrid
API_ENDPOINT=https://api.openai.com/v1
API_MODEL=auto/chat:free
API_TIMEOUT_SECONDS=45
FALLBACK_TO_LOCAL=true

# Telegram anomaly alert bot (local only; gitignored)
TELEGRAM_ENABLED=false
TELEGRAM_BOT_TOKEN=<your-telegram-bot-token>
TELEGRAM_CHAT_ID=<your-telegram-chat-id>
TELEGRAM_COOLDOWN_SECONDS=30
```

---

## ✅ Verified Integration Results

| Test Suite | Result |
|------------|--------|
| `npm test` | **38/38 integration checks** ✓ |
| `npm run check` | **40/40 JavaScript syntax** ✓ |
| `npm run evaluate` | **8/8 synthetic evaluation scenarios** ✓ |
| `npm run smoke` | **7/7 HTTP/SSE/ingest/security/AI proxy** ✓ |

**Live data flow confirmed:** Simulator `POST /api/ingest` → DB store + KPI updates + alert queue
**Telegram delivery verified:** End-to-end delivery confirmed via local `.env`
**Virtual starter unlock fix:** disconnect → `Start preview` works cleanly

---

Generated: 2026-12-23
