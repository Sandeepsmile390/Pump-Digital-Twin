# PumpTwin Judge Demo

## Start

Open `index.html` for the 3D pump simulation. Add `?twin=1` to open the
telemetry replay and decision-support panels. The app uses local files and
simulated telemetry. Browser behavior has not been visually verified in this
environment; use this walkthrough as a run plan, not as proof that every UI
step works.

## Demo flow

1. Show the `SIMULATED` provenance label and normal operating mode.
2. Scrub to around sample 110 to show the scheduled high-demand mode change.
3. Scrub through the bearing-wear scenario beginning around sample 150. Explain
   that the detector may not identify early degradation and show the evidence
   it does surface.
4. Show data-quality events separately from inferred asset diagnosis.
5. Compare the what-if action cards. Their risk figures and RUL are simulated
   model outputs, not calibrated probabilities or field estimates.
6. Run `node sim/evaluate.js` from this directory to show the deterministic
   synthetic scenario evaluation.

## Scenario selector

Twin replay has selectable bearing wear, motor overload, impeller degradation,
suction starvation, sensor-fault-only, and healthy-baseline scenarios. A
scenario can also be selected by query string, for example
`index.html?twin=1&scenario=impeller_degradation`.

## Current evaluator results

Run `node sim/evaluate.js`. It reports per-scenario detection F1, false alarms,
detection latency, diagnosis accuracy on fault-positive alarms, RUL mean
absolute error where available, automatic sensor-event detection with source
quality labels stripped, and Node step-time statistics.

```text
bearing wear, seed 42: F1 84.2%; false alarms 2.67%; latency 34 min;
  diagnosis 100.0%; RUL MAE 0.37 h
bearing wear, seed 99: F1 84.3%; false alarms 0.00%; latency 54 min;
  diagnosis 100.0%; RUL MAE 0.37 h
motor overload, seed 17: F1 77.0%; false alarms 0.67%; latency 60 min;
  diagnosis 100.0%; RUL MAE 0.42 h
impeller degradation, seed 23: F1 70.7%; false alarms 2.67%; latency 75 min;
  diagnosis 82.2%; no RUL estimate
suction starvation, seed 31: F1 84.0%; false alarms 0.67%; latency 4 min;
  diagnosis 94.7%; RUL MAE 5.08 h
healthy baseline, seed 8: false alarms 0.21%
late bearing wear, seed 5: F1 86.8%; false alarms 1.39%; latency 38 min;
  diagnosis 100.0%; RUL MAE 0.49 h
sensor-event detection with source labels stripped: precision 100.0%;
  sample-level recall 68.8%; F1 81.5%
```

These deterministic synthetic scenario metrics are not a held-out
generalization study. No training or train/test split occurs. RUL MAE is only
calculated where the estimator returns a value. Some generated fault samples
are missed, and RUL quality differs by fault type. The what-if forecasts have
no independent counterfactual ground truth.

## Verification status and limitations

- `npm run verify` runs the integration suite, syntax checks, and synthetic
  evaluator.
- Browser behavior has not been visually verified in this environment.
- Particle motion is illustrative, not CFD.
- What-if risk indices and state forecasts are uncalibrated deterministic
  model projections, not failure probabilities or field forecasts.
- All telemetry is simulated. No field performance, calibrated RUL, energy
  savings, or safety certification is claimed.
