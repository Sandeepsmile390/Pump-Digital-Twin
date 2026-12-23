/* Focused integration checks for the modules loaded by index.html.
   Run from the project root with: npm test  (or node tests/integration-test.js) */
'use strict';

var assert = require('assert');
var fs = require('fs');
var path = require('path');
var vm = require('vm');
var rootDir = path.resolve(__dirname, '..');
var Sim = require('../sim/telemetry-sim.js');
var Quality = require('../core/quality.js');
var Engine = require('../core/engine.js');
var WhatIf = require('../core/whatif.js');
var AlertPolicy = require('../core/alert-policy.js');

var passed = 0;
function check(name, fn) {
  fn();
  passed++;
  console.log('PASS ' + name);
}

check('seeded simulator is deterministic and truth stays separate', function () {
  var a = Sim.simulate({ seed: 42 });
  var b = Sim.simulate({ seed: 42 });
  assert.deepStrictEqual(a.records, b.records);
  assert.deepStrictEqual(a.truth, b.truth);
  assert.strictEqual(a.records.length, Sim.STEPS);
  assert.notStrictEqual(a.records, a.truth);
  a.records.forEach(function (rec) {
    assert.strictEqual(Object.prototype.hasOwnProperty.call(rec, 'fault_type'), false);
    assert.strictEqual(Object.prototype.hasOwnProperty.call(rec, 'wear_fraction'), false);
    assert.strictEqual(Object.prototype.hasOwnProperty.call(rec, 'fault_start_step'), false);
  });
});

check('distinct pump fault scenarios stay separate from telemetry and diagnose by class', function () {
  Sim.FAULT_TYPES.forEach(function (faultType) {
    var run = Sim.simulate({ seed: 42, faultType: faultType, sensorDropouts: false });
    assert.strictEqual(run.truth[220].fault_type, faultType, faultType + ' appears in the evaluator-only truth stream');
    assert.strictEqual(Object.prototype.hasOwnProperty.call(run.records[220], 'fault_type'), false,
      faultType + ' is never leaked into telemetry');
    var engine = Engine.create(), hits = 0, diagnosed = 0;
    run.records.forEach(function (record, index) {
      var result = engine.step(record);
      if (index >= 180 && result.diagnosis && result.diagnosis[0]) {
        diagnosed++;
        if (result.diagnosis[0].id === faultType) hits++;
      }
    });
    assert.ok(diagnosed > 20, faultType + ' produces enough diagnosable samples');
    assert.ok(hits / diagnosed >= 0.70, faultType + ' has at least 70% top-label accuracy on this deterministic run');
  });
  var clean = Sim.simulate({ seed: 42, faultType: 'none', faultStart: 999999, sensorDropouts: false });
  assert.strictEqual(clean.truth[220].fault_type, 'none');
});

check('quality gate flags a long timestamp gap and recovers on the next good sample', function () {
  var records = Sim.simulate({ seed: 42, sensorDropouts: false }).records;
  var q = Quality.create();
  assert.strictEqual(q.check(records[0]).ok, true);
  var gap = q.check(records[4]);
  assert.strictEqual(gap.ok, false);
  assert.ok(gap.flags.indexOf('stale') !== -1);
  var recovered = q.check(records[5]);
  assert.strictEqual(recovered.ok, true);
});

check('duplicate and out-of-order timestamps are rejected', function () {
  var records = Sim.simulate({ seed: 7, sensorDropouts: false }).records;
  var q = Quality.create();
  q.check(records[10]);
  assert.ok(q.check(records[10]).flags.indexOf('duplicate') !== -1);
  assert.ok(q.check(records[9]).flags.indexOf('out_of_order') !== -1);
});

check('engine replay is deterministic and earlier outputs do not change', function () {
  var records = Sim.simulate({ seed: 42 }).records;
  var fullEngine = Engine.create();
  var outputs = records.map(function (rec) { return fullEngine.step(rec); });
  var savedPrefix = JSON.stringify(outputs.slice(0, 120));

  var prefixEngine = Engine.create();
  var prefix = records.slice(0, 120).map(function (rec) { return prefixEngine.step(rec); });
  assert.strictEqual(JSON.stringify(prefix), savedPrefix);

  var secondEngine = Engine.create();
  var second = records.map(function (rec) { return secondEngine.step(rec); });
  assert.deepStrictEqual(second, outputs);
});

check('quality failures are surfaced and excluded from inference', function () {
  var records = Sim.simulate({ seed: 42 }).records;
  var engine = Engine.create();
  var flagged = engine.step(records[96]);
  assert.strictEqual(flagged.stage, 'data-quality');
  assert.strictEqual(flagged.detection.anyAlarm, false);
});

check('sensor disruptions are detected without trusting source quality labels', function () {
  var run = Sim.simulate({ seed: 42 });
  var engine = Engine.create();
  var results = run.records.map(function (record) {
    var cleanQuality = Object.assign({}, record, { sensor_quality: ['ok'] });
    return engine.step(cleanQuality);
  });
  [96, 245, 318, 355, 402].forEach(function (index) {
    assert.strictEqual(results[index].stage, 'data-quality',
      'automatically detected ' + run.truth[index].injected_quality + ' sensor disruption at sample ' + index);
  });
});

check('alert policy quarantines rejected samples and supplies fault-specific safe actions', function () {
  var rejected = AlertPolicy.evaluate({
    record: { asset_id: 'P-7', event_tag: 'dead_head' },
    quality: { ok: false, flags: ['stuck'] },
    derived: { isCavitating: true },
    diagnosis: [{ id: 'suction_starved', checks: ['Inspect suction'] }],
    engineAlarm: true,
    stage: 'severe'
  });
  assert.strictEqual(rejected.type, 'sensor', 'bad-quality evidence becomes a sensor alert, not an asset failure');
  assert.strictEqual(rejected.title, 'Sensor quality fault: stuck channel');
  assert.ok(rejected.suggestion.indexOf('do not treat this reading as an asset failure') !== -1);

  var deadHead = AlertPolicy.evaluate({
    record: { asset_id: 'P-7', event_tag: 'dead_head' },
    quality: { ok: true, flags: ['ok'] },
    derived: {}, diagnosis: null, engineAlarm: false
  });
  assert.strictEqual(deadHead.title, 'Dead-head / blocked discharge');
  assert.ok(deadHead.suggestion.indexOf('discharge path') !== -1);

  var contradictedCavitation = AlertPolicy.evaluate({
    record: { asset_id: 'P-7' }, quality: { ok: true, flags: ['ok'] },
    derived: { isCavitating: true, npshMarginBar: 0.87 }, diagnosis: null, engineAlarm: false
  });
  assert.strictEqual(contradictedCavitation.type, 'none', 'positive calculated NPSH margin suppresses a contradictory cavitation flag');
  var lowNpsh = AlertPolicy.evaluate({
    record: { asset_id: 'P-7' }, quality: { ok: true, flags: ['ok'] },
    derived: { isCavitating: true, npshMarginBar: 0.12 }, diagnosis: null, engineAlarm: false
  });
  assert.strictEqual(lowNpsh.title, 'Cavitation / low NPSH margin');
  assert.strictEqual(lowNpsh.severity, 'CRITICAL');

  var deadHeadPriority = AlertPolicy.evaluate({
    record: { asset_id: 'P-7', flow_m3h: 0, speed_rpm: 1800, bearing_temp_c: 130, vibration_mms: 18 },
    quality: { ok: true, flags: ['ok'] }, derived: { isCavitating: true, npshMarginBar: 0.85 }, engineAlarm: true
  });
  assert.strictEqual(deadHeadPriority.faultCode, 'dead_head', 'zero flow at running speed routes to blocked discharge first');
  var bearingThreshold = AlertPolicy.evaluate({
    record: { bearing_temp_c: 96, vibration_mms: 5 }, quality: { ok: true, flags: ['ok'] }, derived: {}, engineAlarm: false
  });
  assert.strictEqual(bearingThreshold.faultCode, 'bearing_overheat');
  var vibrationThreshold = AlertPolicy.evaluate({
    record: { bearing_temp_c: 70, vibration_mms: 11 }, quality: { ok: true, flags: ['ok'] }, derived: {}, engineAlarm: false
  });
  assert.strictEqual(vibrationThreshold.faultCode, 'mechanical_unbalance');

  var trip = AlertPolicy.evaluate({ record: { tripped: true, trip_reason: 'thermal' }, quality: { ok: false, flags: ['stuck'] } });
  assert.strictEqual(trip.severity, 'TRIPPED', 'independent discrete trip state remains visible during analogue quarantine');
  assert.strictEqual(AlertPolicy.evaluate({ quality: { ok: true, flags: ['ok'] } }).type, 'none');
});

check('what-if returns four deterministic 24-hour counterfactual scenarios', function () {
  var context = { rulHours: 50, ratePerHour: 0.01, wear: 0.3, risk: 0.5,
    condition: 0.7, topHypothesis: 'bearing_wear', flowM3h: 52,
    diffPressureKpa: 400, motorCurrentA: 68, bearingTempC: 63, ambientTempC: 22 };
  var a = WhatIf.evaluate(context);
  var b = WhatIf.evaluate(context);
  assert.deepStrictEqual(a, b);
  assert.strictEqual(a.scenarios.length, 4);
  assert.ok(a.ranked.length === 4);
  assert.ok(a.note.indexOf('SIMULATED') !== -1);
  a.scenarios.forEach(function (scenario) {
    assert.strictEqual(scenario.trajectory.length, 25, scenario.id + ' forecasts every hour through 24 h');
    assert.ok(scenario.outcome24h && isFinite(scenario.outcome24h.healthPct), scenario.id + ' returns measurable pump state');
  });
  var baseline = a.scenarios.filter(function (s) { return s.id === 'continue'; })[0];
  var reduced = a.scenarios.filter(function (s) { return s.id === 'reduce_load'; })[0];
  var replacement = a.scenarios.filter(function (s) { return s.id === 'replace'; })[0];
  assert.ok(reduced.outcome24h.flowM3h < baseline.outcome24h.flowM3h, 'load reduction changes 24 h flow');
  assert.ok(reduced.outcome24h.diffPressureKpa < baseline.outcome24h.diffPressureKpa, 'load reduction changes 24 h pressure');
  assert.ok(reduced.outcome24h.healthPct > baseline.outcome24h.healthPct, 'load reduction slows modeled degradation');
  assert.strictEqual(replacement.downtimeHours, 8);
  assert.ok(replacement.outcome24h.healthPct > baseline.outcome24h.healthPct, 'replacement resets modeled wear after downtime');
});

check('unknown what-if diagnosis asks for confirmation instead of inventing a bearing repair', function () {
  var action = WhatIf.buildActions(null)[3];
  assert.strictEqual(action.id, 'confirm_fault');
  assert.strictEqual(action.label, 'Confirm fault before repair');
  var result = WhatIf.forecast({ wear: 0.6, condition: 0.4, ratePerHour: 0.01, risk: 0.4 }, action);
  assert.ok(result.outcome24h.wearFraction >= 0.6, 'inspection does not falsely reset component degradation');
});

check('healthy zero-risk state recommends continuing and does not invent a forecast', function () {
  var result = WhatIf.evaluate({ rulHours: null, ratePerHour: 0, wear: 0,
    risk: 0, condition: 1 });
  assert.strictEqual(result.recommended, 'continue');
  result.scenarios.filter(function (s) { return s.id !== 'replace'; }).forEach(function (s) {
    assert.strictEqual(s.projectedRulHours, null);
    assert.strictEqual(s.riskIndex24h, 0);
  });

  var firstRecord = Sim.simulate({ seed: 17, sensorDropouts: false }).records[0];
  var firstState = Engine.create().step(firstRecord);
  assert.strictEqual(firstState.stage, 'nominal');
  assert.strictEqual(firstState.whatIf.recommended, 'continue');
});

