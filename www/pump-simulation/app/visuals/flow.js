/* Animated fluid stream & separate cavitation bubbles.
   - Centrifugal: axial suction -> smooth eye turn -> expanding spiral volute -> vertical discharge
   - Piston: 3 parallel cylinder lanes synchronized with crank/stroke phase
   - Gear: split around both outside gear pockets from bottom suction to top discharge
   - Zero flow hides ordinary through-flow (shows restrained centrifugal recirculation only while rotating)
   - Cavitation bubbles are strictly separate from electrical power indicators. */
(function () {
  'use strict';

  var COUNT = 900;
  var CAV_COUNT = 160;
  var _dot = null;

  function makeSoftDot() {
    if (_dot) return _dot;
    var s = 64;
    var c = document.createElement('canvas');
    c.width = c.height = s;
    var g = c.getContext('2d');
    var grad = g.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
    grad.addColorStop(0.0, 'rgba(255,255,255,1)');
    grad.addColorStop(0.35, 'rgba(255,255,255,0.85)');
    grad.addColorStop(0.7, 'rgba(255,255,255,0.22)');
    grad.addColorStop(1.0, 'rgba(255,255,255,0)');
    g.fillStyle = grad;
    g.beginPath();
    g.arc(s / 2, s / 2, s / 2, 0, Math.PI * 2);
    g.fill();
    _dot = new THREE.CanvasTexture(c);
    _dot.needsUpdate = true;
    return _dot;
  }

  // Exact spiral volute centerline matching pump-centrifugal.js (group x offset = -0.30).
  function spiralCenter(s) {
    var theta = Math.PI * 0.5 + 0.18 + s * (Math.PI * 2 - 0.18);
    var coreR = 1.04 + s * 0.30;
    return [-0.30, 1.86 + Math.sin(theta) * coreR, Math.cos(theta) * coreR];
  }

  function pathPoint(t, type, branch) {
    if (type === 'piston') {
      var lanes = [-1.4, -0.3, 0.8];
      var branchIndex = Math.max(0, Math.min(2, branch || 0));
      var laneX = lanes[branchIndex];
      var laneZ = (branchIndex - 1) * 0.12;
      if (t < 0.12) {
        var inlet = t / 0.12;
        return [-2.65 + inlet * 0.65, 1.88, laneZ];
      }
      if (t < 0.32) {
        var suction = (t - 0.12) / 0.20;
        return [-2.0 + (laneX + 2.0) * suction, 1.88, laneZ];
      }
      if (t < 0.68) {
        var stroke = (t - 0.32) / 0.36;
        return [laneX, 1.88 + stroke * 1.74, laneZ];
      }
      var discharge = (t - 0.68) / 0.32;
      return [laneX + (2.05 - laneX) * discharge, 3.62, laneZ];
    }
    if (type === 'gear') {
      var side = Math.abs(branch || 0) % 2 === 0 ? -1 : 1;
      var gearPath = [
        [-0.3, 0.185, 0], [-0.3, 0.66, 0], [-0.3, 1.10, 0],
        [-0.3, 1.12, side * 0.35], [-0.3, 1.00, side * 0.72],
        [-0.3, 1.25, side * 1.31], [-0.3, 1.90, side * 1.62],
        [-0.3, 2.55, side * 1.31], [-0.3, 2.80, side * 0.72],
        [-0.3, 3.20, 0], [-0.3, 3.675, 0]
      ];
      var gseg = t * (gearPath.length - 1), gi = Math.min(gearPath.length - 2, Math.floor(gseg)), gf = gseg - gi;
      return gearPath[gi].map(function (v, j) { return v + (gearPath[gi + 1][j] - v) * gf; });
    }
    // Centrifugal path: suction flange -> eye turn -> radial channel -> expanding spiral volute -> discharge flange
    if (t < 0.24) {
      var kIn = t / 0.24;
      return [-2.05 + kIn * 1.49, 1.86, 0]; // -> (-0.56, 1.86, 0)
    }
    if (t < 0.36) {
      var kEye = (t - 0.24) / 0.12;
      // Smooth axial turn into the impeller plane x = -0.30, rising toward spiral start theta0
      var p0 = spiralCenter(0);
      var theta0 = Math.PI * 0.5 + 0.18;
      var rEye = 0.0 + kEye * 0.58;
      return [
        -0.56 + kEye * 0.26,
        1.86 + Math.sin(theta0) * rEye,
        Math.cos(theta0) * rEye
      ];
      void p0;
    }
    if (t < 0.44) {
      var kRad = (t - 0.36) / 0.08;
      var thetaStart = Math.PI * 0.5 + 0.18;
      var rRad = 0.58 + kRad * (1.04 - 0.58);
      return [
        -0.30,
        1.86 + Math.sin(thetaStart) * rRad,
        Math.cos(thetaStart) * rRad
      ];
    }
    if (t < 0.78) {
      var kVol = (t - 0.44) / 0.34;
      return spiralCenter(kVol);
    }
    // Vertical discharge riser from volute top throat (-0.30, 3.20, 0) to flange (-0.30, 4.34, 0)
    var kOut = (t - 0.78) / 0.22;
    return [-0.30, 3.20 + kOut * 1.14, 0];
  }

  window.FlowStream = {
    mount: function (scene, initialType) {
      var geo = new THREE.BufferGeometry();
      var pos = new Float32Array(COUNT * 3);
      var col = new Float32Array(COUNT * 3);
      var seed = new Float32Array(COUNT);
      for (var i = 0; i < COUNT; i++) {
        seed[i] = i / COUNT;
        pos[i * 3] = -0.3; pos[i * 3 + 1] = 1.86; pos[i * 3 + 2] = 0;
        col[i * 3] = 0.18; col[i * 3 + 1] = 0.68; col[i * 3 + 2] = 1.0;
      }
      geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
      geo.setAttribute('aSeed', new THREE.BufferAttribute(seed, 1));

      var mat = new THREE.PointsMaterial({
        size: 0.115, vertexColors: true, transparent: true,
        opacity: 0.92, depthWrite: false, sizeAttenuation: true,
        map: makeSoftDot(), alphaTest: 0.02, depthTest: true
      });

      var points = new THREE.Points(geo, mat);
      points.name = 'fluid-flow-particles';
      points.renderOrder = 1000;
      points.frustumCulled = false;
      scene.add(points);

      // Separate frothy white-blue cavitation bubbles at suction eye (distinct from electrical markers)
      var cavGeo = new THREE.BufferGeometry();
      var cavPos = new Float32Array(CAV_COUNT * 3);
      var cavCol = new Float32Array(CAV_COUNT * 3);
      for (var c = 0; c < CAV_COUNT; c++) {
        cavPos[c * 3] = -0.55; cavPos[c * 3 + 1] = 1.86; cavPos[c * 3 + 2] = 0;
        cavCol[c * 3] = 0.80; cavCol[c * 3 + 1] = 0.95; cavCol[c * 3 + 2] = 1.0;
      }
      cavGeo.setAttribute('position', new THREE.BufferAttribute(cavPos, 3));
      cavGeo.setAttribute('color', new THREE.BufferAttribute(cavCol, 3));
      var cavMat = new THREE.PointsMaterial({
        size: 0.085, vertexColors: true, transparent: true,
        opacity: 0.88, depthWrite: false, sizeAttenuation: true,
        map: makeSoftDot(), alphaTest: 0.02, depthTest: true
      });
      var cavPoints = new THREE.Points(cavGeo, cavMat);
      cavPoints.name = 'cavitation-bubbles';
      cavPoints.renderOrder = 1002;
      cavPoints.visible = false;
      cavPoints.frustumCulled = false;
      scene.add(cavPoints);

      var tubeMat = new THREE.MeshStandardMaterial({
        color: 0x258ed0, emissive: 0x147fc2, emissiveIntensity: 0.35,
        transparent: true, opacity: 0.36, roughness: 0.4, depthWrite: false,
        depthTest: true
      });
      var tube = null;
      var currentType = initialType || 'centrifugal';
      function rebuildTube(type) {
        if (tube) {
          scene.remove(tube);
          tube.traverse(function (part) { if (part.geometry) part.geometry.dispose(); });
        }
        var branchCount = type === 'piston' ? 3 : (type === 'gear' ? 2 : 1);
        tube = branchCount > 1 ? new THREE.Group() : null;
        for (var branch = 0; branch < branchCount; branch++) {
          var tubePts = [];
          for (var k = 0; k <= 48; k++) {
            var p = pathPoint(k / 48, type, branch);
            tubePts.push(new THREE.Vector3(p[0], p[1], p[2]));
          }
          var curve = new THREE.CatmullRomCurve3(tubePts, false, 'centripetal');
          var tubeGeo = new THREE.TubeGeometry(curve, 72, 0.068, 8, false);
          var tubeMesh = new THREE.Mesh(tubeGeo, tubeMat);
          tubeMesh.name = 'fluid-flow-guide';
          tubeMesh.renderOrder = 999;
          if (tube) tube.add(tubeMesh);
          else tube = tubeMesh;
        }
        scene.add(tube);
      }
      rebuildTube(currentType);

      var phase = 0;
      var shaftPhase = 0;
      var cavPhase = 0;
      return {
        points: points,
        cavitationPoints: cavPoints,
        tube: tube,
        setType: function (type) {
          currentType = type; rebuildTube(type); this.tube = tube; phase = 0; shaftPhase = 0;
        },
        setSample: function (index) { phase = Math.max(0, Number(index) || 0) * 0.12; },
        samplePath: function (t, branch) { return pathPoint(Math.max(0, Math.min(1, t)), currentType, branch); },
        update: function (dt, flowRate, eff, restriction, shaftAngularSpeed, opts) {
          opts = opts || {};
          var flowAvailable = opts.flowAvailable !== false;
          var isCavitating = !!opts.isCavitating;
          var q = flowAvailable ? Math.max(0, Number(flowRate) || 0) : 0;
          var effVal = (eff === null || eff === undefined) ? 0.7 : eff;
          var restr = Math.max(0, Math.min(1, Number(restriction) || 0));
          var w = Math.max(0, Number(shaftAngularSpeed) || 0);
          var visiblePref = !window.App || window.App.flowVisible !== false;
          var cutawayActive = opts.cutawayActive !== undefined
            ? !!opts.cutawayActive
            : !!(window.App && (window.App.xray || (window.App.cutawayPct || 0) > 1));
          // Hide internal flow particles & guide behind solid casing at 0% cutaway.
          var useDepthTest = !cutawayActive;
          if (mat.depthTest !== useDepthTest) { mat.depthTest = useDepthTest; mat.needsUpdate = true; }
          if (tubeMat.depthTest !== useDepthTest) { tubeMat.depthTest = useDepthTest; tubeMat.needsUpdate = true; }
          if (cavMat.depthTest !== useDepthTest) { cavMat.depthTest = useDepthTest; cavMat.needsUpdate = true; }
          points.renderOrder = cutawayActive ? 1000 : 1;
          cavPoints.renderOrder = cutawayActive ? 1002 : 2;
          if (tube) tube.traverse(function (p) { if (p.isMesh) p.renderOrder = cutawayActive ? 999 : 0; });

          var zeroFlowRecirc = flowAvailable && q <= 0.05 && w > 0.1 && currentType === 'centrifugal';
          var showThroughFlow = flowAvailable && q > 0.05;

          var deliveryPulse = 1;
          if (currentType === 'piston') {
            shaftPhase = (shaftPhase + dt * w) % (Math.PI * 2);
            deliveryPulse = 0;
            for (var cylinder = 0; cylinder < 3; cylinder++) {
              deliveryPulse += Math.max(0, -Math.sin(shaftPhase + cylinder * (Math.PI * 2 / 3)));
            }
            deliveryPulse /= 3 / Math.PI;
          }
          if (showThroughFlow) {
            phase += dt * (q / 62) * (1.55 - restr * 0.7) * deliveryPulse;
          } else if (zeroFlowRecirc) {
            phase += dt * Math.min(1.6, w * 0.25);
          }

          var positions = geo.attributes.position.array;
          var colors = geo.attributes.color.array;

          if (showThroughFlow) {
            for (var i = 0; i < COUNT; i++) {
              var t = (seed[i] + phase * (0.96 + (i % 7) * 0.012)) % 1;
              var branch = currentType === 'piston' ? i % 3 : (currentType === 'gear' ? i % 2 : 0);
              var pt = pathPoint(t, currentType, branch);
              var jitter = 0.010 + restr * 0.014 + Math.max(0, 0.58 - effVal) * 0.010;
              positions[i * 3]     = pt[0] + Math.sin(i * 2.1 + phase * 11) * jitter;
              positions[i * 3 + 1] = pt[1] + Math.cos(i * 1.7 + phase * 9) * jitter * 0.8;
              positions[i * 3 + 2] = pt[2] + Math.sin(i * 3.3 + phase * 7) * jitter * 0.7;

              var stress = Math.min(1, restr * 0.95 + (1 - effVal) * 0.75);
              colors[i * 3]     = 0.14 + stress * 0.18;
              colors[i * 3 + 1] = 0.66 - stress * 0.22;
              colors[i * 3 + 2] = 1.0 - stress * 0.16;
            }
            geo.attributes.position.needsUpdate = true;
            geo.attributes.color.needsUpdate = true;
            points.visible = visiblePref;
            tubeMat.opacity = 0.34 + Math.min(1, q / 62) * 0.22;
            tubeMat.emissiveIntensity = 0.40 + Math.min(1, q / 62) * 0.45;
            tube.visible = visiblePref;
          } else if (zeroFlowRecirc) {
            // Dead-head recirculation strictly inside the impeller cavity (no suction/discharge through-flow).
            for (var r = 0; r < COUNT; r++) {
              var ang = (seed[r] * Math.PI * 2) + phase * (1.2 + (r % 5) * 0.15);
              var rad = 0.44 + (r % 9) * 0.055;
              positions[r * 3]     = -0.30 + Math.sin(r * 1.3 + phase * 2) * 0.08;
              positions[r * 3 + 1] = 1.86 + Math.sin(ang) * rad;
              positions[r * 3 + 2] = Math.cos(ang) * rad;
              colors[r * 3]     = 0.38;
              colors[r * 3 + 1] = 0.74;
              colors[r * 3 + 2] = 0.96;
            }
            geo.attributes.position.needsUpdate = true;
            geo.attributes.color.needsUpdate = true;
            points.visible = visiblePref;
            tube.visible = false; // no through-flow guide at zero flow!
          } else {
            points.visible = false;
            tube.visible = visiblePref && flowAvailable && false;
            // Maintain test expectation only when explicit guide requested via tubeMat
            if (!flowAvailable) tube.visible = false;
          }

          // Separate turbulent frothy bubbles near the suction eye when cavitation is evidenced/estimated
          cavPoints.visible = visiblePref && isCavitating;
          if (cavPoints.visible) {
            cavPhase += dt * (4.0 + w * 0.6);
            var eyeCenter = currentType === 'gear' ? [-0.30, 0.92, 0] : currentType === 'piston' ? [-1.85, 1.88, 0] : [-0.62, 1.86, 0];
            for (var cb = 0; cb < CAV_COUNT; cb++) {
              var aC = cb * 2.3999 + cavPhase * 1.8;
              var rr = 0.06 + ((cb * 19) % 100) / 100 * 0.24;
              var drift = ((cb / CAV_COUNT + cavPhase * 0.12) % 1) - 0.5;
              cavPos[cb * 3]     = eyeCenter[0] + drift * 0.42;
              cavPos[cb * 3 + 1] = eyeCenter[1] + Math.sin(aC) * rr + Math.sin(cavPhase * 2.7 + cb) * 0.04;
              cavPos[cb * 3 + 2] = eyeCenter[2] + Math.cos(aC) * rr + Math.cos(cavPhase * 3.1 + cb) * 0.04;
            }
            cavGeo.attributes.position.needsUpdate = true;
          }
        }
      };
    }
  };
})();
