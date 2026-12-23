# PumpTwin Architecture

This document reflects the active repository layout, data-source boundary, and runtime flow verified on 2026-12-23.

## Directory Layout

```text
D:\Digital Twin\
├── pump-data-simulator/       Standalone external synthetic telemetry simulator (port 4180)
│   ├── simulator-core.js      schema_version "1.0" generator + hidden-truth challenge export
│   ├── server.js              Independent HTTP/SSE server pushing to PumpTwin /api/ingest
│   └── index.html             Scenario & fault control console (provenance: EXTERNAL SIMULATOR)
└── www/pump-simulation/       Active Pump Digital Twin web app (port 4173)
    ├── index.html             Main 3D app shell (does NOT load sim/telemetry-sim.js)
    ├── fleet.html             Companion 6-asset fleet replay monitor
    ├── server.js              Static server + /api/health, /api/analyze, /api/ingest, /api/stream
    ├── package.json           Scripts: start, test, check, evaluate, calibrate, smoke, verify
    ├── .env.example           Safe config template (.env is gitignored)
    ├── app/
    │   ├── styles/            main.css, fleet.css
    │   ├── core/
    │   │   ├── data-contract.js   Shared schema_version "1.0" validator, unit conversion, CSV export
    │   │   ├── state-model.js     Separates source metadata, measuredState, derivedState, buffers
    │   │   ├── app-core.js        Three.js renderer, scene, lights, WebGL context-loss recovery
    │   │   ├── script.js          Single loop, source adapters, virtual preview, UI & camera presets
    │   │   ├── twin-ui.js         Replay controller and diagnostic panel renderer
    │   │   ├── inference.js       Local / AI / Hybrid advisory dialog & audit log
    │   │   └── fleet.js           Multi-asset replay orchestrator (fleet.html)
    │   ├── physics/physics.js     Curves, dead-head/PD models, evaluateFromTelemetry()
    │   ├── pumps/                 mat.js (gauges, valve, cowl, cutaway) + centrifugal/piston/gear
    │   └── visuals/               flow.js, audio.js, simulation-visuals.js
    ├── core/                      Pure DOM-free inference layer (browser AND Node)
    │   ├── schema.js              Telemetry fields, units, ranges, quality flags
    │   ├── quality.js             Data-quality gate (configurable cadence, duplicate/stuck/slew/mode)
    │   ├── graph.js               6-component asset health graph
    │   ├── detect.js              Per-mode frozen baseline + leaky CUSUM + residuals
    │   ├── diagnose.js            Evidence-weighted heuristic hypothesis ranking (uncalibrated)
    │   ├── rul.js                 Per-mode OLS + split-conformal RUL bounds
    │   ├── whatif.js              24 h deterministic counterfactuals from immutable snapshot
    │   └── engine.js              Per-record pipeline orchestrator (guards baseline learning)
    ├── sim/                       Offline test & evaluation harness (NOT loaded by index.html)
    │   ├── telemetry-sim.js       Deterministic synthetic generator with separate ground truth
    │   ├── evaluate.js            Multi-scenario offline evaluator
    │   └── calibrate-rul.js       Split-conformal RUL band calibration script
    ├── simulation-studio/         Companion launch & CSV/JSON upload pages
    ├── tests/integration-test.js  Node integration & invariant checks
    ├── scripts/                   check-syntax.js, smoke-http.js
    └── vendor/                    Local Three.js r140 + OrbitControls
```

## Runtime Data-Source Boundary

```mermaid
flowchart LR
  Ext["pump-data-simulator (4180)"] -->|"POST /api/ingest (EXTERNAL SIMULATOR)"| Srv["server.js"]
  Hw["Future Hardware Gateway"] -->|"POST /api/ingest (HARDWARE)"| Srv
  File["CSV/JSON Baseline or Replay Upload"] --> Contract["app/core/data-contract.js"]
  Srv -->|"SSE /api/stream?source=external"| Contract
  Contract --> State["app/core/state-model.js"]
  State --> Phys["app/physics/physics.js (evaluateFromTelemetry)"]
  State --> Eng["core/engine.js"]
  Eng --> Q["core/quality.js"]
  Q --> D["core/detect.js (pre-update score, guarded learn)"]
  D --> G["core/graph.js"]
  G --> Dx["core/diagnose.js (heuristic score)"]
  D --> R["core/rul.js (ols+conformal)"]
  R --> W["core/whatif.js (immutable snapshot)"]
  Phys --> Scene["3D Scene + Gauges + Overlays"]
  State --> Inf["app/core/inference.js (/api/analyze)"]
```

- Opening `index.html` with no connected feed shows `UNAVAILABLE` / `disconnected` — no synthetic live sensor readings are generated internally.
- Virtual preview (`Start preview`) is explicitly tagged `MODEL ESTIMATE` and locked whenever an external or dataset source is active.
- Ground truth for evaluation and Diagnostic Challenges is kept separate from inference inputs and never fed into diagnosis.
