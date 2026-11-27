#!/usr/bin/env node
/*
 * Keep the wall-clock-sensitive create test out of the overloaded phase while
 * leaving every other test file at full parallel concurrency. The assertion in
 * orchestration-service.test.ts is unchanged (1500 ms).
 */
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const testsDir = path.resolve(__dirname, '..', 'dist', 'tests');
const all = fs.readdirSync(testsDir)
  .filter((name) => name.endsWith('.test.js'))
  .sort();
const isolated = 'orchestration-service.test.js';
if (!all.includes(isolated)) {
  console.error(`missing isolated test: ${isolated}`);
  process.exit(1);
}
const run = (files) => spawnSync(process.execPath, ['--test', ...files], {
  cwd: path.resolve(__dirname, '..'),
  stdio: 'inherit',
  env: process.env,
});

console.log(`[test-stable] isolated timing-sensitive phase: ${isolated}`);
const first = run([path.join(testsDir, isolated)]);
if (first.status !== 0) process.exit(first.status ?? 1);

const rest = all.filter((name) => name !== isolated).map((name) => path.join(testsDir, name));
console.log(`[test-stable] parallel phase: ${rest.length} files`);
const second = run(rest);
process.exit(second.status ?? 1);
