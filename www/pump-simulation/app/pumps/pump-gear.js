/* External gear pump: two meshing toothed gears in a figure-eight casing,
   grounded skid/anchor bolts, flange bolts, TEFC motor cowl, and dial gauges. */
(function () {
  'use strict';
  window.PM.build = window.PM.build || {};
  window.PM.build.gear = function () {
    var put = window.PM.put, M = window.PM;
    var g = new THREE.Group();

    var TEETH = 14, ROOT = 0.62, TIP = 0.82, THICK = 0.46, AXIS_Y = 1.9;
    var BASE_TOP = 0.16;

    function toothProfile(phase) {
      var sh = new THREE.Shape();
      var step = (Math.PI * 2) / TEETH;
      var tipHalf = step * 0.24, rootHalf = step * 0.34;
      for (var i = 0; i < TEETH; i++) {
        var a0 = phase + i * step;
        var p1 = a0 - rootHalf, p2 = a0 - tipHalf, p3 = a0 + tipHalf, p4 = a0 + rootHalf;
        var x, y;
        if (i === 0) { sh.moveTo(Math.cos(p1) * ROOT, Math.sin(p1) * ROOT); }
        else { sh.lineTo(Math.cos(p1) * ROOT, Math.sin(p1) * ROOT); }
        x = Math.cos(p2) * TIP; y = Math.sin(p2) * TIP; sh.lineTo(x, y);
        x = Math.cos(p3) * TIP; y = Math.sin(p3) * TIP; sh.lineTo(x, y);
        x = Math.cos(p4) * ROOT; y = Math.sin(p4) * ROOT; sh.lineTo(x, y);
        sh.absarc(0, 0, ROOT, p4, a0 + step - rootHalf, false);
      }
      sh.closePath();
      var hole = new THREE.Path();
      hole.absarc(0, 0, 0.17, 0, Math.PI * 2, true);
      sh.holes.push(hole);
      return sh;
    }

    function makeGear(phase, mat) {
      var geo = new THREE.ExtrudeGeometry(toothProfile(phase), {
        depth: THICK, bevelEnabled: true, bevelThickness: 0.02,
        bevelSize: 0.02, bevelSegments: 1, curveSegments: 6
      });
      geo.translate(0, 0, -THICK / 2);
      geo.rotateY(Math.PI / 2);
      var m = new THREE.Mesh(geo, mat);
      m.castShadow = true; m.receiveShadow = true;
      return m;
    }

    var gearA = makeGear(0, M.brass);
    var gearB = makeGear(Math.PI / TEETH, M.steel);
    gearA.userData.hotspotRole = 'impeller';
    gearB.userData.hotspotRole = 'impeller';
    var spinA = new THREE.Group(), spinB = new THREE.Group();
    spinA.add(gearA); spinB.add(gearB);
    spinA.position.set(0, AXIS_Y, -0.72);
    spinB.position.set(0, AXIS_Y,  0.72);
    g.add(spinA); g.add(spinB);

    [-0.72, 0.72].forEach(function (z) {
      put(g, new THREE.CylinderGeometry(0.16, 0.16, 1.35, 16), M.steel, 0, AXIS_Y, z).rotation.z = Math.PI / 2;
    });

    // figure-eight casing
    [-0.72, 0.72].forEach(function (z) {
      var rim = put(g, new THREE.TorusGeometry(1.10, 0.13, 12, 36), M.shell, 0, AXIS_Y, z);
      rim.rotation.y = Math.PI / 2;
      rim.userData.thermalRole = 'casing';
      rim.userData.hotspotRole = 'casing';
    });
    [-1.12, 1.12].forEach(function (x) {
      [-0.72, 0.72].forEach(function (z) {
        var bearing = put(g, new THREE.TorusGeometry(0.28, 0.10, 10, 24), M.dark, x, AXIS_Y, z);
        bearing.rotation.y = Math.PI / 2;
        bearing.userData.thermalRole = 'bearing';
        bearing.userData.hotspotRole = 'bearing';
      });
    });
    var backA = put(g, new THREE.CylinderGeometry(1.06, 1.06, 0.14, 30), M.dark, -1.14, AXIS_Y, -0.72);
    backA.rotation.z = Math.PI / 2;
    var backB = put(g, new THREE.CylinderGeometry(1.06, 1.06, 0.14, 30), M.dark, -1.14, AXIS_Y, 0.72);
    backB.rotation.z = Math.PI / 2;
    var faceA = put(g, new THREE.TorusGeometry(1.06, 0.07, 10, 36), M.dark, 1.02, AXIS_Y, -0.72);
    faceA.rotation.y = Math.PI / 2;
    var faceB = put(g, new THREE.TorusGeometry(1.06, 0.07, 10, 36), M.dark, 1.02, AXIS_Y, 0.72);
    faceB.rotation.y = Math.PI / 2;

    // Perimeter hex bolts around both gear bores
    [-0.72, 0.72].forEach(function (gz) {
      M.addFlangeBolts(put, g, M.steel, 1.08, AXIS_Y, gz, 'x', 1.0, 8, 0.042, 0.10);
    });

    // Top discharge and bottom suction ports + bolted flanges
    put(g, new THREE.CylinderGeometry(0.26, 0.26, 0.95, 20), M.pipe, 0, 3.20, 0);
    put(g, new THREE.CylinderGeometry(0.40, 0.40, 0.075, 22), M.brass, 0, 3.66, 0);
    M.addFlangeBolts(put, g, M.steel, 0, 3.70, 0, 'y', 0.33, 6, 0.028, 0.055);
    put(g, new THREE.CylinderGeometry(0.26, 0.26, 0.95, 20), M.pipe, 0, 0.66, 0);
    put(g, new THREE.CylinderGeometry(0.40, 0.40, 0.075, 22), M.brass, 0, 0.20, 0);
    M.addFlangeBolts(put, g, M.steel, 0, 0.24, 0, 'y', 0.33, 6, 0.028, 0.055);

    // Suction and discharge dial gauges
    M.addDialGauge(put, g, M, 'suction', 'SUCT', [0.58, 0.96, 0.28], 0.25, 0, 3, [0.36, 0.12, 0.22]);
    M.addDialGauge(put, g, M, 'discharge', 'DISC', [0.58, 3.24, 0.26], 0.25, 0, 10, [0.36, 0.06, 0.22]);

    // Motor, shaft coupling, terminal box, and TEFC rear fan cowl
    put(g, new THREE.CylinderGeometry(0.10, 0.10, 1.05, 14), M.steel, -1.20, AXIS_Y, -0.72).rotation.z = Math.PI / 2;
    put(g, new THREE.CylinderGeometry(0.20, 0.20, 0.16, 12), M.black, -1.48, AXIS_Y, -0.72).rotation.z = Math.PI / 2;
    var motor = put(g, new THREE.CylinderGeometry(0.55, 0.55, 1.1, 22), M.black, -2.25, AXIS_Y, -0.72);
    motor.rotation.z = Math.PI / 2;
    motor.name = 'gear-motor';
    motor.userData.thermalRole = 'motor';
    motor.userData.hotspotRole = 'motor';
    M.addFanCowl(put, g, M, -2.80, AXIS_Y, -0.72, 0.555, -1, 'gear');
    var terminalBox = put(g, new THREE.BoxGeometry(0.48, 0.26, 0.42), M.dark, -2.25, 2.58, -0.72);
    terminalBox.name = 'gear-motor-terminal-box';
    terminalBox.userData.hotspotRole = 'motor';

    // Skid base flush on ground (bottom at y = -0.02) + supports + anchor bolts
    put(g, new THREE.BoxGeometry(5.2, 0.14, 3.8), M.dark, -0.95, 0.09, 0);
    [-1.8, 1.0].forEach(function (x) {
      put(g, new THREE.BoxGeometry(0.36, 0.04, 3.92), M.black, x, 0.0, 0);
    });
    [-0.72, 0.72].forEach(function (z) {
      put(g, new THREE.BoxGeometry(0.66, 0.62, 0.46), M.black, 0, BASE_TOP + 0.31, z);
    });
    put(g, new THREE.BoxGeometry(0.46, 1.24, 0.68), M.black, -2.25, BASE_TOP + 0.62, -0.72);
    [[-3.2, -1.55], [-3.2, 1.55], [1.3, -1.55], [1.3, 1.55]].forEach(function (pt) {
      M.makeHexBolt(put, g, M.steel, pt[0], BASE_TOP + 0.032, pt[1], 'y', 0.042, 0.065);
    });

    return {
      group: g,
      spinA: spinA,
      spinB: spinB,
      update: function (dt, w) {
        spinA.rotation.x += w * dt;
        spinB.rotation.x -= w * dt;
      }
    };
  };
})();
