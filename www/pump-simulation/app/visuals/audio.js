/* Procedural pump sound: motor hum, bearing whine, cavitation crackle, and start/stop/trip clicks.
   Autoplay-safe: initializes only from a user gesture and cleans up cleanly on disable/dispose. */
(function () {
  'use strict';

  var ctx = null, master = null, hum = null, humGain = null,
      noise = null, noiseGain = null, lp = null, hum2 = null, hum2Gain = null,
      whine = null, whineGain = null;
  var running = false;
  var paused = false;

  function init() {
    if (ctx) return true;
    var AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return false;
    try { ctx = new AC(); } catch (_) { ctx = null; return false; }

    master = ctx.createGain();
    master.gain.value = 0.0;
    master.connect(ctx.destination);

    hum = ctx.createOscillator(); hum.type = 'sawtooth'; hum.frequency.value = 58;
    hum2 = ctx.createOscillator(); hum2.type = 'sawtooth'; hum2.frequency.value = 88.5;
    humGain = ctx.createGain(); humGain.gain.value = 0.24;
    hum2Gain = ctx.createGain(); hum2Gain.gain.value = 0.12;
    lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 420; lp.Q.value = 1.2;
    hum.connect(humGain).connect(lp);
    hum2.connect(hum2Gain).connect(lp);
    lp.connect(master);

    // Bearing whine (high narrow tone modulated by bearing temp/wear)
    whine = ctx.createOscillator(); whine.type = 'sine'; whine.frequency.value = 620;
    whineGain = ctx.createGain(); whineGain.gain.value = 0.0;
    whine.connect(whineGain).connect(master);

    // Broadband flow / cavitation crackle noise
    var len = ctx.sampleRate * 2;
    var buf = ctx.createBuffer(1, len, ctx.sampleRate);
    var d = buf.getChannelData(0);
    var last = 0;
    for (var i = 0; i < len; i++) {
      var white = Math.random() * 2 - 1;
      last = (last + 0.06 * white) / 1.06;
      d[i] = last * 3.0;
    }
    noise = ctx.createBufferSource();
    noise.buffer = buf; noise.loop = true;
    var bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 780; bp.Q.value = 0.8;
    noiseGain = ctx.createGain(); noiseGain.gain.value = 0.0;
    noise.connect(bp).connect(noiseGain).connect(master);

    hum.start(); hum2.start(); whine.start(); noise.start();
    return true;
  }

  function click(freq) {
    if (!ctx || !running) return;
    var now = ctx.currentTime;
    var osc = ctx.createOscillator();
    var g = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(freq || 260, now);
    osc.frequency.exponentialRampToValueAtTime(80, now + 0.06);
    g.gain.setValueAtTime(0.18, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.07);
    osc.connect(g).connect(master);
    osc.start(now);
    osc.stop(now + 0.08);
  }

  window.PumpAudio = {
    enable: function (on) {
      if (on && !init()) return false;
      running = !!on;
      paused = false;
      if (!ctx) return false;
      if (on && ctx.state === 'suspended') {
        try { ctx.resume(); } catch (_) {}
      }
      master.gain.setTargetAtTime(on ? 0.50 : 0.0, ctx.currentTime, 0.12);
      return true;
    },
    playCue: function (kind) {
      if (!running || !ctx) return;
      click(kind === 'trip' ? 160 : kind === 'stop' ? 210 : 320);
    },
    isRunning: function () { return running; },
    setPaused: function (on) {
      paused = !!on;
      if (ctx && running) master.gain.setTargetAtTime(paused ? 0 : 0.48, ctx.currentTime, 0.08);
    },
    update: function (speed, restriction, rpm, temp, opts) {
      if (!ctx || !running) return;
      opts = opts || {};
      var now = ctx.currentTime;
      var safeRpm = Number.isFinite(rpm) ? Math.max(0, rpm) : 0;
      var safeTemp = Number.isFinite(temp) ? temp : 25;
      var safeRestr = Number.isFinite(restriction) ? restriction : 0;
      var baseFreq = 34 + safeRpm * 0.022;
      var pType = opts.pumpType || 'centrifugal';
      // Pump-specific acoustic cue: piston emphasizes low triplex stroke thump; gear adds meshing harmonic.
      if (pType === 'piston') {
        var strokeHz = Math.max(2, (safeRpm / 60) * 3);
        hum.frequency.setTargetAtTime(Math.max(24, strokeHz * 1.5 + 22), now, 0.09);
        hum2.frequency.setTargetAtTime(Math.max(48, strokeHz * 3.0 + 44), now, 0.09);
      } else if (pType === 'gear') {
        hum.frequency.setTargetAtTime(baseFreq * 1.15, now, 0.09);
        hum2.frequency.setTargetAtTime(baseFreq * 2.4, now, 0.09);
      } else {
        hum.frequency.setTargetAtTime(baseFreq, now, 0.09);
        hum2.frequency.setTargetAtTime(baseFreq * 1.5, now, 0.09);
      }
      lp.frequency.setTargetAtTime(280 + safeRpm * 0.25 + safeTemp * 2.5, now, 0.15);
      var cavBoost = opts.isCavitating ? 0.22 : 0;
      noiseGain.gain.setTargetAtTime(safeRpm > 5 ? 0.02 + safeRestr * 0.22 + cavBoost : 0.0, now, 0.16);
      var whineLevel = safeRpm > 20 && safeTemp > 70 ? Math.min(0.14, (safeTemp - 70) / 300) : 0.0;
      whine.frequency.setTargetAtTime(480 + safeRpm * 0.16, now, 0.12);
      whineGain.gain.setTargetAtTime(whineLevel, now, 0.18);
      var activeGain = running && !paused && safeRpm > 1 ? Math.min(0.48, 0.48 * Math.max(0.08, speed || 0.25)) : 0.0;
      master.gain.setTargetAtTime(activeGain, now, 0.12);
    },
    dispose: function () {
      running = false;
      if (ctx) {
        try { ctx.close(); } catch (_) {}
        ctx = null; master = null; hum = null; hum2 = null; whine = null; noise = null;
      }
    }
  };
})();
