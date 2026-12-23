/* Backward-compatible entry point for the canonical integration checks.
   The old script tested unreferenced enhanced modules that no longer exist. */
'use strict';
console.log('Legacy test entry point: forwarding to integration-test.js');
require('./integration-test.js');
