/* Centrifugal spiral-volute pump:
   - True expanding spiral volute casing + bolted covers + grounded cast pedestal
   - Swept 6-vane impeller cleanly inside shrouds, aligned on X shaft axis
   - Mechanical seal sleeve, pillow-block bearing housing, flexible elastomer coupling
   - Suction bolted flange, discharge butterfly valve, suction & discharge dial gauges
   - TEFC rear motor fan cowl with radial intake grille & anchored motor feet */
(function () {
  'use strict';
  window.PM.build = window.PM.build || {};

  function buildSpiralVoluteGeometry(axisY, segsU, segsV) {
    // Parametric expanding spiral around the X shaft axis in the YZ plane.
    // Fluid enters near cutwater tongue (angle ~ PI/2 + 0.14) and spirals CCW
    // around back/bottom/front to the top discharge throat (angle ~ PI/2 + 2*PI).
    var positions = [];
    var indices = [];
    var uCount = segsU || 56;
    var vCount = segsV || 16;

    for (var i = 0; i <= uCount; i++) {
      var t = i / uCount;
      var theta = Math.PI * 0.5 + 0.18 + t * (Math.PI * 2 - 0.18);
      var coreR = 1.04 + t * 0.30;    // 1.04 -> 1.34 m radius from shaft center
      var tubeR = 0.14 + t * 0.20;    // 0.14 -> 0.34 m cross-section radius (area expands ~5.9x)
      var cy = axisY + Math.sin(theta) * coreR;
      var cz = Math.cos(theta) * coreR;
      var ry = Math.sin(theta);
      var rz = Math.cos(theta);
      for (var j = 0; j <= vCount; j++) {
        var phi = (j / vCount) * Math.PI * 2;
        var dx = Math.cos(phi) * tubeR * 0.92; // slightly flattened axially to look like a real volute
        var dr = Math.sin(phi) * tubeR;
        positions.push(dx, cy + ry * dr, cz + rz * dr);
      }
    }

    var row = vCount + 1;
    for (var iu = 0; iu < uCount; iu++) {
      for (var iv = 0; iv < vCount; iv++) {
        var a = iu * row + iv;
        var b = (iu + 1) * row + iv;
        var c = (iu + 1) * row + (iv + 1);
        var d = iu * row + (iv + 1);
        // Verified outward winding: check radial normal against centerline
        indices.push(a, d, b);
        indices.push(b, d, c);
      }
    }

    var geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    return geo;
  }

  function buildSweptVaneGeometry() {
    var sh = new THREE.Shape();
    sh.moveTo(0.28, -0.025);
    sh.quadraticCurveTo(0.56, 0.08, 0.84, 0.26);
    sh.lineTo(0.84, 0.19);
    sh.quadraticCurveTo(0.56, 0.02, 0.28, -0.085);
    sh.closePath();
    var geo = new THREE.ExtrudeGeometry(sh, { depth: 0.32, bevelEnabled: true, bevelThickness: 0.01, bevelSize: 0.008, bevelSegments: 1 });
    geo.translate(0, 0, -0.16);
    geo.rotateY(Math.PI / 2); // span along X, curve outward in YZ
    return geo;
  }

  window.PM.build.centrifugal = function () {
    var put = window.PM.put, M = window.PM;
    var AXIS_Y = 1.86;
    var BASE_TOP = 0.20;
    var g = new THREE.Group();
    var pivot = new THREE.Group();
    pivot.position.y = AXIS_Y;
    g.add(pivot);
    var spin = new THREE.Group();
    spin.name = 'centrifugal-impeller-assembly';
    pivot.add(spin);

    // ---- 1. Expanding spiral volute casing + side covers + fasteners ----
    var volute = put(g, buildSpiralVoluteGeometry(AXIS_Y, 56, 16), M.shell, 0, 0, 0);
    volute.name = 'centrifugal-volute-casing';
    volute.userData.thermalRole = 'casing';
    volute.userData.hotspotRole = 'casing';

    // Volute throat diffuser transition seamlessly feeding discharge riser
    var throat = put(g, new THREE.CylinderGeometry(0.32, 0.38, 0.48, 22), M.shell, 0, AXIS_Y + 1.40, 0);
    throat.name = 'centrifugal-discharge-diffuser';
    throat.userData.thermalRole = 'casing';

    // Solid closed front and back casing cover plates (hide impeller cavity at 0% cutaway)
    var frontPlateGeo = new THREE.RingGeometry(0.36, 0.99, 40);
    var frontPlateMat = M.shell.clone();
    frontPlateMat.side = THREE.DoubleSide;
    var frontPlate = put(g, frontPlateGeo, frontPlateMat, -0.32, AXIS_Y, 0);
    frontPlate.rotation.y = -Math.PI / 2;
    frontPlate.name = 'volute-front-plate';
    frontPlate.userData.thermalRole = 'casing';
    frontPlate.userData.cutawayFade = true;
    frontPlate.userData.hotspotRole = 'casing';

    var backPlateGeo = new THREE.RingGeometry(0.18, 0.99, 40);
    var backPlateMat = M.shell.clone();
    backPlateMat.side = THREE.DoubleSide;
    var backPlate = put(g, backPlateGeo, backPlateMat, 0.32, AXIS_Y, 0);
    backPlate.rotation.y = Math.PI / 2;
    backPlate.name = 'volute-back-plate';
    backPlate.userData.thermalRole = 'casing';
    backPlate.userData.hotspotRole = 'casing';

    // Bolted front and back casing cover flange rings
    var coverFront = put(g, new THREE.TorusGeometry(0.96, 0.085, 10, 38), M.dark, -0.32, AXIS_Y, 0);
    coverFront.rotation.y = Math.PI / 2;
    coverFront.name = 'volute-cover-front';
    coverFront.userData.thermalRole = 'casing';
    coverFront.userData.cutawayFade = true;
    var coverBack = put(g, new THREE.TorusGeometry(0.96, 0.095, 10, 38), M.dark, 0.32, AXIS_Y, 0);
    coverBack.rotation.y = Math.PI / 2;
    coverBack.name = 'volute-cover-back';
    coverBack.userData.thermalRole = 'casing';
    M.addFlangeBolts(put, g, M.steel, -0.38, AXIS_Y, 0, 'x', 0.96, 12, 0.032, 0.06);
    M.addFlangeBolts(put, g, M.steel, 0.38, AXIS_Y, 0, 'x', 0.96, 12, 0.032, 0.06);

    // Suction eye wear ring joining suction nozzle into the casing
    var eyeRing = put(g, new THREE.CylinderGeometry(0.56, 0.56, 0.50, 26), M.dark, -0.44, AXIS_Y, 0);
    eyeRing.rotation.z = Math.PI / 2;
    eyeRing.name = 'centrifugal-suction-eye';

    // Grounded cast-metal volute pedestal seated directly onto baseplate top (y = 0.20)
    var pedestalTop = AXIS_Y - 1.16; // reaches into bottom of volute casing (no gap)
    var pedestalH = pedestalTop - BASE_TOP;
    var volPed = put(g, new THREE.BoxGeometry(0.64, pedestalH, 0.86), M.dark, 0, BASE_TOP + pedestalH * 0.5, 0);
    volPed.name = 'centrifugal-volute-pedestal';
    var volFoot = put(g, new THREE.BoxGeometry(0.84, 0.09, 1.16), M.dark, 0, BASE_TOP + 0.045, 0);
    volFoot.name = 'centrifugal-volute-foot';
    [[-0.32, -0.46], [-0.32, 0.46], [0.32, -0.46], [0.32, 0.46]].forEach(function (pt) {
      M.makeHexBolt(put, g, M.steel, pt[0], BASE_TOP + 0.115, pt[1], 'y', 0.036, 0.055);
    });

    // ---- 2. Rotating impeller (hub + 6 swept vanes + front/back shrouds) ----
    var hub = put(spin, new THREE.CylinderGeometry(0.30, 0.30, 0.44, 22), M.steel, 0, 0, 0);
    hub.rotation.z = Math.PI / 2;
    hub.name = 'centrifugal-impeller-hub';
    hub.userData.hotspotRole = 'impeller';

    var vaneGeo = buildSweptVaneGeometry();
    for (var i = 0; i < 6; i++) {
      var a = (i / 6) * Math.PI * 2;
      var vane = put(spin, vaneGeo, M.brass, 0, 0, 0);
      vane.rotation.x = a;
      vane.userData.hotspotRole = 'impeller';
      if (i === 0) vane.name = 'centrifugal-impeller-vane-1';
    }
    var backShroud = put(spin, new THREE.CylinderGeometry(0.88, 0.88, 0.045, 32), M.steel, 0.19, 0, 0);
    backShroud.rotation.z = Math.PI / 2;
    backShroud.userData.hotspotRole = 'impeller';
    // Front shroud is an open ring so the axial eye remains visually open
    var frontShroud = put(spin, new THREE.RingGeometry(0.36, 0.88, 32), M.steel, -0.19, 0, 0);
    frontShroud.rotation.y = -Math.PI / 2;
    frontShroud.material = M.steel;
    frontShroud.userData.hotspotRole = 'impeller';

    // Drive shaft: runs along X from impeller hub out through seal, bearing, to coupling
    var impellerShaft = put(spin, new THREE.CylinderGeometry(0.10, 0.10, 1.82, 18), M.steel, 0.90, 0, 0);
    impellerShaft.name = 'centrifugal-impeller-shaft';
    impellerShaft.rotation.z = Math.PI / 2;

    // ---- 3. Mechanical seal sleeve + bearing pillow block + flexible coupling ----
    var sealSleeve = put(g, new THREE.CylinderGeometry(0.19, 0.19, 0.34, 22), M.steel, 0.65, AXIS_Y, 0);
    sealSleeve.rotation.z = Math.PI / 2;
    sealSleeve.name = 'centrifugal-mechanical-seal';
    sealSleeve.userData.hotspotRole = 'seal';
    var sealGland = put(g, new THREE.CylinderGeometry(0.28, 0.28, 0.09, 22), M.brass, 0.50, AXIS_Y, 0);
    sealGland.rotation.z = Math.PI / 2;
    sealGland.name = 'centrifugal-seal-gland';
    M.addFlangeBolts(put, g, M.steel, 0.55, AXIS_Y, 0, 'x', 0.24, 4, 0.022, 0.05);

    // Bearing housing seated inside a grounded pillow block pedestal
    var bearingHousing = put(g, new THREE.CylinderGeometry(0.29, 0.29, 0.38, 22), M.dark, 1.18, AXIS_Y, 0);
    bearingHousing.rotation.z = Math.PI / 2;
    bearingHousing.name = 'centrifugal-bearing-housing';
    bearingHousing.userData.thermalRole = 'bearing';
    bearingHousing.userData.hotspotRole = 'bearing';
    var brgCapRingA = put(g, new THREE.CylinderGeometry(0.32, 0.32, 0.05, 22), M.shell, 0.99, AXIS_Y, 0);
    brgCapRingA.rotation.z = Math.PI / 2;
    var brgCapRingB = put(g, new THREE.CylinderGeometry(0.32, 0.32, 0.05, 22), M.shell, 1.37, AXIS_Y, 0);
    brgCapRingB.rotation.z = Math.PI / 2;

    var brgPedH = (AXIS_Y - 0.14) - BASE_TOP;
    var brgPed = put(g, new THREE.BoxGeometry(0.38, brgPedH, 0.60), M.dark, 1.18, BASE_TOP + brgPedH * 0.5, 0);
    brgPed.name = 'centrifugal-bearing-pillow-block';
    brgPed.userData.thermalRole = 'bearing';
    var brgFoot = put(g, new THREE.BoxGeometry(0.54, 0.09, 0.96), M.dark, 1.18, BASE_TOP + 0.045, 0);
    brgFoot.name = 'centrifugal-bearing-foot';
    [[0.99, -0.37], [0.99, 0.37], [1.37, -0.37], [1.37, 0.37]].forEach(function (pt) {
      M.makeHexBolt(put, g, M.steel, pt[0], BASE_TOP + 0.115, pt[1], 'y', 0.032, 0.05);
    });

    // Flexible elastomer shaft coupling (rotates with impeller shaft)
    var couplingGroup = new THREE.Group();
    couplingGroup.name = 'centrifugal-flexible-coupling';
    couplingGroup.position.set(1.72, 0, 0);
    spin.add(couplingGroup);
    put(couplingGroup, new THREE.CylinderGeometry(0.24, 0.24, 0.12, 20), M.brass, -0.14, 0, 0).rotation.z = Math.PI / 2;
    put(couplingGroup, new THREE.CylinderGeometry(0.25, 0.25, 0.12, 12), M.black, 0, 0, 0).rotation.z = Math.PI / 2;
    put(couplingGroup, new THREE.CylinderGeometry(0.24, 0.24, 0.12, 20), M.brass, 0.14, 0, 0).rotation.z = Math.PI / 2;
    // Open rear-top safety arch guard so coupling remains visibly connected
    var guardArch = put(g, new THREE.TorusGeometry(0.32, 0.032, 8, 20, Math.PI), M.shell, 1.72, AXIS_Y, 0);
    guardArch.rotation.y = Math.PI / 2;
    guardArch.rotation.z = Math.PI * 0.5;
    guardArch.name = 'centrifugal-coupling-guard';

    // ---- 4. Suction nozzle + bolted flange + dial gauge ----
    var suctionPipe = put(g, new THREE.CylinderGeometry(0.38, 0.38, 1.48, 24), M.shell, -1.02, AXIS_Y, 0);
    suctionPipe.rotation.z = Math.PI / 2;
    suctionPipe.name = 'centrifugal-suction-nozzle';
    var suctionFlange = put(g, new THREE.CylinderGeometry(0.56, 0.56, 0.085, 26), M.brass, -1.74, AXIS_Y, 0);
    suctionFlange.rotation.z = Math.PI / 2;
    suctionFlange.name = 'centrifugal-suction-flange';
    M.addFlangeBolts(put, g, M.steel, -1.79, AXIS_Y, 0, 'x', 0.48, 8, 0.034, 0.075);

    M.addDialGauge(put, g, M, 'suction', 'SUCT', [-1.22, AXIS_Y + 0.78, 0.28], 0.28, 0, 3, [0, 0.40, 0.22]);

    // ---- 5. Discharge riser + butterfly valve + bolted flange + dial gauge ----
    var dischargePipe = put(g, new THREE.CylinderGeometry(0.30, 0.32, 0.88, 22), M.shell, 0, 3.90, 0);
    dischargePipe.name = 'centrifugal-discharge-riser';
    var dischargeFlange = put(g, new THREE.CylinderGeometry(0.47, 0.47, 0.075, 24), M.brass, 0, 4.34, 0);
    dischargeFlange.name = 'centrifugal-discharge-flange';
    M.addFlangeBolts(put, g, M.steel, 0, 4.38, 0, 'y', 0.40, 6, 0.032, 0.065);

    // Compact throttle/butterfly valve mounted on discharge riser
    M.addButterflyValve(put, g, M, 0, 3.92, 0, 0.30);

    // Discharge dial gauge mounted on side pressure tap facing front-right camera
    M.addDialGauge(put, g, M, 'discharge', 'DISC', [0.68, 3.58, 0.26], 0.35, 0, 8, [0.40, 0.06, 0.22]);

    // ---- 6. Electric motor + cooling fins + terminal box + TEFC rear fan cowl ----
    var motor = put(g, new THREE.CylinderGeometry(0.62, 0.62, 1.50, 30), M.black, 2.75, AXIS_Y, 0);
    motor.rotation.z = Math.PI / 2;
    motor.name = 'centrifugal-motor';
    motor.userData.thermalRole = 'motor';
    motor.userData.hotspotRole = 'motor';
    for (var f = 0; f < 12; f++) {
      var fa = (f / 12) * Math.PI * 2;
      var fin = put(g, new THREE.BoxGeometry(1.42, 0.048, 0.095), M.dark,
        2.75, AXIS_Y + Math.cos(fa) * 0.64, Math.sin(fa) * 0.64);
      fin.rotation.x = fa;
    }
    var driveShield = put(g, new THREE.CylinderGeometry(0.60, 0.60, 0.14, 30), M.dark, 2.02, AXIS_Y, 0);
    driveShield.rotation.z = Math.PI / 2;
    var motorDriveStub = put(spin, new THREE.CylinderGeometry(0.105, 0.105, 0.36, 14), M.steel, 1.94, 0, 0);
    motorDriveStub.rotation.z = Math.PI / 2;

    // Vented TEFC rear fan cowl enclosing rear motor shaft with clearance
    M.addFanCowl(put, g, M, 3.50, AXIS_Y, 0, 0.625, 1, 'centrifugal');

    // Motor terminal box on top; lid is at y = 2.61 + 0.13 = 2.74
    var terminalBox = put(g, new THREE.BoxGeometry(0.50, 0.26, 0.44), M.dark, 2.75, 2.61, 0);
    terminalBox.name = 'centrifugal-motor-terminal-box';
    terminalBox.userData.hotspotRole = 'motor';

    // ---- 7. Grounded skid baseplate, floor-flush feet, motor pedestals & anchor bolts ----
    var baseplate = put(g, new THREE.BoxGeometry(5.85, 0.14, 2.05), M.black, 1.00, 0.13, 0);
    baseplate.name = 'centrifugal-baseplate';
    [-1.40, 0.98, 3.35].forEach(function (x) {
      var foot = put(g, new THREE.BoxGeometry(0.42, 0.08, 2.18), M.dark, x, 0.02, 0); // bottom = -0.02 (ground)
      foot.name = 'centrifugal-skid-foot';
    });
    // Corner skid anchor bolts
    [[-1.72, -0.84], [-1.72, 0.84], [3.70, -0.84], [3.70, 0.84]].forEach(function (pt) {
      M.makeHexBolt(put, g, M.steel, pt[0], BASE_TOP + 0.032, pt[1], 'y', 0.042, 0.065);
    });
    // Two motor feet bridging motor shell bottom (y=1.24) to baseplate top (y=0.20)
    [2.22, 3.28].forEach(function (x) {
      var mFoot = put(g, new THREE.BoxGeometry(0.36, 1.08, 0.62), M.black, x, BASE_TOP + 0.54, 0);
      mFoot.name = 'centrifugal-motor-foot';
      var pad = put(g, new THREE.BoxGeometry(0.50, 0.08, 0.92), M.dark, x, BASE_TOP + 0.04, 0);
      pad.name = 'centrifugal-motor-foot-pad';
      [-0.36, 0.36].forEach(function (z) {
        M.makeHexBolt(put, g, M.steel, x, BASE_TOP + 0.105, z, 'y', 0.034, 0.055);
      });
    });

    return {
      group: g,
      spin: spin,
      update: function (dt, w) { spin.rotation.x += w * dt; }
    };
  };
})();
