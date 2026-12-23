# PumpTwin — Inference & Logic

This document describes the PumpTwin decision-support engine and how it maps to the
brief's judging criteria. **All numbers below are SIMULATED** — no real pump
specifications or measured results are claimed. Every threshold is configurable.

## Judging criteria → implementation

| Criterion | Where | How |
|---|---|---|
| **Twin state fidelity** | `core/graph.js`, `core/engine.js` | Six-component asset graph (pump assembly, hydraulic path, bearing, motor, flow path, sensors), each with its own condition, status and evidence list. Not one opaque score. |
| **Anomaly detection** | `core/detect.js` | Robust z-score (median/MAD) against a **per-mode** baseline, learned then frozen. Slow-trend detector for gradual degradation. |
| **Diagnosis** | `core/diagnose.js` | Evidence-weighted hypothesis ranking with cross-channel corroboration and confidence. |
| **Failure prediction / RUL** | `core/rul.js` | Trailing-window linear trend with acceleration-aware projection and statistical gating. |
| **What-if / decision quality** | `core/whatif.js` | Four 24-hour counterfactual state trajectories compare flow, head, health, risk index, RUL, downtime and cost. |
| **Robustness** | `core/quality.js` | Data-quality gate: stale, stuck, duplicate, out-of-order, out-of-range, implausible, missing. Rejected readings never reach inference. |
| **Technical innovation** | `core/engine.js` | Mode-conditional baselines; frozen baselines so slow faults aren't absorbed; trend-with-corroboration; full offline evaluation harness. |
| **Explainability** | everywhere | Every alarm carries its evidence channels, signal level, z-score, hypothesis rationale and confidence. |
| **No leakage** | `sim/telemetry-sim.js` | Ground truth lives in a **parallel `truth[]` array** that the inference path never reads. The evaluator compares separate synthetic trajectories; it does not perform a train/test split. |

## Pipeline

```
telemetry record
   │
   ├─► quality gate  (core/quality.js)
   │      rejects stale / stuck / missing / out-of-range / implausible / duplicate
   │      → trust weight 0, excluded from inference
   │
   ├─► mode-aware detection  (core/detect.js)
   │      per-mode frozen baseline → robust z-score → channel score 0..1
   │      + upward-trend corroboration (only when z > 1.2)
   │
   ├─► asset graph  (core/graph.js)
   │      channel scores → component nodes (condition, status, evidence)
   │
   ├─► diagnosis  (core/diagnose.js)
   │      hypothesis ranking + cross-channel corroboration + confidence
   │
   ├─► RUL  (core/rul.js)
   │      per-mode trailing-window trend → statistical gate → acceleration-aware
   │      projection to a channel limit → per-channel and overall RUL
   │
   └─► what-if  (core/whatif.js)
          continue / reduce load / inspect / replace → ranked by risk+cost+downtime
```

## Operating modes (brief §4)

`normal`, `high_demand`, `low_flow`, `off`, `maintenance`.

- Baselines are learned **per mode**, so a high reading during `high_demand`
  is compared to what `high_demand` normally looks like — not to `normal`.
- In `off` / `maintenance`, running-condition checks are paused.
- RUL trend computation resets on mode change so a step change in the baseline
  cannot look like degradation.

## Detection method

- **Baseline**: median + MAD over a warm-up window (12 samples) per mode, then
  **frozen** so slowly-developing degradation is not absorbed into "normal".
  Baseline updates are also skipped when a sample has an active pre-learn alarm
  (`score > 0.25`) or an explicit source fault `event_tag`.
- **Quality gate**: `core/quality.js` accepts configurable `opts.cadenceMs`
  (default `60000` ms) and optional `opts.requireMode`.
- **Diagnosis confidence**: `core/diagnose.js` tags output with
  `confidenceType: 'heuristic-score'` to mark scores as uncalibrated evidence
  rankings rather than statistical probabilities.
- **Score**: `z = (x − median) / max(MAD, 5% of median, precision floor)`,
  mapped to a 0..1 score (directional: upward for vib/temps/current, downward
  for flow/discharge/suction).
- **Per-mode leaky CUSUM change-point detector**: slack `k = 1.25σ`, threshold
  `h = 9.5σ`, with exponential decay when `|z| < 0.5σ` so warmup bias does not
  accumulate on healthy assets while real persistent shifts trigger early.
- **Mode-scoped trend corroboration & multivariate score**: same-mode linear
  trend buffer plus RMS directional-z energy across active channels.
- **Physics residuals**: ΔP head, head/krpm², flow/krpm, current/flow,
  hydraulic/electrical power, efficiency proxy, ambient thermal rise, and
  estimated NPSH margin.
- **Threshold**: channel score > 0.25 counts as an alarm.

## RUL method

- Maintain **per-mode** rolling histories (up to 240 samples) and fit the
  trailing 60 samples for the active mode only.
- Support both **upward** limits (`vibration_mms`, `bearing_temp_c`,
  `motor_temp_c`, `motor_current_a`) and **downward** limits (`flow_m3h`,
  `suction_kpa`).
- Gate on statistical strength: `t = slope / (σ / √Sxx) ≥ 3.2`, relative slope
  `≥ 1.5%`, and tail-vs-head separation `≥ 2.2σ`.
