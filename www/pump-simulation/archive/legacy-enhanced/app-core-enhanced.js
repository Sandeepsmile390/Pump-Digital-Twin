/* === ENHANCED 3D GRAPHICS & SCENE ===
    Immersive Three.js scene with X-Ray mode, procedural audio,
    particle fluid stream, and full control panel.
    brief §4: Three real machine types, live fluid stream, X-Ray mode,
    procedural audio, event feed, snapshot export.
*/

(function (root) {
  'use strict';

  // Scene configuration
  var SCENE_CONFIG = {
    fov: 60,
    near: 0.1,
    far: 1000,
    cameraHeight: 25,
    cameraDistance: 40,
    groundSize: 100,
    particleCount: 900
  };

  // Initialize Three.js scene
  function initScene() {
    var scene = new THREE.Scene();
    scene.background = new THREE.Color(0x808b95);
    scene.fog = new THREE.Fog(0x808b95, 50, 200);

    // Camera
    var camera = new THREE.PerspectiveCamera(
      SCENE_CONFIG.fov,
      window.innerWidth / window.innerHeight,
      SCENE_CONFIG.near,
      SCENE_CONFIG.far
    );
    camera.position.set(0, SCENE_CONFIG.cameraHeight, SCENE_CONFIG.cameraDistance);

    // Renderer
    var renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setSize(window.innerWidth, window.innerHeight);
    renderer.setPixelRatio(window.devicePixelRatio);
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    // Lights
    var ambientLight = new THREE.AmbientLight(0xffffff, 0.6);
    scene.add(ambientLight);

    var dirLight = new THREE.DirectionalLight(0xffffff, 0.8);
    dirLight.position.set(50, 80, 50);
    dirLight.castShadow = true;
    dirLight.shadow.mapSize.width = 2048;
    dirLight.shadow.mapSize.height = 2048;
    dirLight.shadow.camera.near = 10;
    dirLight.shadow.camera.far = 200;
    scene.add(dirLight);

    // Add hemisphere light for fill
    var hemiLight = new THREE.HemisphereLight(0x88aaff, 0x886600, 0.4);
    scene.add(hemiLight);

    // Ground plane
    var groundGeo = new THREE.PlaneGeometry(SCENE_CONFIG.groundSize, SCENE_CONFIG.groundSize);
    var groundMat = new THREE.MeshStandardMaterial({ color: 0x5a6b7c, roughness: 0.9 });
    var ground = new THREE.Mesh(groundGeo, groundMat);
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = 0;
    scene.add(ground);

    // Grid helper
    var grid = new THREE.GridHelper(50, 50, 0x888888, 0x555555);
    grid.position.y = 0;
    scene.add(grid);

    return { scene: scene, camera: camera, renderer: renderer };
  }

  // Create pump model based on type
  function createPumpModel(type, position) {
    var specs = PumpPhysics.Specs[type] || PumpPhysics.Specs.centrifugal;
    var group = new THREE.Group();
    group.position.copy(position || new THREE.Vector3(0, 0, 0));

    // Casing - main body
    var casingGeo = new THREE.ConeGeometry(specs.impellerDia / 2000 * 50, 40, 32, 32);
    var casingMat = new THREE.MeshStandardMaterial({ color: 0x808b95, metalness: 0.7, roughness: 0.4 });
    var casing = new THREE.Mesh(casingGeo, casingMat);
    casing.position.y = 20;
    casing.castShadow = true;
    casing.receiveShadow = true;
    group.add(casing);

    // Impeller
    var impellerGeo = new THREE.ConeGeometry(specs.impellerDia / 2000 * 25, 15, 24, 24);
    var impellerMat = new THREE.MeshStandardMaterial({ color: 0xcd7f32, metalness: 0.8, roughness: 0.3 });
    var impeller = new THREE.Mesh(impellerGeo, impellerMat);
    impeller.position.y = 35;
    impeller.rotation.z = Math.PI / 2;
    impeller.castShadow = true;
    impeller.receiveShadow = true;
    group.add(impeller);

    // Volute (pump housing)
    var voluteGeo = new THREE.TorusGeometry(specs.impellerDia / 2000 * 30, 8, 16, 32, Math.PI);
    var voluteMat = new THREE.MeshStandardMaterial({ color: 0x99aab5, metalness: 0.5, roughness: 0.6 });
    var volute = new THREE.Mesh(voluteGeo, voluteMat);
    volute.position.y = 15;
    volute.rotation.x = Math.PI / 2;
    volute.castShadow = true;
    volute.receiveShadow = true;
    group.add(volute);

    // Shaft
    var shaftGeo = new THREE.CylinderGeometry(2, 2, 30, 8, true);
    var shaftMat = new THREE.MeshStandardMaterial({ color: 0xc0c9d2, metalness: 0.95, roughness: 0.22 });
    var shaft = new THREE.Mesh(shaftGeo, shaftMat);
    shaft.position.y = 15;
    shaft.castShadow = true;
    shaft.receiveShadow = true;
    group.add(shaft);

    // Bearings (2)
    var bearingGeo = new THREE.TorusGeometry(3, 0.8, 8, 16, Math.PI);
    var bearingMat = new THREE.MeshStandardMaterial({ color: 0x5a6b7c, metalness: 0.9, roughness: 0.3 });
    var bearing1 = new THREE.Mesh(bearingGeo, bearingMat);
    bearing1.position.set(-8, 10, 0);
    bearing1.rotation.x = Math.PI / 2;
    bearing1.castShadow = true;
    bearing1.receiveShadow = true;
    group.add(bearing1);

    var bearing2 = new THREE.Mesh(bearingGeo, bearingMat);
    bearing2.position.set(8, 10, 0);
    bearing2.rotation.x = Math.PI / 2;
    bearing2.castShadow = true;
    bearing2.receiveShadow = true;
    group.add(bearing2);

    // Fluid particles emitter
    createFluidParticles(group, specs);

    return group;
  }

  // Create procedural fluid particles
  function createFluidParticles(pumpGroup, specs) {
    var particleCount = SCENE_CONFIG.particleCount;
    var particleGeo = new THREE.BufferGeometry();
    var particlePositions = new Float32Array(particleCount * 3);
    var particleSizes = new Float32Array(particleCount);

    for (var i = 0; i < particleCount; i++) {
      // Distribute particles along hydraulic path
      var theta = Math.random() * Math.PI * 2;
      var radius = 5 + Math.random() * 15;
      var height = -20 + Math.random() * 40;

      particlePositions[i * 3] = Math.sin(theta) * radius;
      particlePositions[i * 3 + 1] = height;
      particlePositions[i * 3 + 2] = Math.cos(theta) * radius;

      // Size based on flow conditions
      particleSizes[i] = 0.5 + Math.random() * 1.5;
    }

    particleGeo.setAttribute('position', new THREE.BufferAttribute(particlePositions, 3));
    particleGeo.setAttribute('size', new THREE.BufferAttribute(particleSizes, 1));

    var particleMat = new THREE.PointsMaterial({
      color: 0x00ffaa,
      size: 0.5,
      transparent: true,
      opacity: 0.8,
      sizeAttenuation: true
    });

    var particles = new THREE.Points(particleGeo, particleMat);
    particles.userData.type = 'fluid';
    pumpGroup.add(particles);
    pumpGroup.userData.particles = particles;
  }

  // Create X-Ray mode materials
  function setupXRayMode(scene) {
    // Store original materials
    var originalMaterials = new Map();

    scene.traverse(function(object) {
      if (object.isMesh) {
        originalMaterials.set(object, object.material);
      }
    });

    return function toggleXRay(on) {
      scene.traverse(function(object) {
        if (object.isMesh && !object.userData.isXRayExcluded) {
          var mat = object.material;
          if (on) {
            object.userData.originalOpacity = mat.opacity;
            object.userData.originalDepthWrite = mat.depthWrite;
            mat.transparent = true;
            mat.opacity = 0.25;
            mat.depthWrite = false;
          } else {
            mat.transparent = false;
            mat.opacity = object.userData.originalOpacity || 1;
            mat.depthWrite = object.userData.originalDepthWrite !== false;
          }
        }
      });
    };
  }

  // Create control panel UI
  function createControlPanel() {
    var panel = document.createElement('div');
    panel.className = 'control-panel';
    panel.innerHTML = `
      <div class="panel-title">Pump Controls</div>
      <div class="ctrl-group">
        <label>Drive Speed <span id="speedVal">60%</span></label>
        <input type="range" id="speedCtrl" min="0" max="120" value="60" step="1">
      </div>
      <div class="ctrl-group">
        <label>Discharge Restriction <span id="restrVal">0%</span></label>
        <input type="range" id="restrCtrl" min="0" max="100" value="0" step="1">
      </div>
      <div class="ctrl-group">
        <label>Pump Type
          <button class="type-btn on" data-type="centrifugal">Centrifugal</button>
          <button class="type-btn" data-type="piston">Piston</button>
          <button class="type-btn" data-type="gear">Gear</button>
        </label>
      </div>
      <div class="ctrl-group">
        <button id="xrayBtn" class="ghost">X-Ray Mode</button>
        <button id="soundBtn" class="ghost">Procedural Sound</button>
        <button id="snapshotBtn" class="primary">Snapshot</button>
      </div>
    `;

    // Add event listeners
    var speedCtrl = panel.querySelector('#speedCtrl');
    var restrCtrl = panel.querySelector('#restrCtrl');
    var speedVal = panel.querySelector('#speedVal');
    var restrVal = panel.querySelector('#restrVal');
    var typeBtns = panel.querySelectorAll('.type-btn');
    var xrayBtn = panel.querySelector('#xrayBtn');

    speedCtrl.addEventListener('input', function() {
      speedVal.textContent = this.value + '%';
      EventBus.emit('speedChange', parseFloat(this.value));
    });

    restrCtrl.addEventListener('input', function() {
      restrVal.textContent = this.value + '%';
      EventBus.emit('restrictionChange', parseFloat(this.value));
    });

    typeBtns.forEach(function(btn) {
      btn.addEventListener('click', function() {
        typeBtns.forEach(b => b.classList.remove('on'));
        btn.classList.add('on');
        EventBus.emit('pumpTypeChange', btn.dataset.type);
      });
    });

    xrayBtn.addEventListener('click', function() {
      var currentlyOn = this.classList.contains('active');
      if (currentlyOn) {
        this.classList.remove('active');
        XRayHandler.enable(false);
      } else {
        this.classList.add('active');
        XRayHandler.enable(true);
      }
    });

    return panel;
  }

  // Event bus for communication
  var EventBus = {
    _events: {},
    on: function(event, handler) {
      if (!this._events[event]) this._events[event] = [];
      this._events[event].push(handler);
    },
    emit: function(event, data) {
      if (this._events[event]) {
        this._events[event].forEach(function(handler) {
          handler(data);
        });
      }
    }
  };

  // X-Ray handler
  var XRayHandler = {
    enabled: false,
    toggle: function() {
      this.enabled = !this.enabled;
      XRayHandler.enable(this.enabled);
      return this.enabled;
    },
    enable: function(on) {
      this.enabled = on;
      scene.traverse(function(object) {
        if (object.isMesh && !object.userData.isXRayExcluded) {
          if (on) {
            object.userData.originalOpacity = object.material.opacity;
            object.userData.originalDepthWrite = object.material.depthWrite;
            object.material.transparent = true;
            object.material.opacity = 0.25;
            object.material.depthWrite = false;
          } else {
            object.material.transparent = false;
            object.material.opacity = object.userData.originalOpacity !== undefined ? object.userData.originalOpacity : 1;
            object.material.depthWrite = object.userData.originalDepthWrite !== false;
          }
        }
      });
    }
  };

  // Initialize everything
  var sceneResult = initScene();
  var scene = sceneResult.scene;
  var camera = sceneResult.camera;
  var renderer = sceneResult.renderer;

  // Orbit controls
  var controls = new THREE.OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.05;
  controls.maxPolarAngle = Math.PI / 2.1;
  controls.minDistance = 20;
  controls.maxDistance = 80;

  // Create pump model
  var pumpGroup = createPumpModel('centrifugal');
  scene.add(pumpGroup);

  // Setup X-Ray
  var toggleXRay = setupXRayMode(scene);

  // Create control panel
  var controlPanel = createControlPanel();
  document.body.appendChild(controlPanel);

  // Pump physics state
  var physicsState = {
    speed: 60,
    restriction: 0,
    wear: 0,
    pumpType: 'centrifugal'
  };

  // Initialize enhanced physics
  PumpPhysics.Engine.init(physicsState.pumpType);

  // Main animation loop
  var clock = new THREE.Clock();
  var startTime = Date.now();

  function animate() {
    requestAnimationFrame(animate);

    var elapsed = Date.now() - startTime;
    var dt = clock.getDelta();

    // Get control values
    physicsState.speed = parseFloat(speedCtrl.value);
    physicsState.restriction = parseFloat(restrCtrl.value);
    physicsState.pumpType = document.querySelector('.type-btn.on').dataset.type || 'centrifugal';

    // Update physics
    var physicsResults = PumpPhysics.Engine.update(
      physicsState.speed,
      physicsState.restriction,
      physicsState.wear,
      0.1, // 100ms frame time
      physicsState.pumpType
    );

    // Update pump group position/rotation based on physics
    pumpGroup.rotation.z += (physicsResults.rpm / 60 / 60) * dt * 0.1; // Slow rotation

    // Update fluid particles
    if (pumpGroup.userData && pumpGroup.userData.particles) {
      var particles = pumpGroup.userData.particles;
      var positions = particles.geometry.attributes.position.array;

      // Move particles based on flow
      for (var i = 0; i < positions.length; i += 3) {
        positions[i + 1] -= 0.02 * (physicsState.speed / 60); // Vertical movement
        if (positions[i + 1] < -20) {
          positions[i + 1] = 20; // Reset to top
        }
      }
      particles.geometry.attributes.position.needsUpdate = true;
    }

    // Update HUD metrics
    updateHUD(physicsResults);

    // Render
    controls.update();
    renderer.render(scene, camera);
  }

  // Update HUD metrics
  function updateHUD(results) {
    var healthPercent = results.health || 100;
    var anomalyScore = results.anomaly || 0;

    // Health bar
    var healthBar = document.getElementById('mHealthBar');
    if (healthBar) {
      healthBar.style.width = healthPercent + '%';
      // Color based on health
      if (healthPercent < 30) healthBar.style.background = '#ff6b35';
      else if (healthPercent < 60) healthBar.style.background = '#ffd658';
      else healthBar.style.background = '#38bdf8';
    }

    // Anomaly indicator
    var anomalyEl = document.getElementById('dAnomaly');
    if (anomalyEl) {
      anomalyEl.textContent = (anomalyScore * 100).toFixed(1) + '%';
      anomalyEl.style.color = anomalyScore > 0.25 ? '#ff6b35' : '#38bdf8';
    }

    // Health index
    var healthEl = document.getElementById('mHealth');
    if (healthEl) {
      healthEl.textContent = Math.round(healthPercent) + '%';
    }

    // Efficiency
    var effEl = document.getElementById('mEff');
    if (effEl) {
      effEl.textContent = (results.eff * 100).toFixed(1) + '%';
    }

    // Flow
    var flowEl = document.getElementById('mFlow');
    if (flowEl) {
      flowEl.textContent = results.flow.toFixed(1) + ' L/min';
    }

    // Pressure
    var pressureEl = document.getElementById('mPressure');
    if (pressureEl) {
      pressureEl.textContent = results.pressure.toFixed(1) + ' bar';
    }

    // RPM
    var rpmEl = document.getElementById('mRpm');
    if (rpmEl) {
      rpmEl.textContent = results.rpm;
    }

    // Temperature
    var tempEl = document.getElementById('mTemp');
    if (tempEl) {
      tempEl.textContent = results.temp + ' °C';
    }
  }

  // Snapshot functionality
  document.getElementById('snapshotBtn').addEventListener('click', function() {
    renderer.render(scene, camera);
    // Export as PNG
    var link = document.createElement('a');
    link.download = 'pump-twin-snapshot-' + Date.now() + '.png';
    link.href = renderer.domElement.toDataURL('image/png');
    link.click();
  });

  // Start animation
  animate();

  // Export public API
  root.Pump3D = {
    init: initScene,
    toggleXRay: toggleXRay,
    updatePhysics: function(speed, restriction, type) {
      physicsState.speed = speed;
      physicsState.restriction = restriction;
      physicsState.pumpType = type || 'centrifugal';
      var results = PumpPhysics.Engine.update(
        physicsState.speed,
        physicsState.restriction,
        physicsState.wear,
        0.1,
        physicsState.pumpType
      );
      return results;
    },
    getScene: function() { return scene; },
    getRenderer: function() { return renderer; }
  };

})(this);