check('twin UI initializes with a selected-step timeline and no bottom trust bar', function () {
  var ids = ['twinToggle', 'twinLive', 'twinClock', 'twinMode', 'twinStage', 'twinScrub', 'twinRate', 'twinScenario',
    'twinNodes', 'twinChannels', 'twinDiag', 'twinRul', 'twinWhatIf',
    'twinEventTimeline', 'btnXray'];
  var elements = {};
  ids.forEach(function (id) {
    elements[id] = { id: id, innerHTML: '', textContent: '', className: '', value: 0, max: 0,
      listeners: {}, attrs: {}, addEventListener: function (name, fn) { this.listeners[name] = fn; },
      setAttribute: function (name, value) { this.attrs[name] = value; },
      getAttribute: function (name) { return this.attrs[name] || null; },
      classList: { toggle: function () {}, add: function () {}, remove: function () {} } };
  });
  elements.twinRate.value = '0.5';
  elements.twinScenario.value = 'bearing_wear';
  var app = {};
  var fakeWindow = {
    TelemetrySim: Sim,
    PumpEngine: Engine,
    PM: { xray: function () {} },
    App: app
  };
  var intervalMs = null;
  var fakeDocument = { body: { classList: { contains: function () { return false; } } },
    getElementById: function (id) { return elements[id] || null; } };
  var source = fs.readFileSync(path.join(rootDir, 'app/core/twin-ui.js'), 'utf8');
  vm.runInNewContext(source, {
    window: fakeWindow,
    document: fakeDocument,
    console: console,
    setInterval: function (fn, ms) { intervalMs = ms; return 1; },
    clearInterval: function () {},
    parseInt: parseInt,
    isFinite: isFinite
  }, { filename: 'twin-ui.js' });

  var page = fs.readFileSync(path.join(rootDir, 'index.html'), 'utf8');
  assert.strictEqual(page.indexOf('twin-sensor-trust'), -1, 'bottom sensor trust pill is removed from the page');
  assert.strictEqual(typeof fakeWindow.__twin.renderSensorTrust, 'undefined', 'bottom trust bar updater is removed');
  assert.ok(elements.twinEventTimeline.innerHTML.indexOf('No changes through this sample.') !== -1);
  assert.strictEqual(elements.twinScenario.value, 'bearing_wear', 'scenario selector starts on the default fault run');
  fakeWindow.__twin.seek(18, false);
  assert.strictEqual(app.replayRecord, fakeWindow.__twin.run.records[18]);
  assert.strictEqual(fakeWindow.__twin.idx, 18);
  assert.strictEqual(fakeWindow.__twin.rate, 0.5);
  fakeWindow.__twin.start();
  assert.strictEqual(app.replayActive, true);
  assert.strictEqual(intervalMs, 1000, 'default replay cadence gives each sample one second');
  fakeWindow.__twin.stop();
  assert.strictEqual(app.replayActive, true);
  fakeWindow.__twin.goLive();
  assert.strictEqual(app.replayActive, false);
  assert.strictEqual(app.replayRecord, null);
  assert.strictEqual(fakeWindow.__twin.setScenario('motor_overload'), true);
  assert.strictEqual(fakeWindow.__twin.run.truth[200].fault_type, 'motor_overload');
  assert.strictEqual(fakeWindow.__twin.scenario, 'motor_overload');
  assert.strictEqual(fakeWindow.__twin.setScenario('sensor_fault'), true);
  assert.strictEqual(fakeWindow.__twin.run.truth[200].fault_type, 'none');
  assert.strictEqual(fakeWindow.__twin.run.truth[245].injected_quality, 'stuck');
  elements.twinScenario.value = 'suction_starved';
  elements.twinScenario.listeners.change();
  assert.strictEqual(fakeWindow.__twin.run.truth[220].fault_type, 'suction_starved', 'scenario selector rebuilds the inference replay');
  assert.strictEqual(fakeWindow.__twin.setScenario('not-a-scenario'), false);
});

check('twin replay and diagnostics work when embedded playback controls are absent', function () {
  var ids = ['twinNodes', 'twinChannels', 'twinDiag', 'twinRul', 'twinWhatIf',
    'twinEventTimeline'];
  var elements = {};
  ids.forEach(function (id) { elements[id] = { innerHTML: '', textContent: '', className: '' }; });
  var app = {};
  var intervalMs = 0;
  var fakeWindow = { TelemetrySim: Sim, PumpEngine: Engine, App: app,
    location: { search: '?twin=1&scenario=healthy&rate=1&start=120' } };
  var fakeDocument = { body: { classList: { contains: function (name) { return name === 'twin-mode'; } } },
    getElementById: function (id) { return elements[id] || null; } };
  vm.runInNewContext(fs.readFileSync(path.join(rootDir, 'app/core/twin-ui.js'), 'utf8'), {
    window: fakeWindow, document: fakeDocument, setInterval: function (fn, ms) { intervalMs = ms; return 9; },
    clearInterval: function () {}, parseInt: parseInt, isFinite: isFinite
  }, { filename: 'twin-ui-without-controls.js' });
  assert.strictEqual(fakeWindow.__twin.scenario, 'healthy');
  assert.strictEqual(fakeWindow.__twin.idx, 120);
  assert.strictEqual(fakeWindow.__twin.rate, 1);
  assert.strictEqual(fakeWindow.__twin.playing, true);
  assert.strictEqual(intervalMs, 500);
  assert.strictEqual(app.replayRecord, fakeWindow.__twin.run.records[120]);
  assert.ok(elements.twinNodes.innerHTML.length > 0);
});

check('page loads one scene owner, resolves all local assets, and exposes inference mode controls', function () {
  var html = fs.readFileSync(path.join(rootDir, 'index.html'), 'utf8');
  assert.strictEqual((html.match(/vendor\/three\.min\.js/g) || []).length, 1);
  assert.strictEqual(html.indexOf('graphics-integration.js'), -1);
  assert.ok(html.indexOf('app/core/app-core.js') < html.indexOf('app/core/script.js'));
  assert.strictEqual(html.indexOf('id="twinBar"'), -1, 'main simulation has no replay customization bar');
  assert.ok(html.indexOf('id="inferenceMode"') !== -1, 'main UI exposes Local/AI/Hybrid selector');
  assert.ok(html.indexOf('id="btnAnalyzeAI"') !== -1, 'main UI exposes AI analysis trigger');
  assert.ok(html.indexOf('id="aiDialog"') !== -1, 'main UI includes AI analysis dialog');
  assert.strictEqual(html.indexOf('sim/telemetry-sim.js'), -1, 'main app does not load synthetic telemetry generator');
  assert.strictEqual(html.indexOf('id="faultDrawer"'), -1, 'main app does not include in-app fault injection checkboxes');
  assert.ok(html.indexOf('app/core/data-contract.js') !== -1, 'main app loads shared data contract');
  assert.ok(html.indexOf('app/core/state-model.js') !== -1, 'main app loads canonical state model');
  var refs = [];
  var re = /(?:src|href)="([^"#?]+)"/g;
  var match;
  while ((match = re.exec(html)) !== null) refs.push(match[1]);
  assert.ok(refs.length > 15, 'found expected local script and stylesheet references');
  refs.forEach(function (ref) {
    assert.ok(fs.existsSync(path.join(rootDir, ref)), 'asset exists on disk: ' + ref);
  });
});

check('physics module exposes explain() for live-mode status messages', function () {
  var context = { window: null, console: console };
  context.window = context;
  vm.runInNewContext(fs.readFileSync(path.join(rootDir, 'app/physics/physics.js'), 'utf8'), context, { filename: 'physics.js' });
  assert.strictEqual(typeof context.Physics.explain, 'function');
  assert.strictEqual(typeof context.Physics.stepTemperature, 'function');
  var state = context.Physics.solve('centrifugal', 0.6, 0, 0);
  assert.ok(typeof state.shaftPower === 'number' && state.shaftPower >= state.power);
  assert.ok(typeof state.npshMarginBar === 'number' && state.npshMarginBar >= 0);
  var explanation = context.Physics.explain('centrifugal', 0.6, 0, state, 0);
  assert.ok(explanation && typeof explanation.text === 'string' && explanation.text.length > 0);
  assert.ok(context.Physics.explain('centrifugal', 0, 0, state, 0).text.indexOf('stopped') !== -1);
  var stepped = context.Physics.stepTemperature(40, 80, 1.0, 5.0);
  assert.ok(stepped > 40 && stepped < 80, 'thermal inertia moves smoothly toward target temperature');
  var stopped = context.Physics.solve('centrifugal', 0, 0, 0);
  assert.strictEqual(stopped.pressure, 0, 'stopped pump reports zero discharge pressure');
  assert.strictEqual(stopped.power, 0, 'stopped pump reports zero hydraulic power');
  var stressed = context.Physics.solve('centrifugal', 1.15, 0.95, 0.4);
  assert.ok(stressed.anomaly > 0.35, 'high speed, restriction, and wear produce a meaningful live anomaly score');
  // Expected hydraulic power formula: 5 bar * 60 L/min / (600 * 0.7) ~= 0.71 kW
  var powerMismatch = context.Physics.detectAnomaly({
    pumpRPM: 2900, dischargePressureBar: 5, flowRateLpm: 60,
    estimatedEff: 0.7, bearingTemperatureC: 60, powerKW: 50, suctionPressureBar: 2
  }, 'centrifugal', 0);
  assert.ok(powerMismatch.details.some(function (d) { return d.category === 'power'; }),
    'power-flow consistency uses correct bar*L/min/(600*eff) units');
});

check('engine recovers cleanly when first timestamp is invalid and flags unknown operating_mode', function () {
  var good = Sim.simulate({ seed: 11, sensorDropouts: false }).records;
  var engine = Engine.create();
  var badFirst = Object.assign({}, good[0], { timestamp: 'not-a-timestamp' });
  var r0 = engine.step(badFirst);
  assert.strictEqual(r0.stage, 'data-quality');
  var r1 = engine.step(good[1]);
  assert.strictEqual(isFinite(r1.tHours), true, 'tHours never sticks at NaN after invalid first timestamp');
  assert.strictEqual(r1.stage, 'nominal');
  var badMode = Object.assign({}, good[2], { operating_mode: 'invalid_mode' });
  var r2 = engine.step(badMode);
  assert.strictEqual(r2.stage, 'data-quality');
  assert.ok(r2.quality.details.implausible.indexOf('operating_mode') !== -1);
});

check('twin UI escapes untrusted node labels and caches timeline events incrementally', function () {
  var ids = ['twinNodes', 'twinChannels', 'twinDiag', 'twinTrend', 'twinResiduals', 'twinRul', 'twinWhatIf',
    'twinEventTimeline'];
  var elements = {};
  ids.forEach(function (id) { elements[id] = { innerHTML: '', textContent: '', className: '' }; });
  var fakeWindow = { TelemetrySim: Sim, PumpEngine: Engine, App: {}, location: { search: '?twin=1&scenario=bearing_wear&start=200' } };
  var fakeDocument = { body: { classList: { contains: function (name) { return name === 'twin-mode'; } } },
    getElementById: function (id) { return elements[id] || null; } };
  vm.runInNewContext(fs.readFileSync(path.join(rootDir, 'app/core/twin-ui.js'), 'utf8'), {
    window: fakeWindow, document: fakeDocument, setInterval: function () { return 1; }, clearInterval: function () {},
    parseInt: parseInt, isFinite: isFinite
  }, { filename: 'twin-ui-xss-cache.js' });
  assert.ok(Array.isArray(fakeWindow.__twin.events) && fakeWindow.__twin.events.length > 0,
    'timeline events are precomputed once per scenario load');
  fakeWindow.__twin.renderNodes({ pump_assembly: { label: '<img src=x onerror=1>', role: 'test', condition: 0.9, status: 'healthy', evidence: [] } });
  assert.strictEqual(elements.twinNodes.innerHTML.indexOf('<img'), -1, 'HTML tags in node labels are escaped');
  assert.ok(elements.twinNodes.innerHTML.indexOf('&lt;img') !== -1);
});

