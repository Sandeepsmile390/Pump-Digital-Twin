# PumpTwin Inference Documentation

## 📋 Document Overview

This document provides a **deep understanding of the inference pipeline** in the PumpTwin digital twin system.
It covers anomaly detection, component diagnosis, remaining useful life (RUL) prediction with conformal
prediction bands, and 24-hour what-if maintenance scenario analysis. Designed for AI systems and
developers who need to understand the complete inference logic from raw telemetry to actionable insights.

## 🔍 Anomaly Detection Pipeline

### 1. Quality Gate Pre-Filtering

Before any inference runs, every incoming telemetry sample passes through the quality gate:

| Check | Description | Flag Behavior |
|-------|-------------|---------------|
| **Stale Detection** | Cadence-based: configurable `cadenceMs` (default: requires `operating_mode`) | `stale` flag if gap > cadence × required mode |
| **Duplicate Rejection** | Same timestamp as previous sample | `duplicate` flag |
| **Out-of-Order** | New timestamp younger than previous sample | `out_of_order` flag |
| **NaN/Infinity Rejection** | `flow_m3h: NaN`, `discharge_kpa: Infinity`, `bearing_temp_c: 999` | Record rejected, `ok: false` |
| **Missing Channel Policy** | `voltage_v`, `ambient_temp_c`, `valve_pct` never invented | Stay `null`, never generated | |

**Quality Gate Output:**

```javascript
{
  ok: true/false,          // overall quality status
  flags: ['stale', 'duplicate', 'out_of_order'] | [],  // array of failure flags
  details: {
    implausible: ['operating_mode'] | []  // implausible operating_mode values
  }
}
```

### 2. Engine Inference Step

If quality gate passes (`ok: true`), `PumpEngine.step(record)` runs:

| Output Field | Description | Type |
|--------------|-------------|------|
| `stage` | Inference stage: `nominal`, `data-quality`, `severe` | string |
| `diagnosis` | Array of detected fault objects | `[{id, checks, differential, ...}]` |
| `detection` | Anomaly detection results | `{multivariateScore, changePoints, channels, residuals}` |
| `quality` | Quality gate details | `{ok, flags, details}` |
| `rul` | Remaining useful life prediction | `{overall, lowerHours, upperHours, perChannel}` |
| `graph` | Sensor graph state | `{nodes, sensors, status}` |
| `whatIf` | What-if analysis summary | `{recommended, scenarios: []}` |

### 3. Anomaly Detection Components

#### A. CUSUM Change-Points

- **Purpose**: Detect sustained deviations from baseline
- **Implementation**: Cumulative sum of residuals with reference value
- **Behavior**: 
  - Accumulates during sustained anomalies (e.g., bearing wear)
  - Resets on return to nominal operation
  - Marks change-points where significance threshold exceeded
- **AI Integration**: Elevates multivariate anomaly score when change-points detected

#### B. Residual Analysis

| Residual Type | Formula | Significance |
|---------------|---------|--------------|
| `diffPressureKpa` | `discharge_kpa - suction_kpa` | Pressure differential analysis |
| `npshMarginKpa` | `NPSH margin calculation` | Cavitation risk assessment |
| `powerMismatch` | `measured vs. expected hydraulic power` | Power consistency check |

Each residual includes:
- Numerical score (`typeof 'number'`)
- Human-readable explain text (`typeof 'string'`)
- Signal classification (`'ok' | 'high' | 'elevated' | 'severe'`)

#### C. multivariate Anomaly Score

- **Formula**: Weighted combination of residual scores
- **Threshold**: `> 0.35` elevates anomaly detection (e.g., bearing wear case)
- **AI Integration**: Used as input feature for AI prediction models

### 4. Component Diagnosis

#### A. Diagnostic Object Structure

```javascript
{
  id: 'bearing_wear',          // fault code identifier
  checks: ['Inspect bearing', 'Check lubrication', ...],  // actionable checks
  differential: 'Why this hypothesis over others',  // explanatory text
  severity: 'WARNING' | 'FAULT' | 'CRITICAL',  // severity level
  confidence: 0.85,           // hypothesis confidence (0-1)
  confidenceType: 'heuristic-score' | 'calibrated',  // confidence type
  supportRatio: 0.72,         // how much top hypothesis leads over second
  rankingReason: 'Plain-language explanation of why this ranks #1'  // AI-generated
}
```

#### B. Diagnosis Ranking Algorithm

