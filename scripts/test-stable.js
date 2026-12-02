#!/usr/bin/env node
/*
 * Keep process-global/timing-sensitive tests out of the overloaded parallel
 * phase. Their assertions are unchanged; the rest run at full parallel
 * concurrency. Multi3 tests run serially because they open temporary servers
 * and databases.
 */
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const testsDir = path.resolve(__dirname, '..', 'dist', 'tests');
const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
  const full = path.join(dir, entry.name);
  return entry.isDirectory() ? walk(full) : [full];
});
const all = walk(testsDir)
  .filter((file) => file.endsWith('.test.js'))
  .map((file) => path.relative(testsDir, file))
  .sort();
const multi3 = all.filter((name) => name.startsWith('multi3' + path.sep));
const isolated = ['orchestration-service.test.js', 'project-workspace-http.test.js', 'plan-validator.test.js',
  'control-ipc-r9.test.js', 'control-ipc-r11.test.js', 'jobkeeper.test.js', 'ui05-settings.test.js'];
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

for (const name of multi3) {
  console.log(`[test-stable] multi3 serial phase: ${name}`);
  const result = spawnSync(process.execPath, [path.join(testsDir, name)], {
    cwd: path.resolve(__dirname, '..'), stdio: 'inherit', env: process.env,
  });
  if (result.status !== 0) process.exit(result.status ?? 1);
}

const rest = all.filter((name) => !isolated.includes(name) && !multi3.includes(name)).map((name) => path.join(testsDir, name));
console.log(`[test-stable] parallel phase: ${rest.length} files`);
const second = run(rest);
process.exit(second.status ?? 1);