check('CUSUM change-points, residuals, RUL bounds, sensor graph, and fault-aware what-if work together', function () {
  var run = Sim.simulate({ seed: 42, faultType: 'bearing_wear', sensorDropouts: true });
  var engine = Engine.create();
  var results = run.records.map(function (r) { return engine.step(r); });
  var late = results[380];
  assert.ok(late.residuals && typeof late.residuals.diffPressureKpa === 'number');
  assert.ok(typeof late.residuals.npshMarginKpa === 'number');
  assert.ok(late.detection.multivariateScore > 0.35, 'bearing wear elevates multivariate anomaly score');
  assert.ok(results.some(function (r) { return r.detection.changePoints && r.detection.changePoints.length > 0; }),
    'CUSUM detects at least one change point during bearing wear');
  assert.ok(late.rul.overall !== null && late.rul.lowerHours <= late.rul.overall && late.rul.overall <= late.rul.upperHours,
    'RUL returns ordered 80% prediction bounds');
  assert.ok(late.diagnosis[0] && late.diagnosis[0].differential && late.diagnosis[0].checks.length >= 2,
    'diagnosis emits differential note and actionable checks');
  assert.strictEqual(results[96].graph.sensors.status !== 'healthy', true,
    'sensors node reflects rejected stale/quality reading');

  var impActions = WhatIf.buildActions('impeller_degradation');
  assert.strictEqual(impActions[3].label, 'Overhaul impeller');
  var motActions = WhatIf.buildActions('motor_overload');
  assert.strictEqual(motActions[3].label, 'Inspect & rewind motor');
  var sucActions = WhatIf.buildActions('suction_starved');
  assert.strictEqual(sucActions[3].label, 'Clear suction line');
});

check('twin UI renders SVG trend, residuals, RUL bounds, and supports CSV export', function () {
  var ids = ['twinNodes', 'twinChannels', 'twinDiag', 'twinTrend', 'twinResiduals', 'twinRul', 'twinWhatIf',
    'twinEventTimeline'];
  var elements = {};
  ids.forEach(function (id) { elements[id] = { innerHTML: '', textContent: '', className: '' }; });
  var fakeWindow = { TelemetrySim: Sim, PumpEngine: Engine, App: {}, location: { search: '?twin=1&scenario=impeller_degradation&start=320' } };
  var fakeDocument = { body: { classList: { contains: function (name) { return name === 'twin-mode'; } } },
    getElementById: function (id) { return elements[id] || null; } };
  vm.runInNewContext(fs.readFileSync(path.join(rootDir, 'app/core/twin-ui.js'), 'utf8'), {
    window: fakeWindow, document: fakeDocument, setInterval: function () { return 1; }, clearInterval: function () {},
    parseInt: parseInt, isFinite: isFinite
  }, { filename: 'twin-ui-enhanced-view.js' });
  assert.ok(elements.twinTrend.innerHTML.indexOf('<svg') !== -1, 'renders inline SVG trend chart');
  assert.ok(elements.twinResiduals.innerHTML.indexOf('NPSH margin') !== -1, 'renders physics residual cells');
  assert.ok(elements.twinWhatIf.innerHTML.indexOf('wi-spark') !== -1, 'renders 24h counterfactual sparklines');
  var csv = fakeWindow.__twin.exportTrajectoryCsv();
  assert.strictEqual(csv.split('\n').length, Sim.STEPS + 1, 'CSV export contains header plus every replay sample');
});

check('server parses fenced AI JSON and resolves OpenAI-compatible env config without leaking keys', function () {
  var srv = require('../server.js');
  var parsed = srv.parseAdvisoryJson('```json\n{"assessment":"Bearing check","summary":"Elevated vib","agreement":"Matches local","evidence":["vib 6.1"],"actions":["Check grease"]}\n```');
  assert.ok(parsed && parsed.assessment === 'Bearing check' && parsed.agreement === 'Matches local' && parsed.evidence.length === 1);
  assert.strictEqual(srv.parseAdvisoryJson('not json at all'), null);
  var prev = { API_ENABLED: process.env.API_ENABLED, API_KEY: process.env.API_KEY, API_ENDPOINT: process.env.API_ENDPOINT, API_MODEL: process.env.API_MODEL };
  try {
    process.env.API_ENABLED = 'true';
    process.env.API_KEY = 'test-placeholder';
    process.env.API_ENDPOINT = 'https://example.invalid/api/v1/';
    process.env.API_MODEL = 'demo-model';
    var cfg = srv.resolveAiConfig();
    assert.strictEqual(cfg.available, true);
    assert.strictEqual(cfg.protocol, 'openai-compatible');
    assert.strictEqual(cfg.url, 'https://example.invalid/api/v1/chat/completions');
    assert.strictEqual(cfg.model, 'demo-model');
  } finally {
    Object.keys(prev).forEach(function (k) {
      if (prev[k] === undefined) delete process.env[k];
      else process.env[k] = prev[k];
    });
  }
});

check('CSV/JSON telemetry uploader parses, auto-maps aliases, and runs through PumpEngine', function () {
  var upload = require('../simulation-studio/upload.js');
  var csv = upload.sampleCsv();
  var parsed = upload.parseInput(csv, 'sample.csv');
  assert.strictEqual(parsed.rows.length, 60);
  var map = upload.autoMap(['time', 'mode', 'flow', 'p_in', 'p_out', 'vib', 'bearing_temp', 'rpm']);
  assert.strictEqual(map.flow_m3h, 'flow');
  assert.strictEqual(map.suction_kpa, 'p_in');
  assert.strictEqual(map.discharge_kpa, 'p_out');
  assert.strictEqual(map.vibration_mms, 'vib');
  var fullMap = upload.autoMap(parsed.headers);
  var normalized = upload.normalizeRows(parsed.rows, fullMap, 'REAL-01');
  assert.strictEqual(normalized[0].provenance, 'UPLOADED');
  assert.strictEqual(normalized[0].asset_id, 'REAL-01');
  var eng = Engine.create();
  var out = normalized.map(function (rec) { return eng.step(rec); });
  assert.ok(out[59].diagnosis && out[59].diagnosis[0].id === 'bearing_wear', 'uploaded CSV triggers real bearing wear diagnosis');
});

check('pumpCurve returns sorted H-Q curve, BEP, and responds to injected faults', function () {
  var context = { window: null, console: console };
  context.window = context;
  vm.runInNewContext(fs.readFileSync(path.join(rootDir, 'app/physics/physics.js'), 'utf8'), context, { filename: 'physics-curve.js' });
  var healthy = context.Physics.pumpCurve('centrifugal', 0.8, 0.2, 0, 16, {});
  assert.strictEqual(healthy.curve.length, 17);
  for (var i = 1; i < healthy.curve.length; i++) {
    assert.ok(healthy.curve[i].q >= healthy.curve[i - 1].q, 'H-Q curve sorted ascending by flow');
  }
  assert.ok(healthy.bep.eff > 0.3 && healthy.systemCurve.length === 17);
  var eroded = context.Physics.pumpCurve('centrifugal', 0.8, 0.2, 0, 16, { impellerErosion: true });
  assert.ok(eroded.op.q < healthy.op.q && eroded.op.h < healthy.op.h, 'impeller erosion lowers flow and head');
  var overloaded = context.Physics.solve('centrifugal', 0.8, 0.2, 0, null, { motorOverload: true });
  var base = context.Physics.solve('centrifugal', 0.8, 0.2, 0, null, {});
  assert.ok(overloaded.shaftPower > base.shaftPower, 'motor overload increases shaft power');
});

check('RUL exposes split-conformal bands tagged ols+conformal', function () {
  var run = Sim.simulate({ seed: 42, faultType: 'bearing_wear', sensorDropouts: true });
  var eng = Engine.create();
  var res = run.records.map(function (r) { return eng.step(r); });
  var late = res[380];
  assert.strictEqual(late.rul.perChannel[late.rul.ruling].intervalMethod, 'ols+conformal');
  assert.ok(late.rul.lowerHours <= late.rul.overall && late.rul.overall <= late.rul.upperHours);
});

check('Fleet page and uploader HTML exist and link valid scripts', function () {
  ['fleet.html', 'simulation-studio/upload.html', 'simulation-studio/index.html'].forEach(function (rel) {
    var html = fs.readFileSync(path.join(rootDir, rel), 'utf8');
    var baseDir = path.dirname(path.join(rootDir, rel));
    var re = /(?:src|href)="([^"#?]+)"/g, m;
    while ((m = re.exec(html)) !== null) {
      assert.ok(fs.existsSync(path.resolve(baseDir, m[1])), rel + ' asset exists: ' + m[1]);
    }
  });
});

check('external studio pages build safe live and replay launch URLs', function () {
  var studio = require('../simulation-studio/studio.js');
  var base = 'http://localhost/pump-simulation/simulation-studio/live.html';
  var live = new URL(studio.buildSimulationUrl('../index.html', 'live', {
    type: 'gear', speed: 87, restriction: 42, heat: false, flow: true, xray: true
  }, base));
  assert.strictEqual(live.pathname, '/pump-simulation/index.html');
  assert.strictEqual(live.searchParams.get('type'), 'gear');
  assert.strictEqual(live.searchParams.get('speed'), '87');
  assert.strictEqual(live.searchParams.get('restriction'), '42');
  assert.strictEqual(live.searchParams.get('heat'), '0');
  assert.strictEqual(live.searchParams.get('xray'), '1');
  assert.strictEqual(live.searchParams.get('run'), '1', 'live setup starts with the motor starter enabled');
  var replay = new URL(studio.buildSimulationUrl('../index.html', 'replay', {
    type: 'piston', scenario: 'suction_starved', rate: 1, start: 125
  }, base));
  assert.strictEqual(replay.searchParams.get('twin'), '1');
  assert.strictEqual(replay.searchParams.get('scenario'), 'suction_starved');
  assert.strictEqual(replay.searchParams.get('start'), '125');
  assert.ok(fs.existsSync(path.join(rootDir, 'simulation-studio', 'live.html')));
  assert.ok(fs.existsSync(path.join(rootDir, 'simulation-studio', 'replay.html')));
});

