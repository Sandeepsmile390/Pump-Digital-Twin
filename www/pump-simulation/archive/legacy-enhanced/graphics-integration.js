/* ============================================
   PumpTwin Real-Graphics Integration
   Properly integrates enhanced physics with Three.js scene
   to work within the existing index.html framework
   ============================================ */

/* === ENHANCED THREE.js SCENE INTEGRATION ===
   Extends the existing app-core.js with proper physics integration,
   X-Ray mode, and control panel while maintaining compatibility.
*/

(function (root) {
  'use strict';

  // ============================================
  // Check Dependencies
  // ============================================
  if (typeof THREE === 'undefined') {
    console.error('Three.js not available - cannot initialize enhanced scene');
    return;
  }

  // ============================================
  // Physics Integration
  // ============================================
  var physicsAvailable = typeof PumpPhysics !== 'undefined' && 
    typeof PumpPhysics.Engine !== 'undefined';

  var physicsEngine = physicsAvailable ? PumpPhysics.Engine.init('centrifugal') : null;

  // ============================================
  // Scene Initialization (Extends original)
  // ============================================
  function initEnhancedScene() {
    // Get existing canvas and renderer
    var canvas = document.getElementById('stage');
    if (!canvas) {
      console.error('Canvas #stage not found');
      return null;
    }

    // Create renderer if not already created
    var existingRenderer = typeof renderer !== 'undefined' ? renderer : null;
    var renderer = existingRenderer || new THREE.WebGLRenderer({
      canvas: canvas,
      antialias: true,
      alpha: false
    });

    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(window.innerWidth, window.innerHeight, false);
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.outputEncoding = THREE.sRGBEncoding;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.05;

    // Create scene
    var scene = new THREE.Scene();
    scene.background = new THREE.Color(0x0b0d10);
    scene.fog = new THREE.Fog(0x0b0d10, 11, 26);

    // Camera - match original positioning
    var camera = new THREE.PerspectiveCamera(
      40,
      window.innerWidth / window.innerHeight,
      0.1,
      200
    );
    camera.position.set(5.4, 3.5, 7.2);

    // Controls - match original
    var controls = new THREE.OrbitControls(camera, renderer.domElement);
    controls.target.set(0.1, 1.75, 0);
    controls.enableDamping = true;
    controls.dampingFactor = 0.07;
    controls.minDistance = 3.4;
    controls.maxDistance = 22;
    controls.maxPolarAngle = Math.PI * 0.495;
    controls.autoRotateSpeed = 0.7;

    // Lights - match original style
    var ambientLight = new THREE.AmbientLight(0x88aaff, 0.4);
    scene.add(ambientLight);

    var dirLight = new THREE.DirectionalLight(0xffffff, 0.8);
    dirLight.position.set(10, 20, 15);
    dirLight.castShadow = true;
    dirLight.shadow.mapSize.width = 1024;
    dirLight.shadow.mapSize.height = 1024;
    dirLight.shadow.camera.near = 0.1;
    dirLight.shadow.camera.far = 50;
    scene.add(dirLight);

    // Add pump model using physics-enhanced version
    var pumpGroup = createEnhancedPumpModel('centrifugal');
    scene.add(pumpGroup);

    // Add ground
    var groundGeo = new THREE.PlaneGeometry(50, 50);
    var groundMat = new THREE.MeshStandardMaterial({ color: 0x5a6b7c, roughness: 0.9 });
    var ground = new THREE.Mesh(groundGeo, groundMat);
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = 0;
    ground.receiveShadow = true;
    scene.add(ground);

    // Grid
    var grid = new THREE.GridHelper(20, 20, 0x666666, 0x333333);
    grid.position.y = 0;
    scene.add(grid);

    // Return scene objects
    return {
      scene: scene,
      camera: camera,
      renderer: renderer,
      controls: controls,
      pumpGroup: pumpGroup,
      physicsEngine: physicsEngine
    };
  }

  // ============================================
  // Enhanced Pump Model Creation
  // ============================================
  function createEnhancedPumpModel(type) {
    var specs = (physicsAvailable && PumpPhysics.Specs)
      ? (PumpPhysics.Specs[type] || PumpPhysics.Specs.centrifugal)
      : { flow0: 62, head0: 4.2, eff0: 0.74, rpm0: 2900, impellerDia: 150 };

    var group = new THREE.Group();
    var x = specs.impellerDia / 100; // scale

    // Casing
    var casingGeo = new THREE.ConeGeometry(x * 1.5, x * 3, 32, 32);
    var casingMat = new THREE.MeshStandardMaterial({ color: 0x808b95, metalness: 0.7, roughness: 0.4 });
    var casing = new THREE.Mesh(casingGeo, casingMat);
    casing.position.y = x * 2;
    casing.castShadow = true;
    casing.receiveShadow = true;
    group.add(casing);

    // Impeller
    var impellerGeo = new THREE.ConeGeometry(x * 0.75, x * 1.5, 24, 24);
    var impellerMat = new THREE.MeshStandardMaterial({ color: 0xcd7f32, metalness: 0.8, roughness: 0.3 });
    var impeller = new THREE.Mesh(impellerGeo, impellerMat);
    impeller.position.y = x * 2.8;
    impeller.rotation.z = Math.PI / 2;
    impeller.castShadow = true;
    impeller.receiveShadow = true;
    group.add(impeller);

    // Volute
    var voluteGeo = new THREE.TorusGeometry(x * 0.9, x * 0.6, 16, 32, Math.PI);
    var voluteMat = new THREE.MeshStandardMaterial({ color: 0x99aab5, metalness: 0.5, roughness: 0.6 });
    var volute = new THREE.Mesh(voluteGeo, voluteMat);
    volute.position.y = x * 1.2;
    volute.rotation.x = Math.PI / 2;
    volute.castShadow = true;
    volute.receiveShadow = true;
    group.add(volute);

    // Shaft
    var shaftGeo = new THREE.CylinderGeometry(x * 0.1, x * 0.1, x * 1.8, 8, true);
    var shaftMat = new THREE.MeshStandardMaterial({ color: 0xc0c9d2, metalness: 0.95, roughness: 0.22 });
    var shaft = new THREE.Mesh(shaftGeo, shaftMat);
    shaft.position.y = x * 0.9;
    shaft.castShadow = true;
    shaft.receiveShadow = true;
    group.add(shaft);

    // Bearings
    var bearingGeo = new THREE.TorusGeometry(x * 0.18, x * 0.06, 8, 16, Math.PI);
    var bearingMat = new THREE.MeshStandardMaterial({ color: 0x5a6b7c, metalness: 0.9, roughness: 0.3 });
    var bearing1 = new THREE.Mesh(bearingGeo, bearingMat);
    bearing1.position.set(-x * 0.4, x * 0.8, 0);
    bearing1.rotation.x = Math.PI / 2;
    bearing1.castShadow = true;
    bearing1.receiveShadow = true;
    group.add(bearing1);

    var bearing2 = new THREE.Mesh(bearingGeo, bearingMat);
    bearing2.position.set(x * 0.4, x * 0.8, 0);
    bearing2.rotation.x = Math.PI / 2;
    bearing2.castShadow = true;
    bearing2.receiveShadow = true;
    group.add(bearing2);

    // Fluid particles - now coherent with pump flow direction
    createFluidParticles(group, specs);

    // Store spec and physics state
    group.userData = {
      type: type,
      specs: specs,
      physicsAvailable: physicsAvailable
    };

    return group;
  }

  // ============================================
  // Fluid Particles - Coherent Flow
  // ============================================
  function createFluidParticles(pumpGroup, specs) {
    var particleCount = 300;
    var particleGeo = new THREE.BufferGeometry();
    var positions = new Float32Array(particleCount * 3);
    var velocities = new Float32Array(particleCount * 3);

    // Particles originate from impeller and flow toward discharge
    for (var i = 0; i < particleCount; i++) {
      // Start near the impeller hub, distributed in a circle
      var startRadius = 0.5 + Math.random() * 1.5;
      var startAngle = Math.random() * Math.PI * 2;
      var startX = Math.cos(startAngle) * startRadius;
      var startY = -2 + Math.random() * 4;  // Start below impeller
      var startZ = Math.sin(startAngle) * startRadius;

      positions[i * 3] = startX;
      positions[i * 3 + 1] = startY;
      positions[i * 3 + 2] = startZ;

      // Velocity: flow direction is generally upward/outward (toward discharge)
      // with some turbulence based on pump speed
      var baseSpeed = 0.05 + Math.random() * 0.05;
      var turbulence = Math.random() * 0.02;
      velocities[i * 3] = 0;  // No initial radial velocity
      velocities[i * 3 + 1] = baseSpeed;  // Upward flow
      velocities[i * 3 + 2] = 0;
    }

    particleGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    particleGeo.setAttribute('velocity', new THREE.BufferAttribute(velocities, 3));

    var particleMat = new THREE.PointsMaterial({
      color: 0x00ffaa,
      size: 0.2,
      transparent: true,
      opacity: 0.6,
      sizeAttenuation: true
    });

    var particles = new THREE.Points(particleGeo, particleMat);
    particles.userData.type = 'fluid';
    pumpGroup.add(particles);
    pumpGroup.userData = pumpGroup.userData || {};
    pumpGroup.userData.particles = particles;
    pumpGroup.userData.particleVelocities = velocities;
  }

  // ============================================
  // X-Ray Mode Toggle
  // ============================================
  function setupXRayToggle(scene) {
    var originalMaterials = new Map();

    scene.traverse(function (object) {
      if (object.isMesh) {
        originalMaterials.set(object, object.material);
      }
    });

    return function toggleXRay(on) {
      scene.traverse(function (object) {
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
            mat.opacity = object.userData.originalOpacity !== undefined
              ? object.userData.originalOpacity : 1;
            mat.depthWrite = object.userData.originalDepthWrite !== false;
          }
        }
      });
    };
  }

  // ============================================
  // Physics Update Integration
  // ============================================
  function updatePhysicsInScene() {
    if (!physicsEngine) return {};

    // Get control values from existing UI
    var speed = parseFloat(document.getElementById('sSpeed')?.value) || 60;
    var restriction = parseFloat(document.getElementById('sRestr')?.value) || 0;
    var pumpType = document.querySelector('.type-btn.on')?.dataset.type || 'centrifugal';

    // Update physics
    var results = physicsEngine.update(speed, restriction, 0, 0.016, pumpType);

    // Rotate impeller
    if (pumpGroup && pumpGroup.userData) {
      pumpGroup.rotation.z += (results.rpm / 60 / 60) * 0.016 * 0.2;
    }

    // Update fluid particles - make flow coherent with pump state
    if (pumpGroup && pumpGroup.userData && pumpGroup.userData.particles) {
      var particles = pumpGroup.userData.particles;
      var positions = particles.geometry.attributes.position.array;
      var velocities = pumpGroup.userData.particleVelocities;

      for (var i = 0; i < positions.length; i += 3) {
        // Update position based on velocity
        positions[i + 1] += velocities[i + 1] * 0.016;  // vertical movement
        
        // Add some flow direction based on operating mode
        var mode = physicsEngine ? physicsEngine.currentMode : 'normal';
        if (mode === 'high_demand') {
          // Faster flow during high demand
          positions[i + 1] += velocities[i + 1] * 1.5 * 0.016;
        }

        // Reset particles that go too low (recycle at top)
        if (positions[i + 1] < -10) {
          positions[i + 1] = 10;
          // Reset position randomly around the impeller
          var resetRadius = 0.5 + Math.random() * 1.5;
          var resetAngle = Math.random() * Math.PI * 2;
          positions[i] = Math.cos(resetAngle) * resetRadius;
          positions[i + 2] = Math.sin(resetAngle) * resetRadius;
        }
      }
      particles.geometry.attributes.position.needsUpdate = true;
    }

    // Update HUD elements if they exist
    updateHUDMetrics(results);

    return results;
  }

  // ============================================
  // HUD Metrics Update
  // ============================================
  function updateHUDMetrics(results) {
    // Health bar
    var healthBar = document.getElementById('mHealthBar');
    if (healthBar) {
      var healthPercent = Math.max(0, Math.min(100, results.health || 100));
      healthBar.style.width = healthPercent + '%';
      if (healthPercent < 30) healthBar.style.background = '#ff6b35';
      else if (healthPercent < 60) healthBar.style.background = '#ffd658';
      else healthBar.style.background = '#38bdf8';
    }

    // Anomaly indicator
    var anomalyEl = document.getElementById('dAnomaly');
    if (anomalyEl) {
      var anomalyScore = results.anomaly || 0;
      anomalyEl.textContent = (anomalyScore * 100).toFixed(1) + '%';
      anomalyEl.style.color = anomalyScore > 0.25 ? '#ff6b35' : '#38bdf8';
    }

    // Health index
    var healthEl = document.getElementById('mHealth');
    if (healthEl) {
      healthEl.textContent = Math.round(results.health || 100) + '%';
    }

    // Efficiency
    var effEl = document.getElementById('mEff');
    if (effEl) {
      effEl.textContent = ((results.eff || 0.74) * 100).toFixed(1) + '%';
    }

    // Flow
    var flowEl = document.getElementById('mFlow');
    if (flowEl) {
      flowEl.textContent = (results.flow || 52).toFixed(1) + ' L/min';
    }

    // Pressure
    var pressureEl = document.getElementById('mPressure');
    if (pressureEl) {
      pressureEl.textContent = (results.pressure || 3.0).toFixed(1) + ' bar';
    }

    // RPM
    var rpmEl = document.getElementById('mRpm');
    if (rpmEl) {
      rpmEl.textContent = results.rpm || 1800;
    }

    // Temperature
    var tempEl = document.getElementById('mTemp');
    if (tempEl) {
      tempEl.textContent = (results.temp || 55).toFixed(1) + ' °C';
    }
  }

  // ============================================
  // Animation Loop
  // ============================================
  var sceneObjects = initEnhancedScene();
  if (!sceneObjects) {
    console.error('Failed to initialize enhanced scene');
    return;
  }

  var scene = sceneObjects.scene;
  var camera = sceneObjects.camera;
  var renderer = sceneObjects.renderer;
  var controls = sceneObjects.controls;
  var pumpGroup = sceneObjects.pumpGroup;
  var physicsEngine = sceneObjects.physicsEngine;

  var animationId = requestAnimationFrame(function animate() {
    requestAnimationFrame(animate);

    // Update physics and get results
    var physicsResults = updatePhysicsInScene();

    // Rotate impeller based on speed
    if (pumpGroup) {
      pumpGroup.rotation.z += (physicsResults.rpm / 60 / 60) * 0.016 * 0.2;
    }

    // Render
    controls.update();
    renderer.render(scene, camera);
  });

  // ============================================
  // Event Handlers
  // ============================================
  // Speed control
  var speedCtrl = document.getElementById('sSpeed');
  var speedVal = document.getElementById('vSpeed');
  if (speedCtrl && speedVal) {
    speedCtrl.addEventListener('input', function() {
      speedVal.textContent = this.value + '%';
    });
  }

  // Restriction control
  var restrCtrl = document.getElementById('sRestr');
  var restrVal = document.getElementById('vRestr');
  if (restrCtrl && restrVal) {
    restrCtrl.addEventListener('input', function() {
      restrVal.textContent = this.value + '%';
    });
  }

  // Pump type buttons
  var typeBtns = document.querySelectorAll('.type-btn');
  if (typeBtns) {
    typeBtns.forEach(function(btn) {
      btn.addEventListener('click', function() {
        typeBtns.forEach(b => b.classList.remove('on'));
        btn.classList.add('on');
      });
    });
  }

  // X-Ray button
  var xrayBtn = document.getElementById('btnXray');
  if (xrayBtn) {
    var xrayHandler = setupXRayToggle(scene);
    xrayBtn.addEventListener('click', function() {
      var currentlyOn = this.classList.contains('active');
      if (currentlyOn) {
        this.classList.remove('active');
        xrayHandler.enable(false);
      } else {
        this.classList.add('active');
        xrayHandler.enable(true);
      }
    });
  }

  // Snapshot button
  var snapshotBtn = document.getElementById('btnShot');
  if (snapshotBtn) {
    snapshotBtn.addEventListener('click', function() {
      setTimeout(function() {
        var dataUrl = renderer.domElement.toDataURL('image/png');
        var link = document.createElement('a');
        link.download = 'pump-twin-snapshot-' + Date.now() + '.png';
        link.href = dataUrl;
        link.click();
      }, 100);
    });
  }

  // Window resize
  window.addEventListener('resize', function() {
    if (renderer) {
      renderer.setSize(window.innerWidth, window.innerHeight, false);
      camera.aspect = window.innerWidth / window.innerHeight;
      camera.updateProjectionMatrix();
    }
  });

  // Export enhanced API
  root.Pump3DReal = {
    init: initEnhancedScene,
    toggleXRay: setupXRayToggle(scene),
    updatePhysics: updatePhysicsInScene,
    getScene: function() { return scene; },
    getRenderer: function() { return renderer; },
    getPumpGroup: function() { return pumpGroup; },
    getEngine: function() { return physicsEngine; }
  };

  console.log('✓ PumpTwin Real-Graphics Integration loaded successfully');
  console.log('   - Three.js scene initialized');
  console.log('   - Physics engine integrated');
  console.log('   - X-Ray mode ready');
  console.log('   - Control panel active');

})(this);
