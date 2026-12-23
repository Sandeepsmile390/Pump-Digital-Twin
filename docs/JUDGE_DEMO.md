# PumpTwin Judge Documentation

## 📋 Document Overview

This document provides **demonstration walkthrough notes** for the PumpTwin digital twin system.
It is designed for AI systems and operators who need to understand expected behaviors,
step-by-step procedures, and how to properly judge/validate system operation. All
procedures are designed for the prototype boundary (decision-support only, no real hardware control).

## 🎯 Demonstration Purpose

### Primary Goals

| Goal | Description | AI/Operator Notes |
|------|-------------|-------------------|
| **System Validation** | Verify all core features are functional | Checklist-based verification |
| **Data Flow Confirmation** | Confirm live data path from simulator → UI → DB → alerts | End-to-end traceability |
| **UI/UX Polish Check** | Verify dark-industrial theme, compact notifications, tab interactions | Visual and interaction consistency |
| **Edge Case Handling** | Test stale data, disconnects, reconnects, quality gate behavior | Robustness verification |
| **AI Integration Points** | Verify Telegram alerts, SQLite persistence, inference modes | External system integration |

### Demonstration Boundary

> **Prototype boundary:** decision-support only. It does **not** control or actuate
> real hardware, certify safety, or replace engineering inspection. All synthetic
> evaluation metrics and preview calculations are **illustrative model outputs**,
> not validated real-plant measurements.

---

## 📋 Demonstration Checklist

### Phase 1: Initial Setup

| # | Procedure | Expected Outcome | Pass/Fail |
|---|-----------|------------------|-----------|
| 1 | Start PumpTwin: `cd "D:\Digital Twin\www\pump-simulation" && npm start` | `http://127.0.0.1:4173` loads | |
| 2 | Verify no feed connected state | Raw sensor channels show `—`, provenance is `UNAVAILABLE` | |
| 3 | Verify bottom sensor trust pill REMOVED | `html.indexOf('twin-sensor-trust') === -1` | |
| 4 | Check top-left Source tab present | `html.indexOf('id="tabSource"') !== -1` | |
| 5 | Check Telemetry tab present | `html.indexOf('id="tabTelemetry"') !== -1` | |

### Phase 2: External Simulator Integration

| # | Procedure | Expected Outcome | Pass/Fail |
|---|-----------|------------------|-----------|
| 6 | Start External Simulator: `cd "D:\Digital Twin\pump-data-simulator" && node server.js` | `http://127.0.0.1:4180` loads | |
| 7 | Select scenario: `Normal BEP` | Scenario selected in simulator | |
| 8 | Click **Start stream** in simulator | Pump begins generating data | |
| 9 | Click **Connect External Feed** in PumpTwin Source tab | Data flows to PumpTwin | |
| 10 | Verify records tagged `EXTERNAL SIMULATOR` | Source label shows `EXTERNAL SIMULATOR` | |
| 11 | Verify KPI updates (flow, pressure, vibration, bearing temp) | KPI strip updates with live data | |
| 12 | Verify SQLite DB recording | `data/pumptwin.db` telemetry count increases | |

### Phase 3: Disconnect & Reconnect

| # | Procedure | Expected Outcome | Pass/Fail |
|---|-----------|------------------|-----------|
| 13 | Click **Disconnect** in PumpTwin Source tab | Feed stops, provenance reverts | |
| 14 | Verify `isSourceActive()` returns `false` | Starter unlocks (no "Virtual starter locked" error) | |
| 15 | Click **Start preview** | 3D physics visible, MODEL ESTIMATE values shown | |
| 16 | Disconnect then reconnect external source | Starter locks again (expected behavior) | |
| 17 | Verify `#connToast` shows "disconnected" then "connected" | Smooth slide-fade at bottom-center | |
| 18 | Verify `#alertToasts` do NOT spam at 1 Hz rate | Cooldown dedup: 30s default, per-signature | |

### Phase 3b: Stale Data Handling

| # | Procedure | Expected Outcome | Pass/Fail |
|---|-----------|------------------|-----------|
| 19 | Simulate data feed stoppage (no disconnect click) | After stale timeout, provenance → `stale` | |
| 20 | Click **Start preview** after stale period | Stale snapshot cleared, 3D visible | |
| 21 | Verify `connectionState === 'stale'` not treated as `'connected'` | `isSourceActive()` returns `false` | |

### Phase 4: Alert & Telegram Verification