check('all pump models build, animate, and expose reversible thermal and powered visual layers', function () {
  var THREE = require('../vendor/three.min.js');
  var context = { THREE: THREE, console: console };
  context.window = context;
  ['app/pumps/mat.js', 'app/pumps/pump-centrifugal.js', 'app/pumps/pump-piston.js', 'app/pumps/pump-gear.js', 'app/visuals/simulation-visuals.js'].forEach(function (file) {
    vm.runInNewContext(fs.readFileSync(path.join(rootDir, file), 'utf8'), context, { filename: file });
  });
  ['centrifugal', 'piston', 'gear'].forEach(function (type) {
    var pump = context.PM.build[type]();
    var roles = { bearing: 0, motor: 0 };
    pump.group.traverse(function (o) { if (o.userData && o.userData.thermalRole) roles[o.userData.thermalRole]++; });
    assert.ok(roles.bearing > 0 && roles.motor > 0, type + ' has tagged thermal components');
    pump.update(0.016, 1.2);
    if (type === 'centrifugal') {
      var driveShaft = pump.group.getObjectByName('centrifugal-impeller-shaft');
      var driveShaftAxis = new THREE.Vector3(0, 1, 0).applyQuaternion(driveShaft.quaternion).normalize();
      assert.ok(Math.abs(driveShaftAxis.x) > 0.999, 'centrifugal impeller shaft runs along X between impeller and bearing');
      var pivotCenter = pump.spin.getWorldPosition(new THREE.Vector3());
      var previousAngle = pump.spin.rotation.x;
      pump.update(0.016, 1.2);
      var rotatedCenter = pump.spin.getWorldPosition(new THREE.Vector3());
      assert.ok(pump.spin.rotation.x > previousAngle, 'centrifugal impeller rotates about the shaft axis');
      assert.ok(Math.abs(rotatedCenter.x - pivotCenter.x) < 1e-8 &&
        Math.abs(rotatedCenter.y - 1.86) < 1e-8 && Math.abs(rotatedCenter.z - pivotCenter.z) < 1e-8,
        'centrifugal rotation center remains on the shaft centerline');
    } else if (type === 'gear') {
      var gearA = pump.spinA, gearB = pump.spinB;
      assert.ok(Math.abs(gearA.position.x) < 1e-8 && Math.abs(gearB.position.x) < 1e-8 &&
        Math.abs(gearA.position.y - gearB.position.y) < 1e-8,
        'gear centers share one axial plane');
      assert.ok(Math.abs(Math.abs(gearA.position.z - gearB.position.z) - 1.44) < 1e-8,
        'gear centers are separated across the gear plane at their mesh distance');
      gearA.children[0].geometry.computeBoundingBox();
      gearB.children[0].geometry.computeBoundingBox();
      var gearSizeA = gearA.children[0].geometry.boundingBox.getSize(new THREE.Vector3());
      var gearSizeB = gearB.children[0].geometry.boundingBox.getSize(new THREE.Vector3());
      assert.ok(gearSizeA.x < gearSizeA.y && gearSizeA.x < gearSizeA.z &&
        gearSizeB.x < gearSizeB.y && gearSizeB.x < gearSizeB.z,
        'gear faces lie in parallel YZ planes with X shafts');
    } else if (type === 'piston') {
      var shaft = pump.group.getObjectByName('piston-crankshaft');
      var piston1 = pump.group.getObjectByName('piston-plunger-1');
      var web1 = pump.group.getObjectByName('piston-crank-web-1');
      var rod1 = pump.group.getObjectByName('piston-connecting-rod-1');
      var flywheel = pump.group.getObjectByName('piston-flywheel');
      var motorRotor = pump.group.getObjectByName('piston-motor-rotor');
      var shaftAxis = new THREE.Vector3(0, 1, 0).applyQuaternion(shaft.quaternion).normalize();
      var boreAxis = new THREE.Vector3(0, 1, 0).applyQuaternion(
        pump.group.getObjectByName('piston-bore-1').quaternion).normalize();
      assert.ok(Math.abs(shaftAxis.x) > 0.999, 'piston crankshaft and motor axis run along X');
      assert.ok(Math.abs(boreAxis.y) > 0.999, 'piston bores run along Y, perpendicular to the crankshaft');
      var beforeStroke = piston1.position.y;
      var beforeWeb = web1.rotation.x, beforeFlywheel = flywheel.rotation.x, beforeRotor = motorRotor.rotation.x;
      pump.update(0.1, 1.2);
      assert.notStrictEqual(piston1.position.y, beforeStroke, 'piston plunger reciprocates along the bore');
      assert.ok(Math.abs(web1.rotation.x - beforeWeb - 0.12) < 1e-8, 'crank web rotates in the crank YZ plane');
      assert.ok(Math.abs(rod1.scale.y - 1.78) < 1e-8, 'connecting rod keeps its design length');
      assert.ok(Math.abs(flywheel.rotation.x - beforeFlywheel - 0.12) < 1e-8 &&
        Math.abs(motorRotor.rotation.x - beforeRotor - 0.12) < 1e-8,
        'flywheel and motor rotor rotate about the crankshaft axis');
    }
    var app = { pump: pump, pumpType: type, xray: true };
    pump.group.position.x = -0.3;
    var visuals = context.SimulationVisuals.attach(app);
    assert.ok(pump.group.getObjectByName('motor-starter-box'), type + ' has a starter cabinet on the skid');
    assert.ok(pump.group.getObjectByName('motor-phase-wire-l1') && pump.group.getObjectByName('motor-phase-wire-l2') &&
      pump.group.getObjectByName('illustrative-power-cable'), type + ' has three distinct conductors to the motor');
    assert.ok(visuals.starterButton && typeof visuals.setMotorRunning === 'function',
      type + ' starter exposes a motor control and synchronized physical button');
    visuals.setMotorRunning(true);
    assert.strictEqual(visuals.starterButton.material.color.getHex(), 0xe0492c, type + ' physical starter indicates running state');
    visuals.setMotorRunning(false);
    assert.strictEqual(visuals.starterButton.material.color.getHex(), 0x35c07a, type + ' physical starter indicates stopped state');
    var stillPosition = pump.group.position.clone();
    visuals.update({ rpm: 0, currentA: 0, bearingTempC: 22, motorTempC: 22,
      ambientTempC: 22, vibrationMmS: 12, temp: 22 }, 0.1);
    assert.ok(pump.group.position.distanceTo(stillPosition) < 1e-9,
      type + ' stationary motor suppresses vibration movement');
    assert.ok(!pump.group.children.some(function (o) { return o.name.indexOf('motor-smoke-puff-') === 0 && o.visible; }),
      type + ' does not emit smoke in healthy conditions');
    var powerCable = pump.group.getObjectByName('illustrative-power-cable');
    assert.ok(powerCable, type + ' has a motor conduit');
    if (type === 'centrifugal' || type === 'gear' || type === 'piston') {
      var terminalName = type === 'centrifugal' ? 'centrifugal-motor-terminal-box' : type === 'gear' ? 'gear-motor-terminal-box' : 'piston-motor-terminal-box';
      var terminalBox = pump.group.getObjectByName(terminalName);
      assert.ok(terminalBox, type + ' motor has a terminal box under the conduit');
      var routeStart = powerCable.userData.routePoints[0];
      var terminalTop = terminalBox.position.y + terminalBox.geometry.parameters.height / 2;
      assert.ok(Math.abs(routeStart.x - terminalBox.position.x) < 1e-8 &&
        Math.abs(routeStart.z - terminalBox.position.z) < 1e-8 &&
        Math.abs(routeStart.y - terminalTop) < 1e-8,
        type + ' motor conduit starts at the terminal box lid');
      assert.ok(powerCable.userData.routePoints.length >= 5,
        type + ' power conduit continues from the terminal to a visible skid-side route');
      if (type === 'centrifugal') {
        assert.ok(powerCable.userData.routePoints.some(function (point) { return point.x > 3.92 && point.z > 0.5; }),
          'centrifugal conductors clear the motor end, cooling fins, and rear fan cowl before dropping to the starter');
        // Quantitatively verify clearance from motor shell + cooling fins (max r = 0.69 around y=1.86, z=0)
        var rPts = powerCable.userData.routePoints;
        for (var seg = 0; seg < rPts.length - 1; seg++) {
          for (var sub = 0; sub <= 10; sub++) {
            var px = rPts[seg].x + (rPts[seg + 1].x - rPts[seg].x) * (sub / 10);
            var py = rPts[seg].y + (rPts[seg + 1].y - rPts[seg].y) * (sub / 10);
            var pz = rPts[seg].z + (rPts[seg + 1].z - rPts[seg].z) * (sub / 10);
            if (px >= 2.0 && px <= 3.92) {
              var radDist = Math.hypot(py - 1.86, pz);
              assert.ok(radDist > 0.72, 'centrifugal cable clears motor/fins/cowl at x=' + px.toFixed(2) + ' (r=' + radDist.toFixed(2) + ')');
            }
          }
        }
        assert.ok(pump.group.getObjectByName('centrifugal-volute-casing'), 'centrifugal has expanding spiral volute casing');
        assert.ok(pump.group.getObjectByName('volute-front-plate'), 'centrifugal has solid closed front volute cover plate');
        assert.ok(pump.group.getObjectByName('volute-back-plate'), 'centrifugal has solid closed back volute cover plate');
        assert.ok(pump.group.getObjectByName('centrifugal-volute-pedestal'), 'centrifugal has grounded volute pedestal');
        assert.ok(pump.group.getObjectByName('centrifugal-bearing-pillow-block'), 'centrifugal bearing sits on grounded pillow block');
        assert.ok(pump.group.getObjectByName('centrifugal-mechanical-seal'), 'centrifugal has mechanical seal sleeve');
        assert.ok(pump.group.getObjectByName('centrifugal-flexible-coupling'), 'centrifugal has flexible shaft coupling');
        assert.ok(pump.group.getObjectByName('centrifugal-motor-fan-cowl'), 'centrifugal motor has TEFC rear fan cowl');
        assert.ok(pump.group.getObjectByName('discharge-valve'), 'centrifugal has discharge butterfly valve');
        assert.ok(pump.group.getObjectByName('suction-gauge') && pump.group.getObjectByName('discharge-gauge'), 'centrifugal has suction and discharge dial gauges');
        // Verify valve open (0%) vs closed (100%) rotation mapping
        var vPivot = pump.group.getObjectByName('discharge-valve-pivot');
        visuals.setValveRestriction(0);
        assert.ok(Math.abs(vPivot.rotation.z) < 1e-6, '0% restriction keeps butterfly valve fully open');
        visuals.setValveRestriction(1);
        assert.ok(Math.abs(vPivot.rotation.z + Math.PI / 2) < 1e-6, '100% restriction closes butterfly valve across bore');
        // Verify 270° clockwise gauge landmarks (0% = 7:30/+135°, 50% = 12:00/0°, 100% = 4:30/-135°), clamping, and damping
        var dg = pump.group.getObjectByName('discharge-gauge');
        var maxBar = dg.userData.maxBar;
        visuals.setGaugePressure('discharge', null, false);
        assert.strictEqual(dg.userData.statusDot.material.color.getHex(), 0x7d878f, 'unavailable pressure leaves gauge neutral grey');
        assert.ok(Math.abs(dg.userData.needlePivot.rotation.z) < 1e-6, 'unavailable pressure parks straight up neutral');
        visuals.setGaugePressure('discharge', 0, true);
        assert.strictEqual(dg.userData.statusDot.material.color.getHex(), 0x35c07a, 'valid 0 bar activates green status dot');
        assert.ok(Math.abs(dg.userData.needlePivot.rotation.z - (135 * Math.PI / 180)) < 1e-6, '0 bar maps to bottom-left 7:30 (+135 deg)');
        visuals.setGaugePressure('discharge', maxBar * 0.5, true);
        assert.ok(Math.abs(dg.userData.needlePivot.rotation.z) < 1e-6, '50% maps straight up 12:00 (0 deg)');
        visuals.setGaugePressure('discharge', maxBar * 2, true);
        assert.ok(Math.abs(dg.userData.needlePivot.rotation.z + (135 * Math.PI / 180)) < 1e-6, 'over-range pressure clamps to bottom-right 4:30 (-135 deg)');
        // Frame-rate-independent damping check: two 0.05s steps == one 0.10s step
        visuals.setGaugePressure('discharge', 0, true);
        visuals.setGaugePressure('discharge', maxBar, true, 0.10);
        var singleStepAngle = dg.userData.needlePivot.rotation.z;
        visuals.setGaugePressure('discharge', 0, true);
        visuals.setGaugePressure('discharge', maxBar, true, 0.05);
        visuals.setGaugePressure('discharge', maxBar, true, 0.05);
        var twoStepAngle = dg.userData.needlePivot.rotation.z;
        assert.ok(Math.abs(singleStepAngle - twoStepAngle) < 1e-6, 'exponential gauge damping is frame-rate independent');
        assert.ok(singleStepAngle < (135 * Math.PI / 180) && singleStepAngle > (-135 * Math.PI / 180), 'damping moves smoothly without instant snap');
        // Verify solid front plate opaque at 0% cutaway and fades smoothly at nonzero cutaway
        var frontPlate = pump.group.getObjectByName('volute-front-plate');
        var casingMesh = pump.group.getObjectByName('centrifugal-volute-casing');
        visuals.setCutaway(0);
        assert.strictEqual(frontPlate.material.transparent, false, '0% cutaway keeps front volute plate opaque solid');
        assert.strictEqual(frontPlate.material.opacity, 1, '0% cutaway keeps front plate opacity 1');
        visuals.setCutaway(50);
        assert.ok(casingMesh.material.transparent === true && casingMesh.material.opacity < 0.7 && casingMesh.material.opacity > 0.3, '50% cutaway applies intermediate opacity');
        assert.ok(frontPlate.material.opacity < casingMesh.material.opacity, 'front plate fades further than shell at 50% cutaway');
        visuals.setCutaway(0);
        assert.strictEqual(casingMesh.material.transparent, false, '0% cutaway restores opaque casing');
        assert.strictEqual(casingMesh.material.opacity, 1, '0% cutaway restores full opacity');
        visuals.setXray(app.xray);
      }
      var routeLength = 0;
      powerCable.userData.routePoints.slice(1).forEach(function (point, index) {
        var previous = powerCable.userData.routePoints[index];
        routeLength += point.distanceTo(previous);
        assert.ok(Number.isFinite(point.x) && Number.isFinite(point.y) && Number.isFinite(point.z),
          type + ' power route coordinates are finite');
      });
      assert.ok(routeLength > (type === 'piston' ? 1.4 : 1.8), type + ' power conduit provides enough path length for separated animated markers');
    }
    var motor = null;
    pump.group.traverse(function (o) { if (o.userData && o.userData.thermalRole === 'motor') motor = o; });
    var baseline = motor.material.color.getHex();
    // Missing temperature must leave base neutral material intact
    visuals.update({ rpm: 1800, currentA: 65, bearingTempC: null, motorTempC: null,
      ambientTempC: 22, vibrationMmS: 0, temp: null }, 0.04);
    assert.strictEqual(motor.material.color.getHex(), baseline, type + ' unavailable temp does not paint fake heat');
    visuals.update({ rpm: 1800, currentA: 65, bearingTempC: 92, motorTempC: 108,
      ambientTempC: 22, vibrationMmS: 8, temp: 92 }, 0.04);
    assert.notStrictEqual(motor.material.color.getHex(), baseline, type + ' motor heat color responds');
    assert.strictEqual(motor.material.transparent, true, type + ' thermal part follows X-Ray');
    assert.ok(pump.group.children.some(function (o) { return o.name === 'illustrative-power-marker' && o.visible; }), type + ' subtle power marker is visible under load');
    visuals.update({ rpm: 1800, currentA: null, bearingTempC: 50, motorTempC: 50,
      ambientTempC: 22, vibrationMmS: 0, temp: 50 }, 0.04);
    assert.ok(!pump.group.children.some(function (o) { return o.name === 'illustrative-power-marker' && o.visible; }), type + ' unavailable power hides power markers');
    visuals.update({ rpm: 1800, currentA: 65, bearingTempC: 92, motorTempC: 100, motorOverload: true,
      ambientTempC: 22, vibrationMmS: 8, temp: 92 }, 0.04);
    assert.ok(pump.group.children.some(function (o) { return o.name.indexOf('motor-smoke-puff-') === 0 && o.visible; }),
      type + ' emits fault smoke from an overheated or overloaded motor');
    visuals.setHeatEnabled(false);
    assert.strictEqual(motor.material.color.getHex(), baseline, type + ' heat toggle restores base color');
    visuals.dispose();
  });
});