```javascript
// Diagnose.rank(scoredChannels) → ranked hypotheses
// Input: { vibration_mms: { score: 0.9, signal: 'severe' },
//          bearing_temp_c: { score: 0.78, signal: 'high' } }
// Output: [{ id: 'bearing_wear', confidence: 0.89, ... }, ...]
```

**Ranking Factors:**
1. **Absolute score magnitude** (higher = more likely)
2. **Score gap** between top and second hypothesis (`scoreGap > 0` required)
3. **Support ratio** (`supportRatio = topConfidence / secondConfidence`)
4. **Hypothesis spread** (confidence capped at 0.98 without variance adjustment)
5. **Provenance awareness** (EXTERNAL SIMULATOR vs. BASELINE DATA vs. DATASET REPLAY)
6. **HVAC/temperature correlation** (bearing_temp_c × vibration_mms synergy)

#### C. Confidence Type System

| Type | Description | Usage |
|------|-------------|-------|
| `heuristic-score` | Uncalibrated, based on score magnitudes | Default, no variance adjustment |
| `calibrated` | Adjusted based on hypothesis spread and variance | Used when confidence capped analysis needed |

#### C. Ranking Reason Generation

Plain-language explanation of why hypothesis ranks #1, e.g.:
- `"bearing wear scores (0.85, 0.78) significantly exceed unbalance scores (0.32, 0.28)"`
- `" cavitation indicated by NPSH margin 0.12 < threshold, vibration 11 mm/s > 8.5 mm/s"` 
- `"dead head confirmed: flow_m3h = 0 at 1800 RPM, routes to blocked discharge first"`

---

## ⏱ Remaining Useful Life (RUL) Prediction

### 1. Split-Conformal 80% Prediction Bands

**RUL Estimation Workflow:**

```
Ground Truth Wear Fraction → Split-Conformal Calibration → 80% Prediction Bands
       │                                              │
       ▼                                              ▼
Wear Fraction ∈ [0, 1] → Calibration Set → {lowerHours, overall, upperHours}
```

**Key Properties:**

| Property | Value | Description |
|----------|-------|-------------|
| `overall` | Point estimate | RUL in hours (best estimate) |
| `lowerHours` | Lower bound | 80% confidence lower limit |
| `upperHours` | Upper bound | 80% confidence upper limit |
| `ordering` | `lowerHours ≤ overall ≤ upperHours` | Always guaranteed |
| `intervalMethod` | `'ols+conformal'` | Method annotation for transparency |
| `perChannel` | Per-channel RUL estimates | `{channel: {value, intervalMethod}}` |

**Ordering Guarantee:** The 80% prediction bands always satisfy:
```javascript
late.rul.lowerHours <= late.rul.overall && late.rul.overall <= late.rul.upperHours
```

### 2. Wear Fraction Estimation

- **Range**: `0` (new pump) to `1` (end of life)
- **Ground Truth**: From simulated pump degradation models
- **Estimation**: Based on accumulated damage metrics:
  - Bearing temperature exceedance hours
  - Vibration energy accumulation
  - Motor current trend analysis
  - Start count × load factor products

### 3. RUL Channel Breakdown

```javascript
{
  perChannel: {
    bearing_temp_c: { value: 45.2, intervalMethod: 'ols+conformal' },
    vibration_mms: { value: 38.7, intervalMethod: 'ols+conformal' },
    diffPressureKpa: { value: 28.1, intervalMethod: 'ols+conformal' }
  },
  overall: 67.3,
  lowerHours: 52.1,
  upperHours: 82.7,
  intervalMethod: 'ols+conformal'
}
```

### 4. RUL Prediction Triggers

RUL prediction activates when:
- `baselineProgress === 1` (quality gate ready, typically after ~240 samples)
- Enough degradation data accumulated (typically faultStart > 100)
- System not in nominal/healthy state with no wear indicators

---

## 🔄 What-If Analysis (24-Hour Counterfactual Scenarios)

### 1. What-If Evaluation Structure

```javascript
{
  scenarios: [          // 4 deterministic scenarios
    { id: 'continue', projectedRulHours: 52.3, healthPct: 45, ... },
    { id: 'reduce_load', projectedRulHours: 78.6, healthPct: 52, ... },
    { id: 'replace', projectedRulHours: null, downtimeHours: 8, healthPct: 85, ... },
    { id: 'custom', ... }  // user-defined parameter set
  ],
  ranked: [scenarios sorted by desirability],
  note: 'SIMULATED - model outputs, not real-plant validation',
  recommended: 'continue' | 'reduce_load' | 'replace',
  provenance: 'MODEL COUNTERFACTUAL'
}
```

