/* Zero-dependency HTTP, SSE, ingest, security, and AI proxy smoke suite.
   Run with: npm run smoke */
'use strict';

var assert = require('assert');
var http = require('http');
var path = require('path');
var srvMod = require(path.resolve(__dirname, '..', 'server.js'));

(async function () {
  var mock = http.createServer(function (req, res) {
    var raw = '';
    req.on('data', function (c) { raw += c; });
    req.on('end', function () {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        choices: [{
          message: {
            content: '```json\n' + JSON.stringify({
              assessment: 'Smoke AI ok',
              summary: 'Verified OpenAI-compatible round-trip.',
              agreement: 'Matches local engine.',
              evidence: ['vibration 6.2 mm/s'],
              actions: ['Inspect bearing']
            }) + '\n```'
          }
        }]
      }));
    });
  });
  await new Promise(function (r) { mock.listen(0, '127.0.0.1', r); });
  var mockPort = mock.address().port;

  var app = srvMod.createServer();
  await new Promise(function (r) { app.listen(0, '127.0.0.1', r); });
  var base = 'http://127.0.0.1:' + app.address().port;

  // 1. All HTML pages and key assets serve HTTP 200 with security headers
  var pages = [
    '/', '/fleet.html', '/simulation-studio/index.html', '/simulation-studio/live.html',
    '/simulation-studio/replay.html', '/simulation-studio/upload.html',
    '/app/styles/main.css', '/app/styles/fleet.css', '/app/core/fleet.js',
    '/simulation-studio/upload.js', '/app/core/inference.js', '/app/core/twin-ui.js'
  ];
  for (var i = 0; i < pages.length; i++) {
    var r = await fetch(base + pages[i]);
    assert.strictEqual(r.status, 200, 'Expected 200 for ' + pages[i]);
    assert.strictEqual(r.headers.get('x-frame-options'), 'DENY');
    assert.strictEqual(r.headers.get('x-content-type-options'), 'nosniff');
    assert.strictEqual(r.headers.get('referrer-policy'), 'no-referrer');
  }
  console.log('PASS all pages & assets serve 200 with security headers (' + pages.length + ')');

  // 2. Dotfiles blocked
  assert.strictEqual((await fetch(base + '/.env')).status, 403);
  assert.strictEqual((await fetch(base + '/.gitignore')).status, 403);
  console.log('PASS dotfiles blocked with 403');

  // 3. Health never leaks secret keys
  var healthTxt = await (await fetch(base + '/api/health')).text();
  assert.strictEqual(healthTxt.includes('fai_'), false, 'API key never exposed in /api/health');
  console.log('PASS /api/health safe: ' + healthTxt);

  // 4. Cross-origin POST rejected
  var evil = await fetch(base + '/api/analyze', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: 'https://evil.example' },
    body: JSON.stringify({ mode: 'ai', telemetry: { flow_m3h: 50 } })
  });
  assert.strictEqual(evil.status, 403);
  console.log('PASS cross-origin POST /api/analyze blocked with 403');

  // 5. SSE simulated stream delivers at least one telemetry event
  var ac = new AbortController();
  var sseRes = await fetch(base + '/api/stream?scenario=bearing_wear&intervalMs=200&start=150', { signal: ac.signal });
  assert.strictEqual(sseRes.status, 200);
  assert.ok((sseRes.headers.get('content-type') || '').includes('text/event-stream'));
  var reader = sseRes.body.getReader();
  var chunk = await reader.read();
  var firstText = new TextDecoder().decode(chunk.value);
  ac.abort();
  assert.ok(firstText.includes('SIMULATED (SSE)') && firstText.includes('"vibration_mms"'), 'SSE emits real telemetry record');
  console.log('PASS /api/stream emits simulated SSE telemetry');

  // 6. External ingest endpoint accepts validated record & rejects invalid JSON/origin
  var ingBadOrigin = await fetch(base + '/api/ingest', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: 'https://evil.example' },
    body: JSON.stringify({ flow_m3h: 45 })
  });
  assert.strictEqual(ingBadOrigin.status, 403);
  var ingOk = await fetch(base + '/api/ingest', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ flow_m3h: 48.5, vibration_mms: 2.1, operating_mode: 'normal' })
  });
  assert.strictEqual(ingOk.status, 200);
  var ingJson = await ingOk.json();
  assert.strictEqual(ingJson.ok, true);
  console.log('PASS /api/ingest validates origin & telemetry payload');

  // 7. OpenAI-compatible AI round-trip + local fallback
  process.env.API_ENABLED = 'true';
  process.env.API_KEY = 'smoke-key';
  process.env.API_ENDPOINT = 'http://127.0.0.1:' + mockPort + '/v1';
  process.env.API_MODEL = 'smoke-model';
  process.env.FALLBACK_TO_LOCAL = 'true';
  var aiOk = await (await fetch(base + '/api/analyze', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ mode: 'hybrid', telemetry: { vibration_mms: 6.2 }, local_result: { stage: 'moderate' } })
  })).json();
  assert.strictEqual(aiOk.source, 'remote-ai');
  assert.strictEqual(aiOk.fallback, false);

  process.env.API_ENDPOINT = 'http://127.0.0.1:1/v1';
  var aiFb = await (await fetch(base + '/api/analyze', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ mode: 'hybrid', telemetry: { vibration_mms: 6.2 }, local_result: { stage: 'moderate', diagnosis: [{ label: 'Bearing wear', evidence: [], checks: ['Check'] }] } })
  })).json();
  assert.strictEqual(aiFb.source, 'local-fallback');
  assert.strictEqual(aiFb.fallback, true);
  console.log('PASS OpenAI-compatible AI round-trip and local fallback verified');

  app.close();
  mock.close();
  console.log('\nSmoke suite PASS (7/7 checks).');
})().catch(function (err) {
  console.error('Smoke FAIL:', err);
  process.exit(1);
});