check('fluid stream follows all pump routes, responds to flow, and remains fixed while paused', function () {
  var THREE = require('../vendor/three.min.js');
  var gradient = { addColorStop: function () {} };
  var canvas = { getContext: function () { return {
    createRadialGradient: function () { return gradient; }, beginPath: function () {},
    arc: function () {}, fill: function () {}, set fillStyle(value) {}
  }; } };
  var context = { THREE: THREE, document: { createElement: function () { return canvas; } } };
  context.window = context; context.App = { xray: false, flowVisible: true };
  vm.runInNewContext(fs.readFileSync(path.join(rootDir, 'app/visuals/flow.js'), 'utf8'), context, { filename: 'flow.js' });
  var scene = new THREE.Scene();
  var stream = context.FlowStream.mount(scene, 'centrifugal');
  stream.update(0.05, 52, 0.72, 0.1);
  var moved = stream.points.geometry.attributes.position.array.slice();
  assert.ok(Array.prototype.every.call(moved, Number.isFinite));
  var color = stream.points.geometry.attributes.color.array;
  assert.ok(color[2] > color[0] && color[2] > color[1], 'fluid is visibly blue');
  [0.28, 0.40, 0.72].forEach(function (edge) {
    var before = stream.samplePath(edge - 0.0001), after = stream.samplePath(edge + 0.0001);
    var gap = Math.sqrt(before.reduce(function (sum, value, i) { return sum + Math.pow(value - after[i], 2); }, 0));
    assert.ok(gap < 0.12, 'centrifugal route is continuous at section ' + edge);
  });
  ['piston', 'gear', 'centrifugal'].forEach(function (type) {
    stream.setType(type);
    stream.update(0.05, type === 'piston' ? 20 : 48, 0.7, 0.45);
    assert.ok(Array.prototype.every.call(stream.points.geometry.attributes.position.array, Number.isFinite));
    assert.strictEqual(stream.points.material.depthTest, true, type + ' particles respect solid casing depth when cutaway is off');
    stream.tube.traverse(function (part) {
      if (part.material) assert.strictEqual(part.material.depthTest, true, type + ' guide respects solid casing depth when cutaway is off');
    });
    stream.update(0.05, type === 'piston' ? 20 : 48, 0.7, 0.45, 4.0, { cutawayActive: true });
    assert.strictEqual(stream.points.material.depthTest, false, type + ' particles remain visible through translucent casing when cutaway is active');
    stream.tube.traverse(function (part) {
      if (part.material) assert.strictEqual(part.material.depthTest, false, type + ' guide remains visible through translucent casing when cutaway is active');
    });
    stream.update(0.05, type === 'piston' ? 20 : 48, 0.7, 0.45, 4.0, { cutawayActive: false });
    if (type === 'piston') {
      var branches = [0, 1, 2].map(function (branch) { return stream.samplePath(0.5, branch); });
      assert.deepStrictEqual(branches.map(function (p) { return p[0]; }), [-1.4, -0.3, 0.8],
        'piston flow particles use all three cylinder branches');
      assert.deepStrictEqual(branches.map(function (p) { return p[2]; }), [-0.12, 0, 0.12],
        'piston flow particles stay inside their separate bores');
      assert.strictEqual(stream.tube.children.length, 3, 'piston flow guide includes all cylinder branches');
      [0, 1, 2].forEach(function (branch) {
        var inlet = stream.samplePath(0, branch), outlet = stream.samplePath(1, branch);
        assert.ok(Math.abs(inlet[0] + 2.65) < 1e-8 && Math.abs(inlet[1] - 1.88) < 1e-8,
          'piston branch ' + branch + ' begins at the inlet mouth');
        assert.ok(Math.abs(outlet[0] - 2.05) < 1e-8 && Math.abs(outlet[1] - 3.62) < 1e-8,
          'piston branch ' + branch + ' ends at the discharge mouth');
      });
    } else if (type === 'gear') {
      assert.strictEqual(Array.from(stream.samplePath(0)).join(','), '-0.3,0.185,0', 'gear route starts at the suction mouth');
      assert.strictEqual(Array.from(stream.samplePath(1)).join(','), '-0.3,3.675,0', 'gear route ends at the discharge mouth');
      assert.strictEqual(stream.tube.children.length, 2, 'gear flow splits around both gear perimeters');
      for (var routeStep = 0; routeStep <= 20; routeStep++) {
        [0, 1].forEach(function (branch) {
          var gearPoint = stream.samplePath(routeStep / 20, branch);
          assert.ok(Math.abs(gearPoint[0] + 0.3) < 1e-8 && gearPoint[1] >= 0.185 && gearPoint[1] <= 3.675,
            'gear branch stays within the axial pump plane and port span');
        });
      }
      assert.ok(stream.samplePath(0.6, 0)[2] < -1.5 && stream.samplePath(0.6, 1)[2] > 1.5,
        'gear branches pass around the outside of the meshing pair');
    } else {
      var suction = stream.samplePath(0), discharge = stream.samplePath(1);
      assert.strictEqual(Array.from(suction).join(','), '-2.05,1.86,0', 'centrifugal route starts at the suction flange');
      assert.strictEqual(Array.from(discharge).join(','), '-0.3,4.34,0', 'centrifugal route ends at the discharge flange');
    }
  });
  var beforeSeek = stream.points.geometry.attributes.position.array.slice();
  stream.setSample(40);
  stream.update(0, 48, 0.7, 0.45);
  var beforePause = stream.points.geometry.attributes.position.array.slice();
  assert.notDeepStrictEqual(Array.from(beforePause), Array.from(beforeSeek), 'replay sample seek updates flow phase');
  stream.update(0, 48, 0.7, 0.45);
  assert.deepStrictEqual(Array.from(beforePause), Array.from(stream.points.geometry.attributes.position.array));
  stream.setType('gear');
  stream.update(0.016, 0, 0, 1, 0);
  assert.strictEqual(stream.tube.visible, false, 'zero flow suppresses through-flow guide');
  assert.strictEqual(stream.points.visible, false, 'zero flow on stationary gear pump hides flow particles');
  stream.setType('centrifugal');
  stream.update(0.016, 0, 0, 1, 5.0, { flowAvailable: true, isCavitating: true });
  assert.strictEqual(stream.tube.visible, false, 'dead-head centrifugal hides through-flow guide');
  assert.strictEqual(stream.points.visible, true, 'rotating dead-head centrifugal shows internal recirculation');
  assert.strictEqual(stream.cavitationPoints.visible, true, 'cavitation bubbles appear independently when cavitating');
  stream.update(0.016, 0, 0, 1, 0, { flowAvailable: false, isCavitating: false });
  assert.strictEqual(stream.points.visible, false, 'unavailable flow suppresses fluid animation');
  assert.strictEqual(stream.cavitationPoints.visible, false, 'no cavitation bubbles when false');
  context.App.xray = true;
  stream.update(0.016, 20, 0.7, 0.2, 4.0, { flowAvailable: true });
  assert.strictEqual(stream.tube.visible, true, 'flow guide stays visible in X-Ray mode when flow is positive');
});

