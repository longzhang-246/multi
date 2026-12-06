'use strict';

const { spawn } = require('node:child_process');

const child = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 500)'], {
  stdio: 'ignore',
  windowsHide: true,
});
console.log(`CHILD=${child.pid}`);
setTimeout(() => process.exit(0), 700);