- Compute **80% uncertainty bounds** `[lowerHours, upperHours]` from the OLS
  slope standard error and shorten projections when degradation is accelerating.

## What-if method

`core/whatif.js` starts from the selected sample's measured flow, differential
pressure, motor current, bearing temperature, anomaly score, top diagnosis, and
estimated condition. It then advances a deterministic state forecast in hourly
steps for 24 hours for each action:

- **Continue** retains speed, head and the current modeled degradation rate.
- **Reduce load** lowers speed to 80%; the affinity model scales flow with speed
  and differential pressure with speed squared, and reduces modeled wear rate.
- **Inspect** models two stopped hours, then resumes current duty. It does not
  assume an inspection repairs the asset.
- **Targeted overhaul/repair** adapts label, note, and cost to the top inferred
  fault (`Replace bearing`, `Inspect & rewind motor`, `Overhaul impeller`, or
  `Clear suction line`), models eight stopped hours, resets modeled wear, and
  resumes with a lower post-repair wear rate.

Each result contains a 25-point hourly trajectory and a 24-hour outcome for
health, flow, differential pressure, motor current, bearing temperature,
downtime and RUL. The risk index combines the current anomaly score with
projected wear. Actions are ranked using the 24-hour risk index plus illustrative
cost and downtime penalties. These are counterfactual model outputs, not
independent ground truth, calibrated failure probabilities, or field-validated
forecasts. The recommendation is a **suggestion**; the operator decides.

## Controlled fault and sensor scenarios

The deterministic generator supports `bearing_wear`, `motor_overload`,
`impeller_degradation`, and `suction_starved`. Each has its own telemetry
signature and a separate `truth[]` record; fault labels are not added to
telemetry or passed into inference. Replay can also run `sensor_fault` with a
healthy asset, or a `healthy` baseline without injected data disruptions.
Stale timestamps, repeated vibration, missing current, out-of-range temperature
and a pressure spike exercise the sensor-quality gate. The evaluator strips
upstream quality labels in a second pass when measuring automatic quality
detection.

## Data schema

`core/schema.js` defines every field with unit and placeholder range:

`flow_m3h` m³/h · `suction_kpa` kPa · `discharge_kpa` kPa · `vibration_mms` mm/s ·
`bearing_temp_c` °C · `motor_temp_c` °C · `motor_current_a` A · `voltage_v` V ·
`speed_rpm` rpm · `valve_pct` % · `ambient_temp_c` °C · `run_hours` h ·
`starts_count` count · `operating_mode` enum · `sensor_quality` flags.

Derived: `diff_pressure_kpa = discharge_kpa − suction_kpa`.

## Offline evaluation

Run `node sim/evaluate.js` — it replays simulated trajectories and compares the
engine's decisions to the separate ground-truth array.

| Scenario | F1 | Healthy false alarms | Detection latency | Diagnosis accuracy | RUL MAE |
|---|---:|---:|---:|---:|---:|
| Bearing wear, seed 42 | 90.4 % | 0.67 % | 34 min | 100.0 % | 0.26 h |
| Bearing wear, seed 99 | 91.2 % | 0.00 % | 33 min | 100.0 % | 0.26 h |
| Motor overload, seed 17 | 85.2 % | 0.00 % | 24 min | 100.0 % | 0.72 h |
| Impeller degradation, seed 23 | 84.0 % | 0.67 % | 28 min | 100.0 % | 1.17 h |
| Suction starvation, seed 31 | 86.0 % | 0.00 % | 12 min | 96.2 % | 0.88 h |
| Healthy baseline, seed 8 | — | 0.00 % | — | — | — |
| Late bearing wear, seed 5 | 92.7 % | 0.00 % | 16 min | 100.0 % | 0.46 h |

Across injected sensor events, automatic detection with source quality labels
stripped has sample-level precision **100.0%**, recall **81.3%**, and F1
**89.7%** (using a 4-sample stuck window and same-mode slew-rate spike checks).
In a guarded 10-seed sweep (`[1,3,7,11,19,29,37,53,71,101]`), healthy false alarms were
0.17%, bearing wear 90.2% F1 / 100.0% diag / 0.33% FAR, motor overload 85.2% F1 / 99.9%
diag / 0.33% FAR, impeller degradation 84.1% F1 / 99.9% diag / 0.47% FAR, and suction
starvation 84.2% F1 / 98.4% diag / 0.47% FAR. Node engine-step p95 is printed by `sim/evaluate.js` and
varies by machine/runtime.

These deterministic synthetic scenario metrics are not a held-out
generalization study. No training or train/test split occurs. Quality-rejected
samples are skipped. RUL MAE is computed only for fault samples where the
estimator returns an RUL; it is not calibrated field accuracy. Several seeds
share the same generator assumptions, and the counterfactual forecasts have no
independent ground-truth trajectory. The numbers do not establish field
performance.

## Safety boundary (brief §3)

- This is a hackathon decision-support prototype.
- It does not control a real pump, certify an asset as safe, or replace
  engineering inspection.
- Every recommendation is framed as a **suggestion for a human operator**.
- All data is simulated; nothing is a measured result.