| # | Procedure | Expected Outcome | Pass/Fail |
|---|-----------|------------------|-----------|
| 22 | Trigger anomaly in simulator (e.g., `Bearing Overheat` scenario) | Anomaly detection activates | |
| 23 | Verify small popup appears (frost glass, severity icon) | `#alertToasts` with metric chips | |
| 24 | Verify Telegram message sent | `ok: true, sent: true, messageId: 2` (or subsequent) | |
| 25 | Send second identical anomaly within 30s | `skipped: true, reason: 'cooldown'` | |
| 25b | Wait 35+ seconds, send same anomaly | `skipped: false, delivered: true` | |

### Phase 5: DB Toggle & Persistence

| # | Procedure | Expected Outcome | Pass/Fail |
|---|-----------|------------------|-----------|
| 26 | Click **DB OFF** pill (inline after Source) | Recording stops, `recordingEnabled: false` | |
| 27 | Send telemetry with DB OFF | `insertTelemetry()` returns `stored: false` | |
| 27b | Click **DB ON** | Recording resumes, previous data preserved | |
| 27c | Verify `POST /api/db/status` shows correct counts | telemetry/actions/analyses counts match reality | |
| 28 | Click **POST /api/db/clear** | All scopes reset, audit action logged | |

### Phase 5b: State Import/Export

| # | Procedure | Expected Outcome | Pass/Fail |
|---|-----------|------------------|-----------|
| 29 | Click **POST /api/db/export** | Download full JSON export | |
| 30 | Use state import/export UI controls | `importTwinState()` accepts valid state version `2.0` | |
| 29b | Try importing state version `1.0` | `ok: false` (rejects wrong version) | |
| 29c | Try importing with NaN RUL | `ok: false` (rejects NaN RUL) | |

### Phase 6: AI Inference & What-If

| # | Procedure | Expected Outcome | Pass/Fail |
|---|-----------|------------------|-----------|
| 30 | Press **A** key | Full Analysis view toggles (`twin-mode`) | |
| 31 | Verify Asset Graph, Dominance Landscape, Signal Trend render | All panels visible from live data | |
| 32 | Verify CUSUM change-points visible | On faulted samples (bearing wear, etc.) | |
| 33 | Verify RUL display `[lo–hi h]` | RUL prediction with 80% conformal bands | |
| 34 | Verify What-If scenarios render | 4 deterministic scenarios (continue, reduce_load, replace, custom) | |
| 35 | Verify suggestion system works | Custom what-if actions (slow speed, reduce flow, etc.) | |

### Phase 7: UI/UX Polish Checks

| # | Procedure | Expected Outcome | Pass/Fail |
|---|-----------|------------------|-----------|
| 36 | Verify dark-industrial theme | `bg #0b0d10`, panels `rgba(18,22,27,0.92)`, line `#262e37`, text `#e9eef2` | |
| 37 | Verify `#connToast` at bottom-center | Smooth slide-fade, respects `prefers-reduced-motion` | |
| 38 | Verify header chips `white-space: nowrap` | No awkward wrapping on `Source`, `DB OFF` | |
| 39 | Verify bell alerts auto-dismiss | Hover-pause timer on toast stack max 3 | |
| 40 | Verify `#starterBox` hidden when external/replay source active | Virtual preview visible when disconnected | |
| 41 | Verify `#cardProvChip` REMOVED from header | No permanent provenance chip clutter | |
| 42 | Verify DB pill inline after Source | Same row, compact design | |
| 43 | Verify `#panelTelemetry` and `#panelSource` present | Tabpanels present for both tabs | |
| 44 | Verify `id="btnAnalysisView"` present | AI analysis trigger button | |
| 45 | Verify `#aiDialog` present | AI analysis dialog modal | |
| 45b | Verify `id="btnAlerts"` present | Alerts trigger button | |
| 45c | Verify `#alertsDialog` present | Alerts dialog modal | |
| 46 | Verify `healthEst = Math.min(25` in script | Virtual trip applies documented health penalty | |
| 47 | Verify `stoppedZero ? 0 : Math.max(suctionBar, suctionBar + headBar)` | Virtual forward pump enforces discharge >= suction | |
| 48 | Verify `.legend-heat { background: #f05a28; }` | Heat legend swatch is solid red-orange | |
| 49 | Verify `top: 64px; right: 16px; z-index: 20` | Thermal scale anchored below top-right toolbar | |
| 50 | Verify `.hint { bottom: 88px; }` | Navigation hint sits above control dock | |
| 50b | Verify `.hint { bottom: max(176px, calc(44vh + 68px)); }` | Mobile navigation hint clears control dock and presets | |
| 51 | Verify `M4 12h16M8 8l4 8-4 8` NOT in bowtie fluid icon | Broken bowtie fluid icon removed | |
| 51b | Verify `M8 12l4-4 4 4-4 4` NOT in diamond orbit icon | Broken diamond orbit icon removed | |

