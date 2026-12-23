/* Shared materials, mechanical helpers, dial gauges, fasteners, and reversible cutaway/X-Ray. */
(function () {
  'use strict';

  function std(color, metal, rough, extra) {
    var o = { color: color, metalness: metal, roughness: rough };
    if (extra) for (var k in extra) o[k] = extra[k];
    return new THREE.MeshStandardMaterial(o);
  }

  function makeHexBolt(put, parent, mat, x, y, z, axis, radius, height) {
    var r = radius || 0.042;
    var h = height || 0.055;
    var m = put(parent, new THREE.CylinderGeometry(r, r, h, 6), mat, x, y, z);
    if (axis === 'x') m.rotation.z = Math.PI / 2;
    else if (axis === 'z') m.rotation.x = Math.PI / 2;
    m.userData.fastener = true;
    return m;
  }

  function addFlangeBolts(put, parent, mat, cx, cy, cz, axis, boltCircleR, count, radius, height) {
    for (var i = 0; i < count; i++) {
      var a = (i / count) * Math.PI * 2;
      if (axis === 'x') makeHexBolt(put, parent, mat, cx, cy + Math.sin(a) * boltCircleR, cz + Math.cos(a) * boltCircleR, 'x', radius, height);
      else if (axis === 'y') makeHexBolt(put, parent, mat, cx + Math.cos(a) * boltCircleR, cy, cz + Math.sin(a) * boltCircleR, 'y', radius, height);
      else makeHexBolt(put, parent, mat, cx + Math.cos(a) * boltCircleR, cy + Math.sin(a) * boltCircleR, cz, 'z', radius, height);
    }
  }

  function addFanCowl(put, parent, M, cx, cy, cz, radius, dirX, namePrefix) {
    // Vented TEFC-style rear fan cowl attached flush to the motor back face.
    var len = 0.42;
    var cowlGroup = new THREE.Group();
    cowlGroup.name = namePrefix + '-motor-fan-cowl';
    cowlGroup.position.set(cx, cy, cz);
    parent.add(cowlGroup);

    var sign = dirX >= 0 ? 1 : -1;
    // Outer shroud skirt
    var skirt = put(cowlGroup, new THREE.CylinderGeometry(radius, radius * 0.96, len, 28, 1, true), M.dark, sign * len * 0.5, 0, 0);
    skirt.rotation.z = Math.PI / 2;
    skirt.material = M.dark;
    // Solid inner backwall recess behind intake grille (visual depth + protects shaft)
    var backing = put(cowlGroup, new THREE.CylinderGeometry(radius * 0.94, radius * 0.94, 0.04, 24), M.black, sign * (len - 0.07), 0, 0);
    backing.rotation.z = Math.PI / 2;
    // End rim lip
    var lip = put(cowlGroup, new THREE.TorusGeometry(radius * 0.94, 0.042, 8, 28), M.dark, sign * len, 0, 0);
    lip.rotation.y = Math.PI / 2;
    // Intake grille concentric rings + radial spokes
    [radius * 0.34, radius * 0.62].forEach(function (gr) {
      var ring = put(cowlGroup, new THREE.TorusGeometry(gr, 0.016, 6, 24), M.steel, sign * (len + 0.012), 0, 0);
      ring.rotation.y = Math.PI / 2;
    });
    for (var s = 0; s < 4; s++) {
      var spoke = put(cowlGroup, new THREE.BoxGeometry(0.018, radius * 1.78, 0.022), M.steel, sign * (len + 0.01), 0, 0);
      spoke.rotation.x = (s / 4) * Math.PI;
    }
    // Center emblem cap
    var cap = put(cowlGroup, new THREE.CylinderGeometry(radius * 0.14, radius * 0.14, 0.03, 14), M.dark, sign * (len + 0.015), 0, 0);
    cap.rotation.z = Math.PI / 2;
    // Internal cooling fan hub clearance stub (does not touch cowl)
    var stub = put(cowlGroup, new THREE.CylinderGeometry(0.09, 0.09, 0.20, 12), M.steel, sign * 0.10, 0, 0);
    stub.rotation.z = Math.PI / 2;
    stub.name = namePrefix + '-motor-rear-shaft';
    return cowlGroup;
  }

  function makeDialTexture(title, minBar, maxBar) {
    if (typeof document === 'undefined' || !document.createElement) return null;
    var size = 192;
    var canvas = document.createElement('canvas');
    canvas.width = canvas.height = size;
    var ctx = canvas.getContext('2d');
    if (!ctx) return null;
    var c = size / 2, r = size * 0.44;
    ctx.fillStyle = '#edf2f5';
    ctx.beginPath(); ctx.arc(c, c, r + 6, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = '#33404a'; ctx.lineWidth = 4;
    ctx.beginPath(); ctx.arc(c, c, r, 0, Math.PI * 2); ctx.stroke();

    // Scale arc: -225 deg to +45 deg (270 deg sweep)
    var startA = Math.PI * 0.75, endA = Math.PI * 2.25;
    ctx.lineWidth = 8;
    ctx.strokeStyle = '#35c07a';
    ctx.beginPath(); ctx.arc(c, c, r - 12, startA, startA + (endA - startA) * 0.65); ctx.stroke();
    ctx.strokeStyle = '#e0a02a';
    ctx.beginPath(); ctx.arc(c, c, r - 12, startA + (endA - startA) * 0.65, startA + (endA - startA) * 0.85); ctx.stroke();
    ctx.strokeStyle = '#e0492c';
    ctx.beginPath(); ctx.arc(c, c, r - 12, startA + (endA - startA) * 0.85, endA); ctx.stroke();

    // Ticks & numerals
    ctx.fillStyle = '#151b20';
    ctx.strokeStyle = '#151b20';
    ctx.font = 'bold 18px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    var steps = 4;
    for (var i = 0; i <= steps * 2; i++) {
      var frac = i / (steps * 2);
      var a = startA + frac * (endA - startA);
      var major = i % 2 === 0;
      ctx.lineWidth = major ? 3 : 1.5;
      ctx.beginPath();
      ctx.moveTo(c + Math.cos(a) * (r - (major ? 22 : 16)), c + Math.sin(a) * (r - (major ? 22 : 16)));
      ctx.lineTo(c + Math.cos(a) * (r - 6), c + Math.sin(a) * (r - 6));
      ctx.stroke();
      if (major) {
        var val = minBar + frac * (maxBar - minBar);
        ctx.fillText(String(Math.round(val)), c + Math.cos(a) * (r - 36), c + Math.sin(a) * (r - 36));
      }
    }
    ctx.font = 'bold 17px sans-serif';
    ctx.fillText(title, c, c + 30);
    ctx.font = '13px sans-serif';
    ctx.fillStyle = '#4e5b66';
    ctx.fillText('bar (g)', c, c + 48);

    var tex = new THREE.CanvasTexture(canvas);
    if (THREE.sRGBEncoding) tex.encoding = THREE.sRGBEncoding;
    tex.needsUpdate = true;
    return tex;
  }

  function addDialGauge(put, parent, M, role, label, pos, rotY, minBar, maxBar, stemVec) {
    var g = new THREE.Group();
    g.name = role + '-gauge';
    g.position.set(pos[0], pos[1], pos[2]);
    g.rotation.y = rotY || 0;
    g.userData.gaugeRole = role;
    g.userData.minBar = minBar;
    g.userData.maxBar = maxBar;
    parent.add(g);

    // Stem connecting pressure tap to dial body
    if (stemVec) {
      var sv = new THREE.Vector3(stemVec[0], stemVec[1], stemVec[2]);
      var sLen = sv.length();
      var stem = put(parent, new THREE.CylinderGeometry(0.032, 0.032, sLen, 10), M.brass,
        pos[0] - sv.x * 0.5, pos[1] - sv.y * 0.5, pos[2] - sv.z * 0.5);
      stem.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), sv.clone().normalize());
      stem.name = role + '-gauge-stem';
    }

    var body = put(g, new THREE.CylinderGeometry(0.20, 0.20, 0.09, 24), M.steel, 0, 0, 0);
    body.rotation.x = Math.PI / 2;
    var bezel = put(g, new THREE.TorusGeometry(0.20, 0.022, 8, 24), M.dark, 0, 0, 0.044);
    var tex = makeDialTexture(label, minBar, maxBar);
    var faceMat = tex
      ? new THREE.MeshBasicMaterial({ map: tex })
      : new THREE.MeshBasicMaterial({ color: 0xe8edf1 });
    var face = new THREE.Mesh(new THREE.CircleGeometry(0.185, 24), faceMat);
    face.position.z = 0.048;
    face.name = role + '-gauge-face';
    g.add(face);

    // Needle pivot at dial center; angle 0 points straight up (+Y)
    var needlePivot = new THREE.Group();
    needlePivot.name = role + '-gauge-needle';
    needlePivot.position.z = 0.056;
    var needleMat = new THREE.MeshBasicMaterial({ color: 0x7d878f }); // neutral grey until pressure data arrives
    var needle = new THREE.Mesh(new THREE.BoxGeometry(0.016, 0.145, 0.008), needleMat);
    needle.position.y = 0.055;
    needlePivot.add(needle);
    var capPin = new THREE.Mesh(new THREE.CircleGeometry(0.022, 12), new THREE.MeshBasicMaterial({ color: 0x1b2126 }));
    capPin.position.z = 0.006;
    needlePivot.add(capPin);
    g.add(needlePivot);

    // Status indicator dot: grey = unavailable, green = active measured/estimate
    var statusDot = new THREE.Mesh(new THREE.CircleGeometry(0.020, 12), new THREE.MeshBasicMaterial({ color: 0x7d878f }));
    statusDot.position.set(0, -0.105, 0.057);
    statusDot.name = role + '-gauge-status-dot';
    g.add(statusDot);

    g.userData.needlePivot = needlePivot;
    g.userData.needleMat = needleMat;
    g.userData.statusDot = statusDot;
    g.userData.currentAngle = 0;
    return g;
  }

  function addButterflyValve(put, parent, M, cx, cy, cz, pipeR) {
    var valve = new THREE.Group();
    valve.name = 'discharge-valve';
    valve.position.set(cx, cy, cz);
    valve.userData.hotspotRole = 'valve';
    parent.add(valve);

    var body = put(valve, new THREE.CylinderGeometry(pipeR + 0.075, pipeR + 0.075, 0.18, 22), M.dark, 0, 0, 0);
    body.name = 'discharge-valve-body';
    body.userData.hotspotRole = 'valve';
    // Stem boss extending to front (+Z)
    var boss = put(valve, new THREE.CylinderGeometry(0.058, 0.068, 0.22, 12), M.steel, 0, 0, pipeR + 0.10);
    boss.rotation.x = Math.PI / 2;

    // Rotating shaft + internal disc + external lever.
    // Rotation around Z: 0 = fully open (disc vertical along Y flow), PI/2 = fully closed (disc horizontal across bore).
    var pivot = new THREE.Group();
    pivot.name = 'discharge-valve-pivot';
    valve.add(pivot);

    var stem = put(pivot, new THREE.CylinderGeometry(0.026, 0.026, pipeR * 2.2 + 0.24, 10), M.steel, 0, 0, 0.10);
    stem.rotation.x = Math.PI / 2;

    var discMat = new THREE.MeshStandardMaterial({ color: 0xd49a3a, metalness: 0.78, roughness: 0.28 });
    var disc = put(pivot, new THREE.BoxGeometry(0.036, pipeR * 1.66, pipeR * 1.56), discMat, 0, 0, 0);
    disc.name = 'discharge-valve-disc';

    var lever = new THREE.Group();
    lever.name = 'discharge-valve-lever';
    lever.position.set(0, 0, pipeR + 0.22);
    pivot.add(lever);
    var arm = put(lever, new THREE.BoxGeometry(0.045, 0.42, 0.028), M.accent || M.brass, 0, 0.16, 0);
    arm.name = 'discharge-valve-arm';
    var grip = put(lever, new THREE.CylinderGeometry(0.032, 0.032, 0.14, 10), M.black, 0, 0.34, 0.03);
    grip.rotation.x = Math.PI / 2;

    valve.userData.pivot = pivot;
    valve.userData.disc = disc;
    valve.userData.lever = lever;
    return valve;
  }

  window.PM = {
    shell: std(0x808b95, 0.72, 0.42),
    dark:  std(0x333b43, 0.55, 0.58),
    steel: std(0xc0c9d2, 0.95, 0.22),
    brass: std(0xb4853a, 0.90, 0.30),
    black: std(0x16191d, 0.32, 0.78),
    pipe:  std(0x5d6771, 0.65, 0.48),
    accent: std(0xff6b35, 0.22, 0.42),

    put: function (parent, geo, mat, x, y, z) {
      var m = new THREE.Mesh(geo, mat);
      m.castShadow = true;
      m.receiveShadow = true;
      if (x !== undefined) m.position.set(x || 0, y || 0, z || 0);
      parent.add(m);
      return m;
    },

    makeHexBolt: makeHexBolt,
    addFlangeBolts: addFlangeBolts,
    addFanCowl: addFanCowl,
    addDialGauge: addDialGauge,
    addButterflyValve: addButterflyValve,

    // Progressive cutaway / X-Ray: 0 = solid, 100 = full cutaway. Fully reversible and idempotent.
    setCutaway: function (pct) {
      var frac = Math.max(0, Math.min(1, (Number(pct) || 0) / 100));
      var active = frac > 0.01;
      // 0% -> base.opacity (1.0), 100% -> 0.22 (front cover fades more to open impeller clearly)
      ['shell', 'dark', 'black', 'pipe'].forEach(function (k) {
        var mat = window.PM[k];
        if (!mat || !mat.isMeshStandardMaterial) return;
        mat.userData = mat.userData || {};
        if (!mat.userData.pumpTwinXrayBase) {
          mat.userData.pumpTwinXrayBase = {
            transparent: mat.transparent,
            opacity: mat.opacity,
            depthWrite: mat.depthWrite
          };
        }
        var base = mat.userData.pumpTwinXrayBase;
        var nextTrans = active ? true : base.transparent;
        var changed = mat.transparent !== nextTrans;
        mat.transparent = nextTrans;
        mat.opacity = active ? Math.min(base.opacity, 1.0 - frac * 0.78) : base.opacity;
        mat.depthWrite = active && frac > 0.25 ? false : base.depthWrite;
        if (changed) mat.needsUpdate = true;
      });
    },

    xray: function (on) {
      window.PM.setCutaway(on ? 100 : 0);
    }
  };
})();