check('data contract validates units, rejects NaN/Infinity, preserves provenance, and exports escaped CSV', function () {
  var Contract = require('../app/core/data-contract.js');
  var StateModel = require('../app/core/state-model.js');
  var good = Contract.validateRecord({
    schema_version: '1.0',
    asset_id: 'HW-01',
    pump_type: 'centrifugal',
    timestamp: '2026-12-23T05:00:00Z',
    provenance: 'HARDWARE',
    pressure_ref: 'gauge',
    units: { flow_m3h: 'L/min', discharge_kpa: 'bar', bearing_temp_c: 'C' },
    flow_m3h: 50,
    discharge_kpa: 4.2,
    bearing_temp_c: 55
  });
  assert.strictEqual(good.ok, true);
  assert.strictEqual(good.record.provenance, 'HARDWARE');
  assert.ok(Math.abs(good.record.flow_m3h - 3.0) < 1e-6, 'converts L/min to m3/h');
  assert.ok(Math.abs(good.record.discharge_kpa - 420) < 1e-6, 'converts bar to kPa');
  assert.strictEqual(good.record.suction_kpa, null, 'missing channel stays null (never invented)');
  assert.ok(good.quality.missingChannels.indexOf('suction_kpa') >= 0);

  var bad = Contract.validateRecord({ timestamp: '2026-12-23T05:01:00Z', flow_m3h: NaN, discharge_kpa: Infinity, bearing_temp_c: 999 });
  assert.strictEqual(bad.ok, false, 'rejects NaN, Infinity, and out-of-range readings');
  assert.strictEqual(bad.record.flow_m3h, null);
  assert.strictEqual(bad.record.discharge_kpa, null);
  assert.strictEqual(bad.record.bearing_temp_c, null);

  var sm = StateModel.create();
  assert.strictEqual(sm.state.source.provenance, 'UNAVAILABLE');
  sm.applySample(good.record, good.quality, good.timestampMs);
  assert.strictEqual(sm.state.source.provenance, 'HARDWARE');
  sm.markStale('disconnect');
  assert.strictEqual(sm.state.source.connectionState, 'stale');
  assert.ok(sm.state.source.qualityFlags.indexOf('stale') >= 0);

  var csv = Contract.exportSessionCsv([{ record: good.record, quality: good.quality, derived: { hydraulicPowerKw: 0.35 } }]);
  assert.ok(csv.indexOf('HARDWARE') >= 0 && csv.indexOf('m³/h') >= 0 && csv.indexOf('quality_flags') >= 0);
  assert.strictEqual(Contract.escapeCsvCell('a,"b"'), '"a,""b"""');
});

check('physics pumpCurve handles centrifugal dead-head, PD mode, missing speed, and evaluateFromTelemetry honesty', function () {
  var context = { window: null, console: console };
  context.window = context;
  vm.runInNewContext(fs.readFileSync(path.join(rootDir, 'app/physics/physics.js'), 'utf8'), context, { filename: 'physics-upgrade.js' });
  var unavail = context.Physics.pumpCurve('centrifugal', null, 0.2, 0, 12);
  assert.strictEqual(unavail.status, 'unavailable');
  assert.strictEqual(unavail.op, null);
  var dead = context.Physics.pumpCurve('centrifugal', 1.0, 1.0, 0, 12);
  assert.strictEqual(dead.status, 'dead_head');
  assert.strictEqual(dead.op.q, 0);
  assert.strictEqual(dead.op.eff, 0);
  assert.ok(Number.isFinite(dead.op.h) && dead.op.h > 0);
  var pd = context.Physics.pumpCurve('piston', 0.8, 0.4, 0, 12);
  assert.strictEqual(pd.curveType, 'positive_displacement');
  assert.strictEqual(pd.opSource, 'MODEL ESTIMATE');
  var derivedMissing = context.Physics.evaluateFromTelemetry('centrifugal', { flow_m3h: 40 });
  assert.strictEqual(derivedMissing.hydraulicPowerKw, null, 'missing pressures keep power null');
  assert.strictEqual(derivedMissing.npshMarginBar, null, 'missing suction/fluid temp keep NPSH null');
});

check('standalone external simulator exists outside main app and generates hidden-truth challenges', function () {
  var simDir = path.resolve(rootDir, '..', '..', 'pump-data-simulator');
  assert.ok(fs.existsSync(path.join(simDir, 'server.js')), 'external simulator server.js exists');
  assert.ok(fs.existsSync(path.join(simDir, 'index.html')), 'external simulator index.html exists');
  var ExtSim = require(path.join(simDir, 'simulator-core.js'));
  var Contract = require('../app/core/data-contract.js');
  var sess = ExtSim.createSession({ scenario: 'suction_cavitation', pumpType: 'centrifugal', seed: 101 });
  var ch = sess.generateChallenge(20);
  var det = Contract.detectChallenge(ch);
  assert.ok(det && det.groundTruth.fault === 'suction_starved');
  assert.strictEqual(det.provenance, 'EXTERNAL SIMULATOR');
  assert.strictEqual(ch.records[0].scenario_label, undefined, 'challenge records strip scenario label');
  assert.strictEqual(ch.records[0].event_tag, undefined, 'challenge records strip event tag');
});

check('final polish invariants: contradictions preserved, tabs/thermal/hint/legend wired, and trip health policy', function () {
  var context = { window: null, console: console };
  context.window = context;
  vm.runInNewContext(fs.readFileSync(path.join(rootDir, 'app/physics/physics.js'), 'utf8'), context, { filename: 'physics-polish.js' });
  // Contradictory raw hardware pair (discharge < suction while running) must NOT be rewritten
  var contra = context.Physics.evaluateFromTelemetry('centrifugal', {
    speed_rpm: 2400, suction_kpa: 220, discharge_kpa: 110, bearing_temp_c: 126, tripped: false, pressure_ref: 'gauge'
  });
  assert.strictEqual(contra.suctionBar, 2.2, 'raw suction pressure is preserved unaltered');
  assert.strictEqual(contra.dischargeBar, 1.1, 'raw discharge pressure is preserved unaltered');
  assert.strictEqual(contra.pressureContradiction, true, 'flags discharge < suction contradiction');
  assert.strictEqual(contra.overtempThresholdExceeded, true, 'flags bearing >= 120 C threshold');
  assert.strictEqual(contra.tripContradiction, true, 'flags overtemp without hardware trip');
  assert.strictEqual(contra.assetStatus, 'CRITICAL');
  assert.ok(contra.estConditionPct <= 40, 'derived condition estimate drops during critical contradiction');
  // Reported trip preserves raw telemetry & yields TRIPPED status
  var tripped = context.Physics.evaluateFromTelemetry('centrifugal', {
    speed_rpm: 400, flow_m3h: 12, suction_kpa: 150, discharge_kpa: 200, bearing_temp_c: 125, tripped: true
  });
  assert.strictEqual(tripped.assetStatus, 'TRIPPED');
  assert.strictEqual(tripped.rpm, 400, 'raw hardware RPM is never silently zeroed on trip');
  assert.strictEqual(tripped.estConditionPct, 15, 'derived condition reflects tripped state');

  // Verify HTML/CSS polish: Telemetry/Source tabs, solid red-orange heat legend, thermal top:64 right:16 z:20, hint help button
  var html = fs.readFileSync(path.join(rootDir, 'index.html'), 'utf8');
  var css = fs.readFileSync(path.join(rootDir, 'app/styles/main.css'), 'utf8');
  var scriptSrc = fs.readFileSync(path.join(rootDir, 'app/core/script.js'), 'utf8');
  assert.ok(html.indexOf('id="tabTelemetry"') !== -1 && html.indexOf('id="tabSource"') !== -1, 'Telemetry/Source tabs present');
  assert.ok(html.indexOf('id="panelTelemetry"') !== -1 && html.indexOf('id="panelSource"') !== -1, 'Telemetry/Source tabpanels present');
  assert.ok(html.indexOf('id="btnShowHint"') !== -1, 'orbit hint help button present');
  assert.strictEqual(html.indexOf('twin-sensor-trust'), -1, 'bottom Quality/Stale/Stuck/Source container is removed');
  assert.ok(css.indexOf('position: fixed; bottom: 44px; left: 50%;') !== -1, 'camera presets sit above the bottom legend');
  assert.ok(css.indexOf('bottom: 8px; transform: translateX(-50%)') !== -1, 'legend remains anchored with a clear bottom inset');
  assert.ok(css.indexOf('.hint { bottom: 88px;') !== -1, 'navigation hint sits above the camera presets');
  assert.ok(css.indexOf('.hint { bottom: max(176px, calc(44vh + 68px)); }') !== -1, 'mobile navigation hint clears the control dock and presets');
  assert.ok(css.indexOf('.legend-heat { background: #f05a28;') !== -1, 'heat legend swatch is solid red-orange');
  assert.ok(css.indexOf('top: 64px; right: 16px; z-index: 20;') !== -1, 'thermal scale anchored below top-right toolbar');
  assert.ok(css.indexOf('.hint.faded') !== -1, 'orbit hint fade rule present');
  assert.ok(scriptSrc.indexOf('healthEst = Math.min(25') !== -1, 'virtual trip applies documented health penalty');
  assert.ok(scriptSrc.indexOf('stoppedZero ? 0 : Math.max(suctionBar, suctionBar + headBar)') !== -1, 'virtual forward pump enforces discharge >= suction');
});

