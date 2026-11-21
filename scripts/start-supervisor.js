'use strict';

const { spawn } = require('node:child_process');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const child = spawn(process.execPath, [path.join(root, 'dist', 'src', 'supervisor-main.js')], {
  cwd: root,
  env: process.env,
  detached: true,
  stdio: 'ignore',
  windowsHide: true,
});
child.unref();
console.log(JSON.stringify({ launchedPid: child.pid }));