### 2. Scenario Definitions

| Scenario ID | Description | Key Parameters | Expected Outcome |
|-------------|-------------|----------------|-----------------|
| `continue` | Continue current operating conditions | Current RPM, flow, no changes | Baseline 24h projection |
| `reduce_load` | Reduce mechanical load | `speedPct: 85`, `flowPct: 90`, `ambientTempC: unchanged` | Improved healthPct, extended RUL |
| `replace` | Replace pump entirely | `downtimeHours: 8`, new pump assumed | healthPct resets to near-100% after downtime |
| `custom` | User-defined counterfactual | `speedPct`, `flowPct`, `ambientTempC` | Custom projections based on inputs |

### 3. Custom What-If Parameters

```javascript
{
  speedPct: number,        // Percentage of normal speed (e.g., 115 = 15% over)
  flowPct: number,         // Percentage of normal flow (e.g., 110 = 10% over)
  ambientTempC: number     // Ambient temperature shift (°C)
}
```

**Validation Rules:**
- `speedPct > 100` → increases wear rate, reduces RUL
- `flowPct > 100` → may indicate blockage or increased demand
- `ambientTempC > 30` → accelerates thermal degradation
- `healthPct` decreases with higher stress parameters
- `projectedRulHours` decreases as stress parameters increase

### 4. What-If Provenance

- All what-if scenarios labeled `provenance: 'MODEL COUNTERFACTUAL'`
- Never claim real-plant predictions
- Always accompanied by `note: 'SIMULATED - model outputs'`
- Used for decision support only, not as replacement for engineering inspection

---

## 📊 Diagnosis + RUL + What-If Integration

### End-to-End Workflow

```
Telemetry Sample → Engine.step() → 
  ├── Diagnosis (ranked hypotheses with checks) →
  │       └── Ranking reason + confidence + supportRatio
  ├── Anomaly Detection (CUSUM, residuals, multivariate score) →
  │               └── multivariateScore, changePoints, channel explanations
  ├── RUL Prediction (split-conformal 80% bands) →
  │               └── overallHours, lowerHours, upperHours, perChannel
  └── What-If Scenarios (4 deterministic 24h counterfactuals) →
              └── recommended, ranked scenarios, provenance tagged
```

### Integrated Output Example

```javascript
{
  stage: 'severe',
  diagnosis: [{
    id: 'bearing_wear',
    checks: ['Inspect bearing', 'Check lubrication level', 'Monitor vibration trend'],
    differential: 'Top hypothesis: bearing scores (0.85, 0.78) exceed unbalance (0.32, 0.28)',
    severity: 'CRITICAL',
    confidence: 0.89,
    confidenceType: 'heuristic-score',
    supportRatio: 2.84,
    rankingReason: 'bearing wear scores significantly exceed unbalance; npshMarginKpa = 0.12 (critical)'
  }],
  detection: {
    multivariateScore: 0.72,
    changePoints: [120, 121, 125],  // sample indices where CUSUM exceeded threshold
    channels: {
      vibration_mms: { score: 0.88, signal: 'severe', explain: 'Bearing wear elevates vibration' },
      bearing_temp_c: { score: 0.81, signal: 'high', explain: 'Elevated bearing temperature' }
    },
    residuals: {
      diffPressureKpa: { score: 0.67, explain: 'Pressure differential within normal range' },
      npshMarginKpa: { score: 0.15, explain: 'Critical NPSH margin indicates cavitation risk' }
    }
  },
  rul: {
    overall: 45.2,
    lowerHours: 32.1,
    upperHours: 58.7,
    intervalMethod: 'ols+conformal',
    perChannel: {
      bearing_temp_c: { value: 45.2, intervalMethod: 'ols+conformal' },
      vibration_mms: { value: 38.7, intervalMethod: 'ols+conformal' }
    }
  },
  whatIf: {
    scenarios: [
      { id: 'continue', projectedRulHours: 45.2, healthPct: 35, recommended: 'continue' },
      { id: 'reduce_load', projectedRulHours: 62.8, healthPct: 48, recommended: 'reduce_load' },
      { id: 'replace', projectedRulHours: null, downtimeHours: 8, healthPct: 88, recommended: 'replace' }
    ],
    ranked: ['reduce_load', 'continue', 'replace'],
    note: 'SIMULATED - model outputs, not real-plant validation',
    provenance: 'MODEL COUNTERFACTUAL'
  }
}
```