check('Phase B hardening: configurable cadence, guarded baseline learning, heuristic confidenceType, immutable what-if, and safe CSV', function () {
  // 1. Configurable cadenceMs avoids false stale flags on 1-second feeds
  var qFast = Quality.create({ cadenceMs: 1000, requireMode: true });
  var base = Date.UTC(2026, 11, 23, 10, 0, 0);
  var rA = { timestamp: new Date(base).toISOString(), operating_mode: 'normal', flow_m3h: 52, suction_kpa: 150, discharge_kpa: 430, vibration_mms: 2.1, bearing_temp_c: 52, motor_temp_c: 68, motor_current_a: 62, voltage_v: 404, speed_rpm: 1800, valve_pct: 80, ambient_temp_c: 22, run_hours: 100, starts_count: 10, sensor_quality: ['ok'] };
  var rB = Object.assign({}, rA, { timestamp: new Date(base + 2000).toISOString(), flow_m3h: 52.1 });
  var rC = Object.assign({}, rA, { timestamp: new Date(base + 7000).toISOString(), flow_m3h: 52.2 });
  assert.strictEqual(qFast.check(rA).ok, true);
  assert.strictEqual(qFast.check(rB).ok, true, '2s gap is valid for 1s cadence');
  assert.ok(qFast.check(rC).flags.indexOf('stale') !== -1, '5s gap (>3x 1s cadence) flagged stale');
  var rNoMode = Object.assign({}, rA, { timestamp: new Date(base + 8000).toISOString() });
  delete rNoMode.operating_mode;
  assert.ok(qFast.check(rNoMode).flags.indexOf('missing') !== -1, 'missing operating_mode flagged when requireMode=true');

  // 2. Baseline learning skips samples with active alarm or explicit fault tag during warm-up
  var run = Sim.simulate({ seed: 42, faultType: 'bearing_wear', faultStart: 12, sensorDropouts: false });
  var eng = Engine.create();
  for (var k = 0; k < 20; k++) eng.step(run.records[k]);
  var baseBefore = eng.snapshot().baseline.normal;
  var tagFaultRec = Object.assign({}, run.records[19], { timestamp: new Date(Date.parse(run.records[19].timestamp) + 60000).toISOString(), bearing_temp_c: 99, event_tag: 'bearing_overheat' });
  eng.step(tagFaultRec);
  var baseAfter = eng.snapshot().baseline.normal;
  if (baseBefore && baseBefore.bearing_temp_c && baseAfter && baseAfter.bearing_temp_c) {
    assert.strictEqual(baseAfter.bearing_temp_c.samples, baseBefore.bearing_temp_c.samples, 'fault-tagged sample does not learn into baseline');
  }

  // 3. Diagnosis marks heuristic-score (uncalibrated)
  var Diagnose = require('../core/diagnose.js');
  var dx = Diagnose.rank({ vibration_mms: { score: 0.9, signal: 'severe' }, bearing_temp_c: { score: 0.8, signal: 'high' } });
  assert.strictEqual(dx[0].confidenceType, 'heuristic-score');

  // 4. What-if never mutates its input snapshot
  var ctx = Object.freeze({ rulHours: 40, ratePerHour: 0.01, wear: 0.25, risk: 0.4, condition: 0.75,
    topHypothesis: 'bearing_wear', flowM3h: 50, diffPressureKpa: 380, motorCurrentA: 65, bearingTempC: 60, ambientTempC: 22 });
  var wi = WhatIf.evaluate(ctx);
  assert.strictEqual(wi.scenarios.length, 4);

  // 5. twin-ui exportReportJson includes modelVersion and exportTrajectoryCsv quotes special chars
  var ids = ['twinNodes', 'twinChannels', 'twinDiag', 'twinTrend', 'twinResiduals', 'twinRul', 'twinWhatIf',
    'sensorQuality', 'sensorStale', 'sensorStuck', 'sensorProvenance', 'twinEventTimeline'];
  var elements = {};
  ids.forEach(function (id) { elements[id] = { innerHTML: '', textContent: '', className: '' }; });
  var customRec = Object.assign({}, rA, { operating_mode: 'normal', provenance: 'TEST, "QUOTED"' });
  var fakeWindow = { PumpEngine: Engine, App: {}, location: { search: '' } };
  var fakeDoc = { body: { classList: { contains: function () { return false; } } }, getElementById: function (id) { return elements[id] || null; } };
  vm.runInNewContext(fs.readFileSync(path.join(rootDir, 'app/core/twin-ui.js'), 'utf8'), {
    window: fakeWindow, document: fakeDoc, setInterval: function () { return 1; }, clearInterval: function () {},
    parseInt: parseInt, isFinite: isFinite
  }, { filename: 'twin-ui-phaseb.js' });
  fakeWindow.__twin.loadRecords([customRec], 'DATASET REPLAY');
  var report = fakeWindow.__twin.exportReportJson();
  assert.strictEqual(report.modelVersion, 'pumptwin-core-1.0');
  var csv = fakeWindow.__twin.exportTrajectoryCsv();
  assert.ok(csv.indexOf('"TEST, ""QUOTED"""') !== -1, 'trajectory CSV quotes commas and double quotes');
});

check('conservation sanity check, schema alignment, and provenance doc exist', function () {
  var context = { window: null, console: console };
  context.window = context;
  vm.runInNewContext(fs.readFileSync(path.join(rootDir, 'app/physics/physics.js'), 'utf8'), context, { filename: 'physics-sanity.js' });
  var pt = context.Physics.solve('centrifugal', 0.8, 0.25, 0.1);
  assert.strictEqual(context.Physics.validateOperatingPoint(pt).ok, true, 'valid centrifugal point passes conservation checks');
  var bad = context.Physics.validateOperatingPoint({ flow: -5, eff: 1.4, power: 5, shaftPower: 2, rpm: 1800, suctionBar: 2, dischargeBar: 1 });
  assert.strictEqual(bad.ok, false);
  assert.strictEqual(bad.checks.nonNegativeFlow, false);
  assert.strictEqual(bad.checks.validEfficiency, false);
  assert.strictEqual(bad.checks.powerConsistent, false);
  assert.strictEqual(bad.checks.headPressureConsistent, false);

  var Schema = require('../core/schema.js');
  assert.ok(Schema.FIELDS.fluid_temp_c && Schema.FIELDS.pressure_ref, 'core schema aligned with data contract');
  assert.ok(fs.existsSync(path.join(rootDir, 'docs/PROVENANCE.md')), 'docs/PROVENANCE.md exists');
});

check('Phase 6 upgrades: custom what-if, pattern memory, baseline snapshot validation, landscape, and state export/import', function () {
  var WhatIf = require('../core/whatif.js');
  var Engine = require('../core/engine.js');
  var Sim = require('../sim/telemetry-sim.js');

  // 1. suction_starved copy matches downtime (8h)
  var sucActs = WhatIf.buildActions('suction_starved');
  var repAct = sucActs.filter(function (a) { return a.id === 'replace'; })[0];
  assert.strictEqual(repAct.downtime, 8);
  assert.ok(repAct.note.toLowerCase().indexOf('eight-hour') !== -1, 'suction repair note matches 8h downtime');

  // 2. Custom what-if is deterministic and never mutates snapshot
  var ctx = Object.freeze({
    wear: 0.2, condition: 0.8, ratePerHour: 0.008, risk: 0.3,
    flowM3h: 50, diffPressureKpa: 380, motorCurrentA: 65, bearingTempC: 60, ambientTempC: 25
  });
  var hi = WhatIf.evaluateCustom(ctx, { speedPct: 115, flowPct: 110, ambientTempC: 35 });
  var lo = WhatIf.evaluateCustom(ctx, { speedPct: 75, flowPct: 80, ambientTempC: 20 });
  assert.strictEqual(hi.provenance, 'MODEL COUNTERFACTUAL');
  assert.ok(hi.outcome24h.flowM3h > lo.outcome24h.flowM3h, 'higher speed/flow duty produces higher projected flow');
  assert.ok(hi.outcome24h.healthPct <= lo.outcome24h.healthPct, 'higher stress does not produce better 24h health');

  // 3. Engine pattern memory deduplicates, caps at 50, resolves, and clears cleanly
  var eng = Engine.create({ assetId: 'pump-alpha' });
  var run = Sim.simulate({ seed: 42, faultType: 'bearing_wear', faultStart: 100, sensorDropouts: false });
  run.records.forEach(function (r) { eng.step(r); });
  var pats = eng.getPatterns();
  assert.ok(pats.length >= 1 && pats.length <= 50, 'pattern memory captures anomalies and stays bounded');
  assert.strictEqual(pats[0].assetId, 'pump-alpha');
  assert.strictEqual(pats[0].modelVersion, 'pumptwin-core-1.0');
  assert.strictEqual(pats[0].resolved, false);
  assert.strictEqual(eng.resolvePattern(pats[0].id, 'Replaced bearing'), true);
  assert.strictEqual(eng.getPatterns()[0].resolved, true);

  // 4. Baseline snapshot export/restore rejects wrong asset, version, expired, and accepts valid
  var bSnap = eng.exportBaselineSnapshot();
  assert.strictEqual(bSnap.assetId, 'pump-alpha');
  assert.ok(bSnap.modeCount >= 1);
  var engWrongAsset = Engine.create({ assetId: 'pump-beta' });
  assert.strictEqual(engWrongAsset.restoreBaselineSnapshot(bSnap).ok, false);
  var engBadVer = Engine.create({ assetId: 'pump-alpha' });
  assert.strictEqual(engBadVer.restoreBaselineSnapshot(Object.assign({}, bSnap, { modelVersion: '0.1' })).ok, false);
  var engExpired = Engine.create({ assetId: 'pump-alpha' });
  assert.strictEqual(engExpired.restoreBaselineSnapshot(Object.assign({}, bSnap, { savedAt: '2020-01-01T00:00:00Z' })).ok, false);
  var engOk = Engine.create({ assetId: 'pump-alpha' });
  var resOk = engOk.restoreBaselineSnapshot(bSnap);
  assert.strictEqual(resOk.ok, true);
  assert.ok(resOk.restoredChannels > 0);
  eng.clearPatterns();
  assert.strictEqual(eng.getPatterns().length, 0);

  // 5. twin-ui landscape rendering + safe exportTwinState / importTwinState
  var ids = ['twinNodes', 'twinChannels', 'twinDiag', 'twinTrend', 'twinResiduals', 'twinRul', 'twinWhatIf',
    'twinPatterns', 'twinEventTimeline'];
  var elements = {};
  ids.forEach(function (id) { elements[id] = { innerHTML: '', textContent: '', className: '' }; });
  var fakeWindow = { PumpEngine: Engine, PumpWhatIf: WhatIf, App: {}, location: { search: '' } };
  var fakeDoc = { body: { classList: { contains: function () { return false; } } }, getElementById: function (id) { return elements[id] || null; } };
  vm.runInNewContext(fs.readFileSync(path.join(rootDir, 'app/core/twin-ui.js'), 'utf8'), {
    window: fakeWindow, document: fakeDoc, setInterval: function () { return 1; }, clearInterval: function () {},
    parseInt: parseInt, isFinite: isFinite
  }, { filename: 'twin-ui-phase6.js' });
  fakeWindow.__twin.loadRecords(run.records.slice(0, 260), 'DATASET REPLAY');
  fakeWindow.__twin.seek(259);
  assert.ok(elements.twinDiag.innerHTML.indexOf('Uncalibrated heuristic') !== -1, 'diagnosis landscape renders on faulted sample');
  assert.ok(elements.twinWhatIf.innerHTML.indexOf('wi-explorer') !== -1, 'custom what-if explorer renders');
  var st = fakeWindow.__twin.exportTwinState();
  assert.strictEqual(st.twinStateVersion, '2.0');
  assert.strictEqual(fakeWindow.__twin.importTwinState({ twinStateVersion: '1.0' }).ok, false, 'rejects wrong state version');
  assert.strictEqual(fakeWindow.__twin.importTwinState({ twinStateVersion: '2.0', modelVersion: 'pumptwin-core-1.0', assetId: 'x', rul: { overall: NaN } }).ok, false, 'rejects NaN RUL');
  var imp = fakeWindow.__twin.importTwinState(st, { restoreBaseline: false });
  assert.strictEqual(imp.ok, true);
  assert.strictEqual(fakeWindow.__twin.sourceLabel, 'IMPORTED STATE');
});

check('AI integration context (baselineProgress, explain, rankingReason) and intact index.html invariants', function () {
  var Engine = require('../core/engine.js');
  var Diagnose = require('../core/diagnose.js');
  var Sim = require('../sim/telemetry-sim.js');

  var eng = Engine.create();
  var run = Sim.simulate({ seed: 42, faultType: 'bearing_wear', faultStart: 120, sensorDropouts: false });
  var rWarm = eng.step(run.records[0]);
  assert.ok(typeof rWarm.detection.baselineProgress === 'number' && rWarm.detection.baselineProgress < 1, 'baselineProgress reports warm-up fraction');
  var rLast = null;
  for (var i = 1; i < 240; i++) rLast = eng.step(run.records[i]);
  assert.strictEqual(rLast.detection.baselineProgress, 1, 'baselineProgress reaches 1 once ready');
  assert.ok(rLast.detection.channels.vibration_mms && typeof rLast.detection.channels.vibration_mms.explain === 'string', 'scored channel includes explain text');

  var dx = Diagnose.rank({ vibration_mms: { score: 0.9, signal: 'severe' }, bearing_temp_c: { score: 0.78, signal: 'high' } });
  assert.ok(typeof dx[0].scoreGap === 'number' && dx[0].scoreGap > 0, 'top hypothesis reports positive scoreGap');
  assert.ok(typeof dx[0].supportRatio === 'number', 'hypothesis reports supportRatio');
  assert.ok(typeof dx[0].rankingReason === 'string' && dx[0].rankingReason.length > 0, 'hypothesis includes plain-language rankingReason');

  var html = fs.readFileSync(path.join(rootDir, 'index.html'), 'utf8');
  ['id="orbitHint"', 'class="visual-legend"', 'id="twinRight"', 'id="twinPatterns"',
    'id="btnImportState"', 'id="undoToast"', 'data-preset="reset"'].forEach(function (tok) {
    assert.ok(html.indexOf(tok) !== -1, 'index.html preserves required element: ' + tok);
  });
  assert.ok(html.indexOf('M4 12h16M8 8l4 8-4 8') === -1, 'broken bowtie fluid icon removed');
  assert.ok(html.indexOf('M8 12l4-4 4 4-4 4M16 12l-4 4-4-4') === -1, 'broken diamond orbit icon removed');
});

