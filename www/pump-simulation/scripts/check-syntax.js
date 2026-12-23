'use strict';

var fs = require('fs');
var path = require('path');
var child = require('child_process');
var root = path.resolve(__dirname, '..');
var files = [];

function walk(dir) {
  fs.readdirSync(dir, { withFileTypes: true }).forEach(function (entry) {
    if (entry.name === 'vendor' || entry.name === 'node_modules' || entry.name === '.git' || entry.name === 'archive') return;
    var full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full);
    else if (entry.isFile() && entry.name.endsWith('.js')) files.push(full);
  });
}

walk(root);
var extSimDir = path.resolve(root, '..', '..', 'pump-data-simulator');
if (fs.existsSync(extSimDir)) walk(extSimDir);
var failures = [];
files.forEach(function (file) {
  var result = child.spawnSync(process.execPath, ['--check', file], { encoding: 'utf8' });
  if (result.status !== 0) failures.push({ file: path.relative(root, file), output: result.stderr || result.stdout });
});

if (failures.length) {
  failures.forEach(function (failure) {
    process.stderr.write('FAIL ' + failure.file + '\n' + failure.output + '\n');
  });
  process.exitCode = 1;
} else {
  console.log('Syntax PASS: ' + files.length + ' project JavaScript files');
}