---

## 🎯 AI System Integration Considerations

### 1. Inference Mode Handling

| Mode | Behavior | AI Involvement |
|------|----------|----------------|
| `local` | Deterministic browser engine, no API calls | Full local inference (diagnosis, RUL, what-if) |
| `api` | On-demand proxy via `/api/analyze` | External AI (OpenAI-compatible) for assessment |
| `hybrid` | Local first, then AI enhancement | Local inference + AI enhancement layer |

### 2. Provenance-Aware Inference

AI systems must respect data provenance when processing PumpTwin telemetry:

```
If provenance === 'EXTERNAL SIMULATOR':
  - Full inference pipeline permitted
  - Conformal RUL bands active
  - What-if scenarios available
  - AI enhancement available (hybrid mode)

If provenance === 'BASELINE DATA':
  - Limited to single-sample analysis
  - No trend evaluation (only sample-level diagnosis)
  - RUL not applicable (insufficient data)
  - What-if not applicable

If provenance === 'DATASET REPLAY':
  - Full inference with quality gate enforcement
  - Conformal RUL bands active
  - What-if scenarios available
  - AI enhancement available (hybrid mode)

If provenance === 'HARDWARE':
  - Full validation pending future integration
  - Current: same as EXTERNAL SIMULATOR with additional disclaimer
```

### 3. Confidence Communication to AI

When AI requests PumpTwin inference, it receives:

```javascript
{
  detection: {
    multivariateScore: 0.72,          // 0-1 scale
    changePoints: [120, 121, 125],   // sample indices
    channels: {                       // scored channels
      vibration_mms: { score: 0.88, explain: '...', signal: 'severe' },
      bearing_temp_c: { score: 0.81, explain: '...', signal: 'high' }
    },
    residuals: {                      // residual analysis
      diffPressureKpa: { score: 0.67, explain: '...' },
      npshMarginKpa: { score: 0.15, explain: '...' }
    }
  },
  diagnosis: [{
    id: 'bearing_wear',
    confidence: 0.89,
    confidenceType: 'heuristic-score',
    supportRatio: 2.84,
    rankingReason: '...plain language explanation...',
    checks: ['Inspect bearing', '...'],
    severity: 'CRITICAL'
  }],
  rul: {
    overall: 45.2,
    lowerHours: 32.1,
    upperHours: 58.7,
    intervalMethod: 'ols+conformal',
    perChannel: { ... }
  },
  whatIf: {
    scenarios: [...],
    recommended: 'reduce_load',
    provenance: 'MODEL COUNTERFACTUAL'
  },
  baselineProgress: 1,  // 0.0-1.0, 1 = ready for full inference
  scoreGap: 0.11,       // top confidence - second confidence
  supportRatio: 2.84    // top confidence / second confidence
}
```

### 4. AI Prompt Template for PumpTwin Analysis

```
You are analyzing PumpTwin digital twin telemetry data. 
Provenance: {provenance}
Baseline Progress: {baselineProgress}
Score Gap: {scoreGap}
Support Ratio: {supportRatio}

Inference Results:
- Multivariate anomaly score: {multivariateScore}
- Top diagnosis: {diagnosis.id} (confidence: {diagnosis.confidence})
- RUL estimate: {rul.overall} hours ({rul.lowerHours}-{rul.upperHours} 80% band)
- Severity: {diagnosis.severity}
- What-if recommended: {whatIf.recommended}

Additional Context:
- Change points detected at samples: {detection.changePoints}
- Channel explanations: {detection.channels.vibration_mms.explain}, 
  {detection.channels.bearing_temp_c.explain}
- NPSH margin: {detection.residuals.npshMarginKpa.explain}
- Confidence basis: {diagnosis.rankingReason}

Task: Provide:
1. Validation of the diagnosis considering provenance
2. RUL band interpretation considering data quality
3. What-if scenario appropriateness given the provenance
4. Any alerts or recommendations for the operator
5. Confidence assessment and limitations given provenance
```

---

## ⚠️ Prototype Boundaries & Limitations

### What the Inference System DOES NOT Do

