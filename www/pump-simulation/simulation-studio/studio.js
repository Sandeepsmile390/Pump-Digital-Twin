(function (root, factory) {
  'use strict';
  var api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.PumpTwinStudio = api;
})(typeof window !== 'undefined' ? window : this, function () {
  'use strict';
  var TYPES = ['centrifugal', 'piston', 'gear'];
  var SCENARIOS = ['bearing_wear', 'motor_overload', 'impeller_degradation', 'suction_starved', 'sensor_fault', 'healthy'];
  function bounded(value, min, max, fallback) {
    var n = Number(value);
    return Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : fallback;
  }
  function buildSimulationUrl(target, mode, config, baseUrl) {
    config = config || {};
    var url = new URL(target, baseUrl || (typeof location !== 'undefined' ? location.href : 'http://localhost/simulation-studio/'));
    url.search = '';
    url.searchParams.set('type', TYPES.indexOf(config.type) >= 0 ? config.type : 'centrifugal');
    url.searchParams.set('speed', String(Math.round(bounded(config.speed, 0, 120, 60))));
    url.searchParams.set('restriction', String(Math.round(bounded(config.restriction, 0, 100, 0))));
    if (mode === 'live') url.searchParams.set('run', '1');
    url.searchParams.set('heat', config.heat === false ? '0' : '1');
    url.searchParams.set('flow', config.flow === false ? '0' : '1');
    url.searchParams.set('inference', ['local', 'ai', 'hybrid'].indexOf(config.inference) >= 0 ? config.inference : 'local');
    if (config.xray) url.searchParams.set('xray', '1');
    if (config.autoOrbit) url.searchParams.set('autoorbit', '1');
    if (mode === 'replay') {
      url.searchParams.set('twin', '1');
      url.searchParams.set('scenario', SCENARIOS.indexOf(config.scenario) >= 0 ? config.scenario : 'bearing_wear');
      url.searchParams.set('rate', String(bounded(config.rate, 0.25, 4, 0.5)));
      url.searchParams.set('start', String(Math.round(bounded(config.start, 0, 479, 0))));
      if (config.stream) url.searchParams.set('stream', '1');
    }
    return url.href;
  }
  return { buildSimulationUrl: buildSimulationUrl, types: TYPES.slice(), scenarios: SCENARIOS.slice() };
});
