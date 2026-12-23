/* Reversible simulation overlays:
   - Contact shadow / baked AO under skid & supports
   - Grounded flexible conduit with cutaway jacket revealing L1/L2/L3 phase conductors
   - Tiny power markers (starter -> motor), inactive when power unavailable/zero
   - 25-150 °C thermal scale mapped onto bearing, motor & casing (exact material restoration)
   - Progressive cutaway/X-Ray (0..100%), discharge butterfly valve & suction/discharge gauges
   - Zero-drift vibration (zero when stationary) & fault-only smoke */
(function () {
  'use strict';

  function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }

  // Exact requested thermal color ramp (25..150 °C):
  // 25-45: deep blue/teal | 45-75: cyan/green/yellow | 75-105: orange | >105: red -> red-white
  function heatColor(tempC) {
    var t = clamp(Number(tempC) || 25, 25, 150);
    var c = new THREE.Color();
    if (t <= 45) {
      c.setHex(0x1d4ed8).lerp(new THREE.Color(0x0d9488), (t - 25) / 20);
    } else if (t <= 55) {
      c.setHex(0x0d9488).lerp(new THREE.Color(0x06b6d4), (t - 45) / 10);
    } else if (t <= 65) {
      c.setHex(0x06b6d4).lerp(new THREE.Color(0x22c55e), (t - 55) / 10);
    } else if (t <= 75) {
      c.setHex(0x22c55e).lerp(new THREE.Color(0xeab308), (t - 65) / 10);
    } else if (t <= 105) {
      c.setHex(0xeab308).lerp(new THREE.Color(0xf97316), (t - 75) / 30);
    } else if (t <= 130) {
      c.setHex(0xf97316).lerp(new THREE.Color(0xef4444), (t - 105) / 25);
    } else {
      c.setHex(0xef4444).lerp(new THREE.Color(0xffd6cc), (t - 130) / 20);
    }
    return c;
  }

  function makeContactShadowTexture() {
    if (typeof document === 'undefined' || !document.createElement) return null;
    var w = 256, h = 128;
    var c = document.createElement('canvas');
    c.width = w; c.height = h;
    var ctx = c.getContext('2d');
    if (!ctx) return null;
    var grad = ctx.createRadialGradient(w / 2, h / 2, 12, w / 2, h / 2, w / 2);
    grad.addColorStop(0.0, 'rgba(0,0,0,0.68)');
    grad.addColorStop(0.55, 'rgba(0,0,0,0.34)');
    grad.addColorStop(1.0, 'rgba(0,0,0,0.0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);
    var tex = new THREE.CanvasTexture(c);
    tex.needsUpdate = true;
    return tex;
  }

  window.SimulationVisuals = {
    heatColor: heatColor,
    attach: function (app) {
      var parts = { bearing: [], motor: [], casing: [] };
      var gauges = {};
      var valve = null;
      var originals = [];

      if (app.pump) app.pump.group.traverse(function (o) {
        if (o.userData && o.userData.gaugeRole) {
          gauges[o.userData.gaugeRole] = o;
        }
        if (o.name === 'discharge-valve') valve = o;
        if (!o.isMesh || !o.material) return;
        if (o.userData && o.userData.thermalRole && parts[o.userData.thermalRole]) {
          o.userData.baseThermalMaterial = o.material;
          o.material = Array.isArray(o.material) ? o.material.map(function (m) { return m.clone(); }) : o.material.clone();
          parts[o.userData.thermalRole].push(o);
        }
      });

      // Subtle baked contact shadow / AO beneath the skid base
      var aoTex = makeContactShadowTexture();
      var aoGeo = new THREE.PlaneGeometry(app.pumpType === 'gear' ? 6.8 : 7.8, app.pumpType === 'gear' ? 5.2 : 3.6);
      var aoMat = aoTex
        ? new THREE.MeshBasicMaterial({ map: aoTex, transparent: true, depthWrite: false, opacity: 0.72 })
        : new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, depthWrite: false, opacity: 0.35 });
      var contactShadow = new THREE.Mesh(aoGeo, aoMat);
      contactShadow.name = 'skid-contact-shadow';
      contactShadow.rotation.x = -Math.PI / 2;
      contactShadow.position.set(app.pumpType === 'gear' ? -0.9 : 0.9, -0.015, 0);
      contactShadow.userData.visualOnly = true;
      app.pump.group.add(contactShadow);

      // Compact grounded flexible conduit routing per pump type (clear of centrifugal motor shell, fins & rear cowl)
      var route = app.pumpType === 'piston'
        ? {
            terminal: new THREE.Vector3(3.05, 1.66, 0),
            box: new THREE.Vector3(3.55, 0.45, 0.68),
            points: [[3.05, 1.66, 0], [3.05, 1.80, 0.30], [3.95, 1.72, 0.56], [3.95, 0.34, 0.68], [3.55, 0.45, 0.68]],
            clamps: [[3.95, 0.23, 0.68]],
            exhaust: new THREE.Vector3(3.58, 1.48, 0)
          }
        : app.pumpType === 'gear'
          ? {
              terminal: new THREE.Vector3(-2.25, 2.71, -0.72),
              box: new THREE.Vector3(-2.90, 0.42, 1.25),
              points: [[-2.25, 2.71, -0.72], [-2.25, 2.84, -0.35], [-3.22, 2.52, 0.38], [-3.22, 0.32, 0.98], [-2.90, 0.42, 1.25]],
              clamps: [[-3.22, 0.20, 0.98]],
              exhaust: new THREE.Vector3(-1.64, 2.35, -0.72)
            }
          : {
              // Centrifugal: exits terminal lid (2.75, 2.74, 0), clears fins (r<=0.69) and rear fan cowl (x<=3.92) at x=4.08, z=0.66
              terminal: new THREE.Vector3(2.75, 2.74, 0),
              box: new THREE.Vector3(3.20, 0.46, 0.76),
              points: [[2.75, 2.74, 0], [3.35, 2.74, 0.48], [4.08, 2.66, 0.66], [4.08, 0.32, 0.76], [3.20, 0.32, 0.76], [3.20, 0.46, 0.76]],
              clamps: [[3.64, 0.24, 0.76]],
              exhaust: new THREE.Vector3(3.55, 2.05, 0)
            };

      var linePoints = route.points.map(function (pt) { return new THREE.Vector3(pt[0], pt[1], pt[2]); });
      var phaseDefs = [
        { name: 'L1', dark: 0x8e3438, bright: 0xff6267 },
        { name: 'L2', dark: 0x8c7029, bright: 0xffd260 },
        { name: 'L3', dark: 0x315e91, bright: 0x65bdff }
      ];
      var wires = phaseDefs.map(function (phase, index) {
        var offset = (index - 1) * 0.055;
        var points = linePoints.map(function (point) { return point.clone().add(new THREE.Vector3(offset * 0.7, 0, offset * 0.4)); });
        var curve = new THREE.CatmullRomCurve3(points);
        var geometry = new THREE.TubeGeometry(curve, 36, 0.017, 6, false);
        var material = new THREE.MeshStandardMaterial({ color: phase.dark, emissive: phase.dark, emissiveIntensity: 0.12, roughness: 0.52, metalness: 0.15 });
        var mesh = new THREE.Mesh(geometry, material);
        mesh.name = index === 2 ? 'illustrative-power-cable' : 'motor-phase-wire-' + phase.name.toLowerCase();
        mesh.userData.visualOnly = true;
        if (index === 2) mesh.userData.routePoints = linePoints.map(function (p) { return p.clone(); });
        app.pump.group.add(mesh);
        return { phase: phase, geometry: geometry, material: material, curve: curve, mesh: mesh };
      });

      // Translucent cutaway protective outer conduit sleeve so users see both grounded conduit & phase colors
      var sheathCurve = new THREE.CatmullRomCurve3(linePoints.slice(1, Math.max(2, linePoints.length - 1)));
      var sheathGeo = new THREE.TubeGeometry(sheathCurve, 28, 0.068, 10, false);
      var sheathMat = new THREE.MeshStandardMaterial({ color: 0x22282f, transparent: true, opacity: 0.34, roughness: 0.7, depthWrite: false });
      var sheath = new THREE.Mesh(sheathGeo, sheathMat);
      sheath.name = 'flexible-conduit-sheath';
      sheath.userData.visualOnly = true;
      app.pump.group.add(sheath);

      var clampGeo = new THREE.BoxGeometry(0.10, 0.14, 0.18);
      var clampMat = new THREE.MeshStandardMaterial({ color: 0x4b5560, metalness: 0.65, roughness: 0.4 });
      var clampMeshes = (route.clamps || []).map(function (cp) {
        var m = new THREE.Mesh(clampGeo, clampMat);
        m.position.set(cp[0], cp[1], cp[2]);
        m.name = 'conduit-skid-clamp';
        m.userData.visualOnly = true;
        app.pump.group.add(m);
        return m;
      });

      // Grounded starter cabinet seated cleanly on the skid
      var starterBoxGeometry = new THREE.BoxGeometry(0.44, 0.52, 0.32);
      var starterBoxMaterial = new THREE.MeshStandardMaterial({ color: 0x343c43, roughness: 0.68, metalness: 0.18 });
      var starterBox = new THREE.Mesh(starterBoxGeometry, starterBoxMaterial);
      starterBox.name = 'motor-starter-box';
      starterBox.position.copy(route.box);
      starterBox.userData.visualOnly = true;
      app.pump.group.add(starterBox);

      var motorTerminal = null;
      if (app.pumpType === 'piston') {
        var terminalGeometry = new THREE.BoxGeometry(0.42, 0.22, 0.36);
        var terminalMaterial = new THREE.MeshStandardMaterial({ color: 0x59636b, roughness: 0.62, metalness: 0.25 });
        motorTerminal = new THREE.Mesh(terminalGeometry, terminalMaterial);
        motorTerminal.position.set(route.terminal.x, 1.55, route.terminal.z);
        motorTerminal.name = 'piston-motor-terminal-box';
        motorTerminal.userData.visualOnly = true;
        app.pump.group.add(motorTerminal);
      }

      var faceGeometry = new THREE.BoxGeometry(0.34, 0.38, 0.025);
      var faceMaterial = new THREE.MeshStandardMaterial({ color: 0x172027, roughness: 0.52, metalness: 0.2 });
      var face = new THREE.Mesh(faceGeometry, faceMaterial);
      face.position.set(route.box.x, route.box.y, route.box.z + 0.172);
      face.name = 'motor-starter-face';
      app.pump.group.add(face);

      var buttonGeometry = new THREE.CylinderGeometry(0.085, 0.085, 0.055, 20);
      var buttonMaterial = new THREE.MeshStandardMaterial({ color: 0x35c07a, emissive: 0x126139, emissiveIntensity: 0.42, roughness: 0.32 });
      var starterButton = new THREE.Mesh(buttonGeometry, buttonMaterial);
      starterButton.position.set(route.box.x, route.box.y - 0.035, route.box.z + 0.212);
      starterButton.rotation.x = Math.PI / 2;
      starterButton.name = 'motor-starter-button';
      starterButton.userData.visualOnly = true;
      app.pump.group.add(starterButton);

      var lampGeometry = new THREE.SphereGeometry(0.035, 12, 8);
      var lampMaterial = new THREE.MeshBasicMaterial({ color: 0x75818a, transparent: true, opacity: 0.42 });
      var starterLamp = new THREE.Mesh(lampGeometry, lampMaterial);
      starterLamp.position.set(route.box.x, route.box.y + 0.14, route.box.z + 0.215);
      starterLamp.name = 'motor-starter-lamp';
      starterLamp.userData.visualOnly = true;
      app.pump.group.add(starterLamp);

      // Tiny electrical markers inside phase conductors (starter -> motor). Warm amber/gold cue matching legend.
      var pulseGeo = new THREE.SphereGeometry(0.013, 8, 6);
      var pulseMat = new THREE.MeshBasicMaterial({ color: 0xf5b942, transparent: true, opacity: 0.85, depthTest: false });
      var pulses = [0, 1, 2].map(function (index) {
        var pulse = new THREE.Mesh(pulseGeo, pulseMat);
        pulse.name = index === 0 ? 'illustrative-power-marker' : 'illustrative-power-marker-' + (index + 1);
        pulse.userData.visualOnly = true;
        pulse.visible = false;
        pulse.renderOrder = 1001;
        app.pump.group.add(pulse);
        return pulse;
      });

      var basePosition = app.pump.group.position.clone();
      var heatEnabled = true;
      var elapsed = 0;
      var smokeGeometry = new THREE.SphereGeometry(0.075, 8, 6);
      var smokePuffs = [];
      for (var puffIndex = 0; puffIndex < 16; puffIndex++) {
        var smokeMaterial = new THREE.MeshBasicMaterial({ color: 0x92979a, transparent: true, opacity: 0, depthWrite: false });
        var puff = new THREE.Mesh(smokeGeometry, smokeMaterial);
        puff.name = 'motor-smoke-puff-' + (puffIndex + 1);
        puff.userData.visualOnly = true;
        puff.visible = false;
        app.pump.group.add(puff);
        smokePuffs.push({ mesh: puff, material: smokeMaterial, index: puffIndex });
      }

      function setMotorRunning(running, stateTag) {
        running = !!running;
        if (stateTag === 'TRIPPED') {
          buttonMaterial.color.setHex(0xe0492c);
          buttonMaterial.emissive.setHex(0x881b0f);
          starterLamp.material.color.setHex(0xe0492c);
          starterLamp.material.opacity = 1;
          starterLamp.scale.setScalar(1.25);
          return;
        }
        if (stateTag === 'LOCKED') {
          buttonMaterial.color.setHex(0x5b6773);
          buttonMaterial.emissive.setHex(0x1f252b);
          starterLamp.material.color.setHex(0x5a9bd8);
          starterLamp.material.opacity = 0.85;
          starterLamp.scale.setScalar(0.95);
          return;
        }
        buttonMaterial.color.setHex(running ? 0xe0492c : 0x35c07a);
        buttonMaterial.emissive.setHex(running ? 0x742719 : 0x126139);
        starterLamp.material.color.setHex(running ? 0x35c07a : 0x75818a);
        starterLamp.material.opacity = running ? 1 : 0.42;
        starterLamp.scale.setScalar(running ? 1.2 : 0.85);
      }

      function setValveRestriction(restriction01) {
        if (!valve || !valve.userData || !valve.userData.pivot) return;
        var r = clamp(Number(restriction01) || 0, 0, 1);
        // 0% restriction -> 0 rad (open, disc parallel to Y flow), 100% restriction -> PI/2 (closed, horizontal)
        valve.userData.pivot.rotation.z = -r * (Math.PI / 2);
      }

      function setGaugePressure(role, barValue, available, dt) {
        var g = gauges[role];
        if (!g || !g.userData || !g.userData.needlePivot) return;
        var hasVal = available !== false && typeof barValue === 'number' && Number.isFinite(barValue);
        var minB = g.userData.minBar !== undefined ? g.userData.minBar : 0;
        var maxB = g.userData.maxBar !== undefined ? g.userData.maxBar : 8;
        var targetAngle = 0;
        if (!hasVal) {
          g.userData.needleMat.color.setHex(0x7d878f); // distinct neutral grey when unavailable
          g.userData.statusDot.material.color.setHex(0x7d878f);
        } else {
          var frac = clamp((barValue - minB) / Math.max(0.1, maxB - minB), 0, 1);
          // 270 deg CW sweep: 0 bar = +135 deg (7:30), 50% = 0 deg (12:00), maxBar = -135 deg (4:30)
          targetAngle = (135 - frac * 270) * (Math.PI / 180);
          g.userData.needleMat.color.setHex(frac > 0.85 ? 0xe0492c : frac > 0.65 ? 0xd98a1c : 0x151b20);
          g.userData.statusDot.material.color.setHex(0x35c07a);
        }
        var current = Number.isFinite(g.userData.currentAngle) ? g.userData.currentAngle : 0;
        if (typeof dt === 'number' && dt > 0) {
          // Frame-rate-independent exponential damping
          var alpha = 1 - Math.exp(-8.0 * dt);
          current = current + (targetAngle - current) * alpha;
        } else {
          current = targetAngle;
        }
        g.userData.currentAngle = current;
        g.userData.needlePivot.rotation.z = current;
      }

      function restore() {
        originals.forEach(function (x) {
          if (x.material.color && x.color) x.material.color.copy(x.color);
          if (x.material.emissive && x.emissive) x.material.emissive.copy(x.emissive);
          if ('emissiveIntensity' in x.material) x.material.emissiveIntensity = x.intensity;
        });
        originals.length = 0;
      }

      function setCutaway(pct) {
        var frac = clamp((Number(pct) || 0) / 100, 0, 1);
        var active = frac > 0.01;
        Object.keys(parts).forEach(function (role) {
          parts[role].forEach(function (mesh) {
            var mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
            mats.forEach(function (mat) {
              if (!mat) return;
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
              // Dedicated front volute cover fades further out at nonzero cutaway so impeller opens cleanly.
              var fadeRate = (mesh.userData && mesh.userData.cutawayFade) ? 0.92 : 0.72;
              mat.opacity = active ? Math.min(base.opacity, Math.max(0.06, 1.0 - frac * fadeRate)) : base.opacity;
              mat.depthWrite = active && frac > 0.25 ? false : base.depthWrite;
              if (changed) mat.needsUpdate = true;
            });
          });
        });
      }

      function setXray(enabled) {
        setCutaway(enabled ? 100 : 0);
      }

      function update(state, dt) {
        elapsed += Math.max(0, dt || 0);
        if (!app.pump || app.pump.group !== wires[2].mesh.parent) return;

        var bearingTemp = (typeof state.bearingTempC === 'number' && Number.isFinite(state.bearingTempC))
          ? state.bearingTempC : (typeof state.temp === 'number' && Number.isFinite(state.temp) ? state.temp : null);
        var motorTemp = (typeof state.motorTempC === 'number' && Number.isFinite(state.motorTempC))
          ? state.motorTempC : null;
        var fluidTemp = (typeof state.fluidTempC === 'number' && Number.isFinite(state.fluidTempC))
          ? state.fluidTempC : (bearingTemp !== null ? bearingTemp * 0.75 + 8 : null);

        if (heatEnabled) {
          var sets = [
            { list: parts.bearing, temp: bearingTemp, role: 'bearing' },
            { list: parts.motor, temp: motorTemp, role: 'motor' },
            { list: parts.casing, temp: fluidTemp, role: 'casing' }
          ];
          sets.forEach(function (set) {
            set.list.forEach(function (mesh) {
              var mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
              mats.forEach(function (mat) {
                if (!mat.color) return;
                var saved = originals.find(function (x) { return x.material === mat; });
                if (!saved) {
                  saved = { material: mat, color: mat.color.clone(), emissive: mat.emissive && mat.emissive.clone(), intensity: mat.emissiveIntensity };
                  originals.push(saved);
                }
                if (set.temp === null) {
                  // No temperature reading or estimate available — keep neutral base material
                  mat.color.copy(saved.color);
                  if (mat.emissive && saved.emissive) mat.emissive.copy(saved.emissive);
                  if ('emissiveIntensity' in mat) mat.emissiveIntensity = saved.intensity;
                  return;
                }
                var hc = heatColor(set.temp);
                var blend = set.temp <= 24 ? 0 : clamp((set.temp - 24) / 80, 0.06, 0.78);
                if (set.role === 'bearing' && set.temp > 100) {
                  blend = clamp(blend + 0.14 * (0.5 + 0.5 * Math.sin(elapsed * 8)), 0, 0.92);
                }
                mat.color.copy(saved.color).lerp(hc, blend);
                if (mat.emissive) {
                  mat.emissive.copy(hc);
                  mat.emissiveIntensity = set.temp <= 24 ? 0 : clamp((set.temp - 30) / 110, 0.02, set.temp > 100 ? 0.42 : 0.24);
                }
              });
            });
          });
        } else {
          restore();
        }

        // Power path active only when real/estimated shaft speed & current/power exist and are nonzero
        var hasPowerData = typeof state.currentA === 'number' && Number.isFinite(state.currentA);
        var powered = hasPowerData && state.rpm > 1 && state.currentA > 0.1;
        var powerFrac = powered ? clamp(state.currentA / 120, 0, 1) : 0;
        wires.forEach(function (wire) {
          wire.material.color.setHex(powered ? wire.phase.bright : wire.phase.dark);
          wire.material.emissive.setHex(powered ? wire.phase.bright : 0x101417);
          wire.material.emissiveIntensity = powered ? 0.48 + powerFrac * 0.62 : 0.08;
        });
        pulses.forEach(function (pulse) { pulse.visible = powered; });
        if (powered) {
          var rate = clamp(state.rpm / 2900, 0.14, 2.4) * (0.35 + powerFrac);
          pulses.forEach(function (pulse, index) {
            pulse.position.copy(wires[2].curve.getPoint(1 - ((elapsed * rate + index / pulses.length) % 1)));
            pulse.scale.setScalar(0.76 + 0.12 * (0.5 + 0.5 * Math.sin(elapsed * 10 - index * 1.7)));
          });
        }

        // Valve & gauges follow physical/supplied values
        if (typeof state.restriction === 'number' && Number.isFinite(state.restriction)) {
          setValveRestriction(state.restriction);
        }
        setGaugePressure('suction', state.suctionBar, typeof state.suctionBar === 'number' && Number.isFinite(state.suctionBar), dt);
        setGaugePressure('discharge', state.dischargeBar, typeof state.dischargeBar === 'number' && Number.isFinite(state.dischargeBar), dt);

        // Illustrative smoke only on explicit severe overheat or motor overload fault
        var smokeLevel = (state.motorOverload && state.rpm > 1)
          ? Math.max(0.45, clamp(((motorTemp || 85) - 76) / 28, 0, 1))
          : (motorTemp !== null ? clamp((motorTemp - 96) / 24, 0, 1) : 0);
        smokePuffs.forEach(function (puff) {
          var ph = (elapsed * 0.30 + puff.index / smokePuffs.length) % 1;
          puff.mesh.visible = smokeLevel > 0.025;
          if (!puff.mesh.visible) { puff.material.opacity = 0; return; }
          var drift = Math.sin(elapsed * 1.2 + puff.index * 2.1) * (0.035 + ph * 0.11);
          puff.mesh.position.set(route.exhaust.x + drift, route.exhaust.y + ph * (0.45 + smokeLevel * 0.55), route.exhaust.z + Math.cos(elapsed + puff.index) * ph * 0.07);
          puff.mesh.scale.setScalar((0.4 + ph * 2.1) * (0.7 + smokeLevel * 0.6));
          puff.material.opacity = smokeLevel * 0.22 * (1 - ph);
        });

        // Zero-drift vibration around saved basePosition; stationary shaft never vibrates
        var vibVal = (typeof state.vibrationMmS === 'number' && Number.isFinite(state.vibrationMmS)) ? state.vibrationMmS : 0;
        var vib = state.rpm > 1 ? clamp(vibVal / 12, 0, 1) : 0;
        var phase = elapsed * (5 + (state.rpm || 0) / 130);
        app.pump.group.position.x = basePosition.x;
        app.pump.group.position.z = basePosition.z + Math.sin(phase) * vib * 0.016;
        app.pump.group.position.y = basePosition.y + Math.sin(phase * 1.13) * vib * 0.008;
      }

      setXray(app.xray);
      setMotorRunning(app.motorRunning);
      return {
        update: update,
        setXray: setXray,
        setCutaway: setCutaway,
        setValveRestriction: setValveRestriction,
        setGaugePressure: setGaugePressure,
        setMotorRunning: setMotorRunning,
        starterButton: starterButton,
        parts: parts,
        setHeatEnabled: function (enabled) { heatEnabled = !!enabled; if (!heatEnabled) restore(); },
        dispose: function () {
          restore();
          Object.keys(parts).forEach(function (role) {
            parts[role].forEach(function (mesh) {
              if (mesh.userData.baseThermalMaterial) {
                mesh.material.dispose();
                mesh.material = mesh.userData.baseThermalMaterial;
                delete mesh.userData.baseThermalMaterial;
              }
            });
          });
          app.pump.group.remove(contactShadow); aoGeo.dispose(); aoMat.dispose(); if (aoTex) aoTex.dispose();
          wires.forEach(function (wire) { app.pump.group.remove(wire.mesh); wire.geometry.dispose(); wire.material.dispose(); });
          app.pump.group.remove(sheath); sheathGeo.dispose(); sheathMat.dispose();
          clampMeshes.forEach(function (cm) { app.pump.group.remove(cm); }); clampGeo.dispose(); clampMat.dispose();
          app.pump.group.remove(starterBox); app.pump.group.remove(face); app.pump.group.remove(starterButton); app.pump.group.remove(starterLamp);
          starterBoxGeometry.dispose(); starterBoxMaterial.dispose(); faceGeometry.dispose(); faceMaterial.dispose();
          if (motorTerminal) { app.pump.group.remove(motorTerminal); motorTerminal.geometry.dispose(); motorTerminal.material.dispose(); }
          buttonGeometry.dispose(); buttonMaterial.dispose(); lampGeometry.dispose(); lampMaterial.dispose();
          pulses.forEach(function (pulse) { app.pump.group.remove(pulse); });
          smokePuffs.forEach(function (puff) { app.pump.group.remove(puff.mesh); puff.material.dispose(); });
          pulseGeo.dispose(); pulseMat.dispose(); smokeGeometry.dispose();
        }
      };
    }
  };
})();