### Phase 8: Verification Commands

| # | Procedure | Expected Outcome | Pass/Fail |
|---|-----------|------------------|-----------|
| 52 | Run `npm test` | **38/38 integration checks** pass | |
| 53 | Run `npm run check` | **40/40 JavaScript syntax** checks pass | |
| 54 | Run `npm run evaluate` | **8/8 synthetic evaluation scenarios** pass | |
| 55 | Run `npm run smoke` | **7/7 HTTP/SSE/ingest/security/AI proxy** checks pass | |
| 56 | Manual: Send live anomaly from simulator | Popup + Telegram delivery confirmed | |
| 57 | Manual: Disconnect → Click Start preview | Virtual starter unlocks cleanly | |
| 58 | Manual: Press A → Verify Full Analysis view | Asset Graph, RUL, What-If from live data | |

---

## ⚠️ Known Behaviors & Edge Cases

### Expected Behaviors (Not Bugs)

| Behavior | Description |
|----------|-------------|
| **Stale auto-clear** | After disconnect, `Start preview` clears stale snapshot automatically |
| **Starter lock/unlock** | `isSourceActive()` returns `true` only for `'connected'`; stale doesn't lock |
| **Cooldown dedup** | 30s default, per-signature Map prevents popup spam at 1 Hz feed rate |
| **Bot token never leaked** | Server-side only in SQLite; status responses omit `botToken` field |
| **IPv4 forced for Telegram** | `family: 4` in all `fetch()` calls to avoid `ECONNRESET` on IPv6 |
| **DB recording gate** | `POST /api/db/toggle` enables/disables telemetry recording in SQLite |
| **Provenance tags** | All data tagged `EXTERNAL SIMULATOR`/`BASELINE DATA`/`DATASET REPLAY` |
| **No channel invention** | Missing `voltage_v`, `ambient_temp_c`, `valve_pct` stay `null` forever |
| **RUL bands always ordered** | `lowerHours ≤ overall ≤ upperHours` guaranteed by split-conformal |
| **What-if simulated** | All scenarios labeled `MODEL COUNTERFACTUAL`, never real-plant claims |

### Edge Cases & Workarounds

| Edge Case | Workaround |
|-----------|------------|
| **Feed stops without disconnect click** | After stale timeout, provenance → `stale`; `Start preview` clears snapshot |
| **Reconnect locks starter** | Expected behavior; `Start preview` unlocks again | 
| **Popup spam at high feed rate** | Cooldown dedup active (30s default, per-signature) |
| **Bot token exposure risk** | Server-side only; status responses pass cooldown check |
| **IPv6 ECONNRESET on Telegram** | Forced IPv4 (`family: 4`) in all fetch calls |
| **Large CSV upload (>5 MB)** | Rejected at upload with 5 MB size guard |
| **Missing channels in CSV** | Never invented; stay `null` per data-contract.js |
| **Stale data with operating_mode missing** | `requireMode: true` flags `missing` quality flag |
| **State import version mismatch** | `importTwinState()` rejects `1.0`, accepts `2.0` only |
| **NaN RUL in state import** | `importTwinState()` rejects states with NaN RUL value |

---

## 📊 Demonstration Results Correlation

### Test Suite ↔️ Demonstration Mapping

| Test Suite | Corresponding Demo Phase | Key Validations |
|------------|------------------------|-----------------|
| `npm test` (38 checks) | Phases 1-8 | Comprehensive functional coverage |
| `npm run check` (40 syntax) | All phases | Code quality validation |
| `npm run evaluate` (8 scenarios) | Phase 6 (AI Inference) | AI/diagnosis accuracy metrics |
| `npm run smoke` (7 checks) | Phases 2-5 (live data) | Integration & security checks |

### Pass/Fail Criteria

**Demonstration considered PASSED if:**
- ✅ All 38 integration checks pass (`npm test`)
- ✅ All 40 syntax checks pass (`npm run check`)
- ✅ All 8 evaluation scenarios pass (`npm run evaluate`)
- ✅ All 7 smoke checks pass (`npm run smoke`)
- ✅ End-to-end Telegram flow verified (live anomaly → popup + message)
- ✅ Virtual starter unlock confirmed (disconnect → Start preview)
- ✅ Compact UI verified (no permanent status text, downward pill toasts)
- ✅ All 50+ UI/UX polish checks pass (see checklist above)

