# Asset, Dependency & Data Provenance

This file documents the origin, licensing, and engineering limitations of all code,
3D geometry, dependencies, and synthetic data used in PumpTwin.

## 1. Vendored Dependencies
| File | Library | Version | License | Notes |
|---|---|---|---|---|
| `vendor/three.min.js` | Three.js | r140 | MIT | Local UMD build for offline / `file://` support |
| `vendor/OrbitControls.js` | Three.js OrbitControls | r140 | MIT | Matching local addon copy |

No bundler, CDN, or runtime npm dependencies are required by the browser app.

## 2. 3D Pump Geometry & Visual Assets
- **Origin:** 100% procedurally authored inside `app/pumps/mat.js`, `pump-centrifugal.js`, `pump-piston.js`, and `pump-gear.js` plus canvas-generated textures (dial gauge faces, radial contact shadow, soft flow sprite).
- **External CAD / glTF models:** None. No commercial CAD or scraped 3D assets are bundled.
- **Accuracy caveat:** These assemblies are honest **illustrative cutaways**, not manufacturer-certified CAD replicas or CFD meshes.

## 3. Data Sources & Evaluation Boundaries
| Source | Location | Provenance Tag | Purpose |
|---|---|---|---|
| External Pump Data Simulator | `D:\Digital Twin\pump-data-simulator\` | `EXTERNAL SIMULATOR` | Separate standalone process for synthetic live streams & hidden-truth challenges |
| Offline Evaluator Generator | `sim/telemetry-sim.js` | `SIMULATED` (tests/eval only) | Deterministic synthetic scenarios with separate `truth[]` array; **not loaded by `index.html`** |
| User CSV / JSON Upload | `index.html` Source tab / `simulation-studio/upload.html` | `BASELINE DATA` / `DATASET REPLAY` | Single-row baseline snapshot or multi-row historical replay |
| Future Real Pump Gateway | `POST /api/ingest` (`schema_version: "1.0"`) | `HARDWARE` | Accepts real sensor telemetry without simulator-specific fields |

## 4. Public Technical References (not field validation)
- **DOE Fundamentals Handbook — Centrifugal Pumps:** affinity laws, pump/system curve intersection, and NPSH/cavitation concepts.
- **UNIDO Manual for Industrial Pump Systems Assessment and Optimization:** cautions that affinity-law savings depend on system static head.
- **NASA IMS Bearings / MIMII Pump Audio:** documented only as future public research datasets; **neither** is bundled here and neither represents this specific pump installation.
- **Conformal RUL bands (`core/rul.js`):** calibrated exclusively on synthetic trajectories via `npm run calibrate` — not validated against real plant failure histories.

## 5. Secrets & Privacy
- `.env` is excluded via `.gitignore`; `server.js` reads API credentials solely on the loopback server and never sends keys to the browser.
- `/api/health` never returns secret keys; `/.env` and dotfiles return HTTP `403`.

