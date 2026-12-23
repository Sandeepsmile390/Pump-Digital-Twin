/* Scene bootstrap, pump lifecycle, WebGL context-loss recovery, and shared state. */
(function () {
  'use strict';

  var $ = function (id) { return document.getElementById(id); };

  window.__fail = function (where, err) {
    var box = $('fatal');
    if (!box) {
      console.error(where, err);
      return;
    }
    box.className = 'fatal show';
    var detail = err && err.stack ? err.stack : String(err || 'Unknown error');
    box.textContent = '⚠ ' + where + '\n\n' + detail;
    if (window.location && window.location.protocol === 'file:') {
      box.textContent += '\n\nThis page is opened as a local file, so the browser may hide script errors. ' +
        'Start the server inside pump-simulation:\n  npm start\nThen open: http://127.0.0.1:4173';
    }
    var boot = $('boot');
    if (boot) boot.className = 'boot done';
    console.error(where, err);
  };

  window.addEventListener('error', function (e) {
    if (window.location && window.location.protocol === 'file:' &&
        !e.error && !e.filename && e.message === 'Script error.') {
      console.warn('Ignored opaque cross-origin Script error on file:// page.');
      return;
    }
    var detail = e.error || e.message || 'Unknown script error';
    if (e.filename) detail += '\n at ' + e.filename + (e.lineno ? ':' + e.lineno : '') + (e.colno ? ':' + e.colno : '');
    window.__fail('Runtime error', detail);
  });
  window.addEventListener('unhandledrejection', function (e) {
    window.__fail('Unhandled async error', e.reason && e.reason.stack ? e.reason.stack : e.reason);
  });

  if (!window.THREE || !THREE.WebGLRenderer) {
    return window.__fail('Three.js not loaded', new Error('vendor/three.min.js is missing or failed to parse'));
  }

  var canvas = $('stage');
  var renderer;
  try {
    renderer = new THREE.WebGLRenderer({ canvas: canvas, antialias: true, alpha: false });
  } catch (e) { return window.__fail('WebGL unavailable', e); }

  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setSize(window.innerWidth, window.innerHeight, false);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.outputEncoding = THREE.sRGBEncoding;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.08;

  var scene = new THREE.Scene();
  scene.background = new THREE.Color(0x0b0d10);
  scene.fog = new THREE.Fog(0x0b0d10, 12, 28);

  var camera = new THREE.PerspectiveCamera(40, window.innerWidth / window.innerHeight, 0.1, 200);
  camera.position.set(6.2, 4.1, 8.4);

  var controls = new THREE.OrbitControls(camera, renderer.domElement);
  controls.target.set(0.25, 2.05, 0);
  controls.enableDamping = true;
  controls.dampingFactor = 0.07;
  controls.minDistance = 2.6;
  controls.maxDistance = 22;
  controls.maxPolarAngle = Math.PI * 0.495;
  controls.autoRotateSpeed = 0.7;

  /* ---- lighting: warm key, cool rim, soft fill ---- */
  scene.add(new THREE.HemisphereLight(0x8fa0b0, 0x0d1013, 0.48));

  var key = new THREE.DirectionalLight(0xfff0dc, 1.55);
  key.position.set(7, 11, 6);
  key.castShadow = true;
  key.shadow.mapSize.set(1024, 1024);
  key.shadow.camera.near = 1;
  key.shadow.camera.far = 34;
  key.shadow.camera.left = -8; key.shadow.camera.right = 8;
  key.shadow.camera.top = 8; key.shadow.camera.bottom = -8;
  key.shadow.bias = -0.0011;
  key.shadow.radius = 4;
  scene.add(key);

  var rim = new THREE.DirectionalLight(0x6ea8ff, 1.15);
  rim.position.set(-8, 5, -7);
  scene.add(rim);

  var fill = new THREE.PointLight(0xff6b35, 0.48, 16);
  fill.position.set(2.5, 0.8, 4.5);
  scene.add(fill);

  /* ---- ground: dark floor with a subtle grid ---- */
  var ground = new THREE.Mesh(
    new THREE.CircleGeometry(30, 64),
    new THREE.MeshStandardMaterial({ color: 0x07090b, roughness: 1.0, metalness: 0.0 })
  );
  ground.rotation.x = -Math.PI / 2;
  ground.position.y = -0.02;
  ground.receiveShadow = true;
  scene.add(ground);

  var grid = new THREE.GridHelper(30, 60, 0x1a2026, 0x101419);
  grid.position.y = 0.002;
  grid.material.transparent = true;
  grid.material.opacity = 0.45;
  scene.add(grid);

  var pool = new THREE.PointLight(0x8fb4d8, 0.85, 12);
  pool.position.set(0.4, 0.35, 1.6);
  scene.add(pool);

  /* ---- shared application state ---- */
  var App = window.App = {
    THREE: THREE,
    scene: scene,
    camera: camera,
    renderer: renderer,
    controls: controls,
    fills: fill,
    pump: null,
    visuals: null,
    pumpType: 'centrifugal',
    particles: null,

    // Virtual / inspection parameters (never imply hardware actuation)
    speed: 0.60,
    restriction: 0.0,
    motorRunning: false,

    // Live derived readouts (null until data source or virtual preview is active)
    out: { flow: null, pressure: null, eff: null, rpm: 0, temp: null, health: null, power: null, anomaly: null },

    // Runtime clocks
    t: 0,
    simHours: 0,
    wear: 0,
    lastLog: 0,
    log: [],

    // Feature toggles
    xray: false,
    cutawayPct: 0,
    sound: false,
    autoOrbit: false,
    flowVisible: true,
    heatEnabled: true,
    annotationsEnabled: false,
    contextLost: false,
    rafId: null
  };

  App.resize = function () {
    var w = Math.max(1, window.innerWidth);
    var h = Math.max(1, window.innerHeight);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    renderer.setSize(w, h, false);
  };

  App.mount = function (type) {
    if (App.visuals) { App.visuals.dispose(); App.visuals = null; }
    if (App.pump) {
      scene.remove(App.pump.group);
      App.pump.group.traverse(function (o) {
        if (o.geometry) o.geometry.dispose();
      });
    }
    var builder = window.PM && window.PM.build && window.PM.build[type];
    if (!builder) return window.__fail('Unknown pump type', new Error(String(type)));
    if (window.PM && window.PM.setCutaway) window.PM.setCutaway(0);
    App.pumpType = type;
    App.pump = builder();
    App.pump.group.position.x = -0.3;
    scene.add(App.pump.group);
    if (window.SimulationVisuals) App.visuals = window.SimulationVisuals.attach(App);
    if (App.visuals && App.visuals.setMotorRunning) App.visuals.setMotorRunning(App.motorRunning);
    if (window.PM && window.PM.setCutaway) window.PM.setCutaway(App.cutawayPct);
    if (App.visuals && App.visuals.setCutaway) App.visuals.setCutaway(App.cutawayPct);
    if (App.visuals && App.visuals.setHeatEnabled) App.visuals.setHeatEnabled(App.heatEnabled);
    if (App.stream && App.stream.setType) App.stream.setType(type);
    if (App.onPumpMounted) App.onPumpMounted(type);
    App.resetLog('Mounted ' + type + ' pump');
  };

  App.resetLog = function (msg) {
    App.log.length = 0;
    App.lastLog = 0;
    if (msg) App.pushLog(msg, 'ok');
    if (App.renderLog) App.renderLog();
  };

  App.pushLog = function (text, level) {
    App.log.unshift({ t: App.simHours, text: text, level: level || '' });
    if (App.log.length > 40) App.log.pop();
    if (App.renderLog) App.renderLog();
  };

  // WebGL context-loss recovery overlay (avoids duplicate loops and leaked listeners)
  function ensureContextOverlay() {
    var ov = $('webglLostOverlay');
    if (ov) return ov;
    ov = document.createElement('button');
    ov.id = 'webglLostOverlay';
    ov.type = 'button';
    ov.className = 'webgl-lost-overlay';
    ov.textContent = 'Graphics context lost — Click to reload 3D scene';
    ov.addEventListener('click', function () {
      window.location.reload();
    });
    document.body.appendChild(ov);
    return ov;
  }

  canvas.addEventListener('webglcontextlost', function (e) {
    e.preventDefault();
    App.contextLost = true;
    if (App.rafId !== null) {
      cancelAnimationFrame(App.rafId);
      App.rafId = null;
    }
    var ov = ensureContextOverlay();
    ov.classList.add('show');
    ov.focus();
  }, false);

  canvas.addEventListener('webglcontextrestored', function () {
    App.contextLost = false;
    var ov = $('webglLostOverlay');
    if (ov) ov.classList.remove('show');
    if (App.rafId === null && typeof App.startLoop === 'function') {
      App.startLoop();
    }
  }, false);

  window.addEventListener('resize', App.resize);
  App.ready = true;
})();
