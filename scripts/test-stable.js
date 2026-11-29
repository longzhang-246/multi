#!/usr/bin/env node
/*
 * Keep process-global/timing-sensitive tests out of the overloaded parallel
 * phase. Their assertions are unchanged; the rest run at full parallel
 * concurrency. This prevents env/temp-Git races between test files.
 */
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const testsDir = path.resolve(__dirname, '..', 'dist', 'tests');
const all = fs.readdirSync(testsDir)
  .filter((name) => name.endsWith('.test.js'))
  .sort();
const isolated = ['orchestration-service.test.js', 'project-workspace-http.test.js', 'plan-validator.test.js',
  'control-ipc-r9.test.js', 'control-ipc-r11.test.js'];
for (const file of isolated) {
  if (!all.includes(file)) {
    console.error(`missing isolated test: ${file}`);
    process.exit(1);
  }
}
const run = (files) => spawnSync(process.execPath, ['--test', ...files], {
  cwd: path.resolve(__dirname, '..'),
  stdio: 'inherit',
  env: process.env,
});

for (const file of isolated) {
  console.log(`[test-stable] isolated timing-sensitive phase: ${file}`);
  const result = run([path.join(testsDir, file)]);
  if (result.status !== 0) process.exit(result.status ?? 1);
}

const rest = all.filter((name) => !isolated.includes(name)).map((name) => path.join(testsDir, name));
console.log(`[test-stable] parallel phase: ${rest.length} files`);
const second = run(rest);
process.exit(second.status ?? 1);
