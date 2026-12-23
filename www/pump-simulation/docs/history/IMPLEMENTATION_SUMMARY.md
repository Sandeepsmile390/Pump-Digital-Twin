# PumpTwin implementation status

## Scope

This update integrates the repository audit recommendations while preserving
the existing numbered walkthrough in `docs/JUDGE_DEMO.md` unchanged. The
application uses synthetic pump telemetry and deterministic local models; it
does not connect to industrial equipment or claim certified predictions.

## Implemented

- Corrected the gear-pump layout so the two gears occupy one face plane, mesh
  at the intended center spacing, and align to the shaft, coupling, bearings,
  motor, and base.
- Routed gear-pump water visualization around the gear pair in two branches
  rather than through the meshing volume. Piston and centrifugal flow routes
  remain pump-specific.
- Added selectable synthetic operating cases: bearing wear, motor overload,
  impeller degradation, suction starvation, sensor fault, and healthy baseline.
- Added forward what-if trajectories for continue, reduced load, inspection,
  and replacement. Each projects 24 hours of health, flow, differential
  pressure, current, temperature, risk index, downtime, and availability.
- Expanded the evaluator to report fault detection, healthy false alarms,
  detection delay, diagnosis accuracy, RUL error when available, sensor-event
  detection, and runtime statistics.
- Added repeatable project commands and CI configuration. See `package.json`
  and `.github/workflows/ci.yml`.
- Updated the README, inference notes, and judge notes with the current model
  behavior, measured synthetic results, and limitations.

## Run and verify

Serve the app from this directory with `python -m http.server 4173`, then open
`http://localhost:4173/?twin=1`. Select a replay scenario in the twin panel.
The scenario can also be set through the `scenario` query parameter.

Run `npm run verify` with Node.js 22 or newer to execute the integration checks,
syntax checks, and deterministic evaluator. No dependency installation is
required.

## Current limitations

- The evaluator exercises deterministic synthetic trajectories; these results
  are not a held-out generalization study or field validation.
- Impeller diagnosis and suction-starvation RUL remain weaker than desired.
  The current measured values and their interpretation are documented in
  `docs/INFERENCE.md`.
- What-if results are uncalibrated model projections. They have no independent
  counterfactual ground truth and are not failure probabilities.
- Flow particles illustrate route and direction; they are not CFD.
- The 3D browser view has not been visually verified in this environment.
  Geometry and route invariants are covered by automated integration checks.
- The demo’s existing numbered path was not changed.
