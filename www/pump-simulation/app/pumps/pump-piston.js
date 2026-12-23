/* Reciprocating triplex piston pump with crank-driven kinematics,
   grounded skid/anchor bolts, flange bolts, TEFC motor cowl, and dial gauges. */
(function () {
  'use strict';
  window.PM.build = window.PM.build || {};
  window.PM.build.piston = function () {
    var put = window.PM.put, M = window.PM;
    var g = new THREE.Group();

    var CRANK = 0.42;          // crank throw radius
    var CRANK_Y = 0.95;        // crankshaft axis height
    var BORE_Y = 2.73;         // mean piston height, vertically above the crank
    var ROD = 1.78;            // connecting-rod length
    var XS = [-1.1, 0, 1.1];   // three cylinder positions
    var BASE_TOP = 0.19;

    // crankcase: a back plate and a low front rail, so the crank train stays visible
    var crankBack = put(g, new THREE.BoxGeometry(3.6, 1.5, 0.16), M.dark, 0, 0.95, -0.85);
    crankBack.userData.hotspotRole = 'casing';
    put(g, new THREE.BoxGeometry(3.6, 0.16, 1.7), M.dark, 0, 0.22, 0);
    put(g, new THREE.BoxGeometry(3.6, 0.30, 0.14), M.dark, 0, 0.48, 0.86);
    // cylinder block: three vertical bores with visible rods below
    var block = put(g, new THREE.BoxGeometry(3.6, 0.85, 0.95), M.shell, 0, BORE_Y, 0);
    block.name = 'piston-cylinder-block';
    block.userData.thermalRole = 'casing';
    block.userData.hotspotRole = 'casing';
    for (var i = 0; i < 9; i++) {
      put(g, new THREE.BoxGeometry(0.06, 0.06, 1.25), M.steel, -1.6 + i * 0.4, BORE_Y + 0.46, 0);
    }

    // Cylinders are arranged along X and pistons stroke along Y.
    var crankshaft = put(g, new THREE.CylinderGeometry(0.13, 0.13, 3.8, 16), M.steel, 0, CRANK_Y, 0);
    crankshaft.name = 'piston-crankshaft';
    crankshaft.rotation.z = Math.PI / 2;
    var crankBearingFront = put(g, new THREE.CylinderGeometry(0.20, 0.20, 0.24, 18), M.dark, 1.78, CRANK_Y, 0);
    crankBearingFront.rotation.z = Math.PI / 2;
    crankBearingFront.name = 'piston-crank-bearing-front';
    crankBearingFront.userData.thermalRole = 'bearing';
    crankBearingFront.userData.hotspotRole = 'bearing';
    var crankBearingRear = put(g, new THREE.CylinderGeometry(0.20, 0.20, 0.24, 18), M.dark, -1.78, CRANK_Y, 0);
    crankBearingRear.rotation.z = Math.PI / 2;
    crankBearingRear.name = 'piston-crank-bearing-rear';
    crankBearingRear.userData.thermalRole = 'bearing';
    crankBearingRear.userData.hotspotRole = 'bearing';

    // Grounded pillow pedestals beneath both crank bearings
    [-1.78, 1.78].forEach(function (bx) {
      var h = (CRANK_Y - 0.12) - BASE_TOP;
      put(g, new THREE.BoxGeometry(0.28, h, 0.48), M.dark, bx, BASE_TOP + h * 0.5, 0);
    });

    var pistons = [], rods = [], webs = [];
    XS.forEach(function (x, index) {
      var bore = put(g, new THREE.CylinderGeometry(0.30, 0.30, 1.60, 20), M.black, x, BORE_Y, 0);
      bore.name = 'piston-bore-' + (index + 1);
      var p = put(g, new THREE.CylinderGeometry(0.26, 0.26, 0.55, 20), M.steel, x, BORE_Y, 0);
      p.name = 'piston-plunger-' + (index + 1);
      p.userData.hotspotRole = 'impeller';
      pistons.push(p);
      var web = put(g, new THREE.BoxGeometry(0.16, CRANK * 2.0, 0.14), M.dark, x, CRANK_Y, 0);
      web.name = 'piston-crank-web-' + (index + 1);
      webs.push(web);
      var rod = put(g, new THREE.CylinderGeometry(0.09, 0.09, 1.0, 12), M.brass, x, CRANK_Y, 0);
      rod.name = 'piston-connecting-rod-' + (index + 1);
      rods.push(rod);
    });

    // Discharge and suction manifolds
    var DISCHARGE_Y = 3.62, SUCTION_Y = 1.88;
    put(g, new THREE.BoxGeometry(3.4, 0.22, 0.90), M.shell, 0, DISCHARGE_Y, 0);
    put(g, new THREE.BoxGeometry(3.4, 0.20, 0.90), M.shell, 0, SUCTION_Y, 0);
    XS.forEach(function (x) {
      put(g, new THREE.CylinderGeometry(0.16, 0.16, 0.30, 14), M.brass, x, 3.84, 0);
      put(g, new THREE.CylinderGeometry(0.16, 0.16, 0.26, 14), M.brass, x, 1.66, 0);
    });

    // Outlet (right) and inlet (left) bolted flanged nozzles
    put(g, new THREE.CylinderGeometry(0.24, 0.24, 0.9, 18), M.pipe, 1.9, DISCHARGE_Y, 0).rotation.z = Math.PI / 2;
    put(g, new THREE.CylinderGeometry(0.38, 0.38, 0.075, 22), M.brass, 2.35, DISCHARGE_Y, 0).rotation.z = Math.PI / 2;
    M.addFlangeBolts(put, g, M.steel, 2.39, DISCHARGE_Y, 0, 'x', 0.31, 6, 0.028, 0.06);
    put(g, new THREE.CylinderGeometry(0.24, 0.24, 0.9, 18), M.pipe, -1.9, SUCTION_Y, 0).rotation.z = Math.PI / 2;
    put(g, new THREE.CylinderGeometry(0.38, 0.38, 0.075, 22), M.brass, -2.35, SUCTION_Y, 0).rotation.z = Math.PI / 2;
    M.addFlangeBolts(put, g, M.steel, -2.39, SUCTION_Y, 0, 'x', 0.31, 6, 0.028, 0.06);

    // Suction and discharge dial gauges
    M.addDialGauge(put, g, M, 'suction', 'SUCT', [-1.85, SUCTION_Y + 0.56, 0.32], 0.20, 0, 3, [0, 0.34, 0.24]);
    M.addDialGauge(put, g, M, 'discharge', 'DISC', [1.85, DISCHARGE_Y + 0.56, 0.32], 0.20, 0, 10, [0, 0.34, 0.24]);

    // Flywheel at driven end of crankshaft
    var fly = new THREE.Group();
    fly.name = 'piston-flywheel';
    fly.position.set(1.96, CRANK_Y, 0);
    g.add(fly);
    var flyRim = put(fly, new THREE.TorusGeometry(0.78, 0.14, 12, 36), M.dark, 0, 0, 0);
    flyRim.rotation.y = Math.PI / 2;
    var hub = put(fly, new THREE.CylinderGeometry(0.22, 0.22, 0.28, 16), M.steel, 0, 0, 0);
    hub.rotation.z = Math.PI / 2;
    for (var s = 0; s < 5; s++) {
      var spoke = put(fly, new THREE.BoxGeometry(0.10, 0.70, 0.12), M.steel, 0, 0, 0);
      spoke.rotation.x = (s / 5) * Math.PI * 2;
    }

    // Drive motor, rotor, grounded feet, and TEFC rear fan cowl
    var motor = put(g, new THREE.CylinderGeometry(0.48, 0.48, 1.10, 24), M.black, 3.05, CRANK_Y, 0);
    motor.name = 'piston-motor-stator';
    motor.rotation.z = Math.PI / 2;
    motor.userData.thermalRole = 'motor';
    motor.userData.hotspotRole = 'motor';
    [2.72, 3.38].forEach(function (mx) {
      put(g, new THREE.BoxGeometry(0.26, (CRANK_Y - 0.42) - BASE_TOP, 0.56), M.dark, mx, BASE_TOP + ((CRANK_Y - 0.42) - BASE_TOP) * 0.5, 0);
    });
    M.addFanCowl(put, g, M, 3.60, CRANK_Y, 0, 0.485, 1, 'piston');

    var motorRotor = new THREE.Group();
    motorRotor.name = 'piston-motor-rotor';
    motorRotor.position.set(2.25, CRANK_Y, 0);
    g.add(motorRotor);
    put(motorRotor, new THREE.CylinderGeometry(0.12, 0.12, 0.40, 14), M.steel, 0, 0, 0).rotation.z = Math.PI / 2;

    // Grounded base and floor-flush feet (bottom at y = -0.02)
    put(g, new THREE.BoxGeometry(6.6, 0.14, 2.2), M.dark, 0.9, 0.12, 0);
    [-1.6, 0.9, 3.4].forEach(function (x) {
      put(g, new THREE.BoxGeometry(0.36, 0.07, 2.34), M.black, x, 0.015, 0);
    });
    [[-2.1, -0.92], [-2.1, 0.92], [3.9, -0.92], [3.9, 0.92]].forEach(function (pt) {
      M.makeHexBolt(put, g, M.steel, pt[0], BASE_TOP + 0.032, pt[1], 'y', 0.04, 0.06);
    });

    var t = 0;
    function solve() {
      for (var k = 0; k < 3; k++) {
        var phase = t + k * (2 * Math.PI / 3);
        var pinY = CRANK_Y + Math.cos(phase) * CRANK;
        var pinZ = Math.sin(phase) * CRANK;
        var dZ = -pinZ;
        var dY = Math.sqrt(Math.max(ROD * ROD - dZ * dZ, 0));
        var wristY = pinY + dY;
        pistons[k].position.y = wristY;
        var rod = rods[k];
        rod.position.set(XS[k], (pinY + wristY) / 2, pinZ / 2);
        rod.rotation.x = Math.atan2(dZ, dY);
        rod.scale.y = Math.sqrt(dY * dY + dZ * dZ);
        webs[k].rotation.x = phase;
        webs[k].position.z = 0;
      }
      fly.rotation.x = t;
    }

    solve();
    return {
      group: g,
      update: function (dt, w) {
        t += w * dt;
        motorRotor.rotation.x = t;
        solve();
      }
    };
  };
})();