| Limitation | Description |
|------------|-------------|
| **No real hardware control** | Inference outputs are model-based, not command outputs |
| **No safety certification** | Outputs are illustrative, not validated for safety |
| **No real-plant validation** | All metrics from synthetic evaluator, not real-plant measurements |
| **No warranty or guarantee** | Model outputs may not match actual pump behavior |
| **No replacement for engineering inspection** | Inference supports, but does not replace, human expertise |

### What the Inference System DOES Provide

| Capability | Description |
|------------|-------------|
| **Decision support** | Diagnostic insights and maintenance recommendations |
| **Uncertainty quantification** | Conformal RUL bands with 80% confidence |
| **Anomaly detection** | CUSUM change-points and residual analysis |
| **Maintenance planning** | 24-hour what-if scenarios for decision support |
| **Pattern memory** | Anomaly deduplication and caps at 50 entries |
| **Provenance awareness** | Data origin tracking throughout inference pipeline |

---

## 📈 Inference Performance Metrics

### Synthetic Evaluation Results (`npm run evaluate`)

| Scenario | Precision | Recall | F1 | Healthy FAR | Latency | Diag Acc | RUL MAE |
|----------|-----------|--------|----|-------------|---------|----------|---------|
| Bearing wear, seed 42 | 99.6% | 82.8% | 90.4% | 0.67% | 34 min | 100.0% | 0.26 h |
| Bearing wear, seed 99 | 100.0% | 83.8% | 91.2% | 0.00% | 33 min | 100.0% | 0.26 h |
| Motor overload, seed 17 | 100.0% | 74.2% | 85.2% | 0.00% | 24 min | 100.0% | 0.72 h |
| Impeller degradation, seed 23 | 99.6% | 72.6% | 84.0% | 0.67% | 28 min | 100.0% | 1.17 h |
| Suction starvation, seed 31 | 100.0% | 75.5% | 86.0% | 0.00% | 12 min | 96.2% | 0.88 h |
| Late bearing wear, seed 5 | 100.0% | 86.4% | 92.7% | 0.00% | 16 min | 100.0% | 0.46 h |
| Healthy baseline, seed 8 | — | — | — | 0.00% | — | — | — |
| Sensor disruption (healthy), seed 7 | — | — | — | 0.00% | — | — | — |

**Sensor-event detection**: **89.7% F1** (100.0% precision, 81.3% recall)

### Key Performance Notes

- **Precision**: >99% on bearing/motor scenarios (very few false positives)
- **Recall**: 72-86% range (some mild cases may be missed)
- **F1**: 84-92% overall balance
- **Healthy FAR**: <1% (very few false alarms on healthy pumps)
- **Latency**: 12-34 minutes (Node.js synthetic evaluator, not real-time)
- **Diagnosis Accuracy**: 96-100% on faulted scenarios
- **RUL MAE**: 0.26-1.17 hours (mean absolute error vs. ground truth)

### Inference Timing

- **Local browser engine**: Real-time (per-sample, <100ms)
- **Synthetic evaluator (Node)**: 12-34 minutes per full run (batch processing)
- **AI API proxy**: Depends on external provider (configured via `.env`)
- **Conformal band computation**: Included in RUL estimation overhead

---

## 🔧 Inference Configuration

### `.env` Configuration Keys Affecting Inference

| Key | Default | Description |
|-----|---------|-------------|
| `API_MODE` | `hybrid` | `local`/`api`/`hybrid` - controls inference path |
| `FALLBACK_TO_LOCAL` | `true` | If AI API fails, use local algorithms |
| `TELEGRAM_COOLDOWN_SECONDS` | `30` | Deduplication cooldown for alert popups |
| `API_TIMEOUT_SECONDS` | `45` | External AI request timeout |

### Inference Mode Behavior

```powershell
# Local only (no API key required)
API_MODE=local
FALLBACK_TO_LOCAL=true

# External AI only (requires valid key)
API_MODE=api  
API_KEY=sk-...
FALLBACK_TO_LOCAL=false

# Local first, then AI enhancement (recommended)
API_MODE=hybrid
FALLBACK_TO_LOCAL=true
```

---

## 📚 Interconnected Documentation

This inference document should be read in conjunction with:

1. **ARCHITECTURE.md** - System architecture and data flow overview
2. **PROVENANCE.md** - Data origin tracking and provenance policies
3. **JUDGE_DEMO.md** - Step-by-step demonstration procedures and expected behaviors

---

*Inference documentation generated for AI deep-project understanding (2026-12-23).*