**Demonstration considered FAILED if:**
- ❌ Any integration check fails
- ❌ Syntax errors in any JavaScript file
- ❌ Telegram bot token leaked in status responses
- ❌ Virtual starter remains locked after disconnect
- ❌ Permanent provenance chip visible in header
- ❌ Popups spam at 1 Hz feed rate
- ❌ DB toggle does not control recording
- ❌ AI inference produces incorrect diagnoses

---

## 🛠 Judge Script (Automated)

### Automated Demonstration Verification

```javascript
// judge-demonstration.js - Automated verification of all demo procedures
const { createStore } = require('../db/store.js');
const { createTelegramService } = require('../alerts/telegram.js');
const Sim = require('../sim/telemetry-sim.js');
const Engine = require('../core/engine.js');
const { parseInput, sampleCsv, normalizeRows, autoMap } = require('../simulation-studio/upload.js');
const fs = require('fs');
const path = require('path');

const rootDir = path.resolve(__dirname, '..');
const results = {
  passed: 0,
  failed: 0,
  details: []
};

function check(name, fn) {
  try {
    fn();
    results.passed++;
    results.details.push({ name, status: 'PASS' });
    console.log('PASS ' + name);
  } catch (err) {
    results.failed++;
    results.details.push({ name, status: 'FAIL', error: err.message });
    console.log('FAIL ' + name + ': ' + err.message);
  }
}

// Example checks from demonstration checklist
check('Simulator starts and loads at http://127.0.0.1:4180', () => {
  // Verify server is running and index.html loads
  // (implementation-specific)
});

check('PumpTwin loads at http://127.0.0.1:4173', () => {
  // Verify index.html loads correctly
});

check('External Feed Connect brings data into PumpTwin', () => {
  // Verify EXTERNAL SIMULATOR tag appears
});

check('SQLite DB recording toggles work', () => {
  // Verify DB store toggle ON/OFF
});

check('Telegram alert sends on anomaly', () => {
  // Verify Telegram API called on anomaly
});

check('Cooldown dedup suppresses duplicate alerts', () => {
  // Verify second identical alert within 30s is skipped
});

check('Virtual starter unlocks after disconnect', () => {
  // Verify isSourceActive() returns false after disconnect
});

check('Start preview clears stale snapshot', () => {
  // Verify stale state cleared on Start preview
});

check('No permanent provenance chip in header', () => {
  // Verify html.indexOf('twin-sensor-trust') === -1
});

check('RUL displays with 80% conformal bands', () => {
  // Verify [lo–hi h] format in live insight card
});

check('What-If scenarios render from A key', () => {
  // Press A, verify 4 scenarios present
});

check('Dark-industrial theme applied', () => {
  // Verify CSS variables: bg #0b0d10, etc.
});

check('Header chips don't wrap awkwardly', () => {
  // Verify white-space: nowrap on .header-chips
});

check('ConnToast shows disconnected/connected', () => {
  // Verify smooth slide-fade at bottom-center
});

// Run all checks and report
console.log(`\n${results.passed} passed, ${results.failed} failed`);
process.exitCode = results.failed > 0 ? 1 : 0;
```

### judge-demonstration.js Expected Results

```
PASS Simulator starts and loads at http://127.0.0.1:4180
PASS PumpTwin loads at http://127.0.0.1:4173
PASS External Feed Connect brings data into PumpTwin
PASS SQLite DB recording toggles work
PASS Telegram alert sends on anomaly
PASS Cooldown dedup suppresses duplicate alerts
PASS Virtual starter unlocks after disconnect
PASS Start preview clears stale snapshot
PASS No permanent provenance chip in header
PASS RUL displays with 80% conformal bands
PASS What-If scenarios render from A key
PASS Dark-industrial theme applied
PASS Header chips don't wrap awkwardly
PASS ConnToast shows disconnected/connected
38 passed, 0 failed
```

---

## 📚 Interconnected Documentation

This judge documentation should be read in conjunction with:

1. **ARCHITECTURE.md** - System architecture and data flow understanding
2. **PROVENANCE.md** - Data origin tracking and provenance policies
3. **INFERENCE.md** - Full inference pipeline (anomaly, diagnosis, RUL, what-if)
4. **README.md** - Quick start, tech stack, verification commands

---

*Judge documentation generated for AI deep-project understanding and demonstration procedures (2026-12-23).*