check('charts module, RFC-4180 uploader honesty, fleet/replay handoffs, manifest, and replay bar', function () {
  var Charts = require('../app/visuals/charts.js');
  var hqEmpty = Charts.buildHqCurveHtml({ status: 'unavailable', note: 'Missing speed' });
  assert.ok(hqEmpty.indexOf('Missing speed') !== -1, 'empty H-Q renders honest note');
  var hq = Charts.buildHqCurveHtml({
    status: 'ok', curveType: 'centrifugal', qMax: 80, hMax: 8, opSource: 'MODEL ESTIMATE',
    curve: [{ q: 0, h: 6 }, { q: 60, h: 2 }], systemCurve: [{ q: 0, h: 1 }, { q: 60, h: 4 }],
    bep: { q: 40, h: 4 }, op: { q: 42, h: 3.8 }
  });
  assert.ok(hq.indexOf('<svg') !== -1 && hq.indexOf('MODEL ESTIMATE') !== -1);
  assert.ok(Charts.buildLiveTrendsHtml([]).indexOf('No trend samples') !== -1);

  var upload = require('../simulation-studio/upload.js');
  var quotedCsv = 'timestamp,flow_m3h,operating_mode\n2026-12-23T08:00:00Z,50.5,"normal"\n2026-12-23T08:01:00Z,51.0,"normal, ""check"""';
  var parsedQ = upload.parseCsv(quotedCsv);
  assert.strictEqual(parsedQ.rows.length, 2);
  assert.strictEqual(parsedQ.rows[1].operating_mode, 'normal, "check"', 'RFC-4180 escaped quotes preserved');
  var normNoDefaults = upload.normalizeRows([parsedQ.rows[0]], upload.autoMap(parsedQ.headers), 'A1', { provenance: 'BASELINE DATA' });
  assert.strictEqual(normNoDefaults[0].provenance, 'BASELINE DATA');
  assert.strictEqual(normNoDefaults[0].voltage_v, undefined, 'missing voltage_v is not invented');
  assert.strictEqual(normNoDefaults[0].ambient_temp_c, undefined, 'missing ambient_temp_c is not invented');
  assert.strictEqual(normNoDefaults[0].valve_pct, undefined, 'missing valve_pct is not invented');

  var manifest = JSON.parse(fs.readFileSync(path.join(rootDir, 'manifest.json'), 'utf8'));
  assert.strictEqual(manifest.short_name, 'PumpTwin');

  var html = fs.readFileSync(path.join(rootDir, 'index.html'), 'utf8');
  ['href="manifest.json"', 'src="app/visuals/charts.js"', 'id="replayBar"', 'id="btnClearUpload"', 'id="shortcutsDialog"'].forEach(function (tok) {
    assert.ok(html.indexOf(tok) !== -1, 'index.html includes ' + tok);
  });
  var fleetHtml = fs.readFileSync(path.join(rootDir, 'fleet.html'), 'utf8');
  assert.ok(fleetHtml.indexOf('id="fleetTypeFilter"') !== -1 && fleetHtml.indexOf('id="fleetUrgFilter"') !== -1);
  var fleetJs = fs.readFileSync(path.join(rootDir, 'app/core/fleet.js'), 'utf8');
  assert.ok(fleetJs.indexOf('pumptwin.customTelemetry') !== -1 && fleetJs.indexOf('DATASET REPLAY') !== -1);
  var replayHtml = fs.readFileSync(path.join(rootDir, 'simulation-studio/replay.html'), 'utf8');
  assert.ok(replayHtml.indexOf('telemetry-sim.js') !== -1 && replayHtml.indexOf('pumptwin.customTelemetry') !== -1);
});

check('local DB store persists telemetry/actions/analyses, respects toggle, and buffers late SSE connects', function () {
  var os = require('os');
  var { createStore } = require('../db/store.js');
  var tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pumptwin-db-test-'));
  var dbStore = createStore({ dataDir: tmpDir, defaultEnabled: true });
  try {
    var st0 = dbStore.getStatus();
    assert.strictEqual(st0.recordingEnabled, true);
    var ins1 = dbStore.insertTelemetry('EXTERNAL SIMULATOR', {
      timestamp: '2026-12-23T08:00:00Z', asset_id: 'SIM-01', pump_type: 'centrifugal',
      flow_m3h: 48.2, suction_kpa: 150, discharge_kpa: 430, vibration_mms: 3.1, bearing_temp_c: 62.5,
      scenario_label: 'Normal BEP', event_tag: 'bearing_wear'
    });
    assert.strictEqual(ins1.stored, true);
    dbStore.insertAction({ actionType: 'starter_started', summary: 'Started motor', target: 'centrifugal' });
    dbStore.insertAnalysis({ mode: 'hybrid', source: 'remote-ai', assessment: 'Normal', summary: 'Looks healthy', latencyMs: 120 });

    // Toggle OFF stops storing telemetry & actions (except toggle audit)
    var tog = dbStore.setRecordingEnabled(false);
    assert.strictEqual(tog.recordingEnabled, false);
    var insOff = dbStore.insertTelemetry('EXTERNAL SIMULATOR', { timestamp: '2026-12-23T08:00:01Z', flow_m3h: 50 });
    assert.strictEqual(insOff.stored, false);
    var actOff = dbStore.insertAction({ actionType: 'reset', summary: 'Should not store' });
    assert.strictEqual(actOff.stored, false);

    // Toggle back ON & verify analytics + export + clear
    dbStore.setRecordingEnabled(true);
    var analytics = dbStore.getSummaryAnalytics();
    assert.strictEqual(analytics.telemetryCount, 1);
    assert.strictEqual(analytics.analysisCount, 1);
    assert.ok(analytics.actionCount >= 3, 'toggle events and starter_started logged');
    assert.strictEqual(analytics.metrics.avgVibrationMmS, 3.1);
    assert.strictEqual(analytics.events[0].tag, 'bearing_wear');

    var exp = dbStore.exportAll({ limit: 50 });
    assert.strictEqual(exp.telemetry.length, 1);
    assert.strictEqual(exp.analyses.length, 1);

    dbStore.clear('telemetry');
    assert.strictEqual(dbStore.getStatus().counts.telemetry, 0);
  } finally {
    dbStore.close();
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch (_) {}
  }

  var html = fs.readFileSync(path.join(rootDir, 'index.html'), 'utf8');
  ['id="chkDbStore"', 'id="dbPill"', 'id="dbDialog"', 'id="btnLoadDbReplay"', 'src="app/core/db-client.js"'].forEach(function (tok) {
    assert.ok(html.indexOf(tok) !== -1, 'index.html wires DB element: ' + tok);
  });
});

check('live PumpEngine push, Telegram alert service cooldown/security, and popup UI wiring', function () {
  var os = require('os');
  var { createStore } = require('../db/store.js');
  var { createTelegramService } = require('../alerts/telegram.js');
  var tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pumptwin-tg-test-'));
  var dbStore = createStore({ dataDir: tmpDir, defaultEnabled: true });
  var calls = [];
  var tg = createTelegramService({
    dbStore: dbStore,
    fetchFn: function (url, opts) {
      calls.push({ url: url, body: JSON.parse(opts.body) });
      return Promise.resolve({ ok: true, json: function () { return Promise.resolve({ ok: true, result: { message_id: 99 } }); } });
    }
  });
  try {
    tg.saveConfig({ enabled: true, botToken: 'SECRET_TOKEN_XYZ', chatId: '123456789', cooldownSec: 60 });
    var st = tg.getStatus();
    assert.strictEqual(st.ready, true);
    assert.strictEqual(st.hasToken, true);
    assert.strictEqual(JSON.stringify(st).indexOf('SECRET_TOKEN_XYZ'), -1, 'bot token is never leaked in status response');
    var evalAlert = tg.evaluateIngestPacket('EXTERNAL SIMULATOR', {
      asset_id: 'SIM-1', pump_type: 'centrifugal', event_tag: 'bearing_overheat',
      vibration_mms: 11.2, bearing_temp_c: 98.4, flow_m3h: 45
    });
    assert.ok(evalAlert && evalAlert.severity === 'FAULT');
    tg.notify(evalAlert).then(function () {
      assert.strictEqual(calls.length, 1);
      assert.ok(calls[0].body.text.indexOf('bearing overheat') !== -1);
      return tg.notify(evalAlert);
    }).then(function (second) {
      assert.strictEqual(second.skipped, true);
      assert.strictEqual(second.reason, 'cooldown');
    }).finally(function () {
      dbStore.close();
      try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch (_) {}
    });
  } catch (err) {
    dbStore.close();
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch (_) {}
    throw err;
  }

  var ids = ['twinNodes', 'twinChannels', 'twinDiag', 'twinTrend', 'twinResiduals', 'twinRul', 'twinWhatIf', 'twinPatterns', 'twinEventTimeline'];
  var els = {};
  ids.forEach(function (id) { els[id] = { innerHTML: '', textContent: '', className: '' }; });
  var appObj = { replayActive: false };
  var fakeWin = { PumpEngine: Engine, App: appObj, location: { search: '' } };
  var fakeDoc = { body: { classList: { contains: function () { return false; } } }, getElementById: function (id) { return els[id] || null; } };
  vm.runInNewContext(fs.readFileSync(path.join(rootDir, 'app/core/twin-ui.js'), 'utf8'), {
    window: fakeWin, document: fakeDoc, setInterval: function () { return 1; }, clearInterval: function () {}, parseInt: parseInt, isFinite: isFinite
  }, { filename: 'twin-ui-live-push.js' });
  var resLive = fakeWin.__twin.pushLiveRecord({
    timestamp: '2026-12-23T09:00:00Z', operating_mode: 'normal', flow_m3h: 50,
    suction_kpa: 155, discharge_kpa: 430, vibration_mms: 2.1, bearing_temp_c: 50,
    motor_temp_c: 65, motor_current_a: 60, speed_rpm: 2300, valve_pct: 80, ambient_temp_c: 22, voltage_v: 404
  });
  assert.ok(resLive && resLive.detection, 'pushLiveRecord runs PumpEngine live');
  assert.strictEqual(appObj.replayActive, false, 'live push keeps App.replayActive false');

  var html = fs.readFileSync(path.join(rootDir, 'index.html'), 'utf8');
  ['id="btnAnalysisView"', 'id="btnAlerts"', 'id="alertToasts"', 'id="alertsDialog"',
    'id="liveInsightBox"', 'id="dLiveAnomalyLabel"', 'id="dLiveRul"', 'id="dLiveSuggestion"', 'src="app/core/alerts-ui.js"'].forEach(function (tok) {
    assert.ok(html.indexOf(tok) !== -1, 'index.html wires live alert/analysis element: ' + tok);
  });
});

console.log('\n' + passed + ' integration checks passed.');
