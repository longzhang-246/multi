'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');

const root = process.cwd();
const duration = process.argv[2] || '7200';
const interval = process.argv[3] || '60';
const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const out = path.join(root, 'runs', `soak-${stamp}.out.log`);
const err = path.join(root, 'runs', `soak-${stamp}.err.log`);
fs.mkdirSync(path.join(root, 'runs'), { recursive: true });
const fdOut = fs.openSync(out, 'a');
const fdErr = fs.openSync(err, 'a');
const child = spawn(process.execPath, [
  path.join(root, 'scripts', 'soak-runner.js'),
  '--duration', duration,
  '--interval', interval,
  '--root', path.join(root, 'runs', `soak-${stamp}`),
], {
  cwd: root,
  detached: true,
  windowsHide: true,
  stdio: ['ignore', fdOut, fdErr],
});
child.unref();
fs.writeFileSync(path.join(root, 'runs', 'soak.pid'), String(child.pid));
console.log(JSON.stringify({ pid: child.pid, out, err, duration: Number(duration), interval: Number(interval) }));
