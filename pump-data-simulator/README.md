# External Pump Data Simulator (Standalone)

This standalone process generates **synthetic demonstration telemetry** outside the Pump Digital Twin runtime (`D:\Digital Twin\www\pump-simulation`).

- Provenance on every emitted record is explicitly `EXTERNAL SIMULATOR`.
- Generated data is **never** real plant/hardware data.
- Scenario presets (`Normal BEP`, `Dead-Head Shutoff`, `Suction Cavitation`, `Bearing Overheat`, `Noisy Sensor Fault`, `Motor Overload`, `Impeller Degradation`), synthetic fault toggles, and hidden-fault **Diagnostic Challenge** generation live here — not inside the main Pump Digital Twin app.

## Run Separately

1. Start the Pump Digital Twin server (in terminal 1):
   ```powershell
   cd "D:\Digital Twin\www\pump-simulation"
   npm start
   ```
2. Start this external simulator (in terminal 2):
   ```powershell
   cd "D:\Digital Twin\pump-data-simulator"
   node server.js
   ```
3. Open `http://127.0.0.1:4180`, pick a scenario, and click **Start stream**.
4. In PumpTwin (`http://127.0.0.1:4173`), click **Connect External Feed** in the Data Source section to consume the live `EXTERNAL SIMULATOR` stream.
5. Stop this simulator at any time (`Stop stream` or `Ctrl+C`). PumpTwin preserves the last valid sample, marks it stale, and does not fabricate replacement readings.

## Exports
- **Export dataset JSON**: 60-sample versioned `schema_version: "1.0"` dataset for import/replay in PumpTwin.
- **Export hidden challenge JSON**: challenge packet with `records[]` (scenario labels stripped) and separate `ground_truth` revealed only after the user submits a diagnosis in PumpTwin.

