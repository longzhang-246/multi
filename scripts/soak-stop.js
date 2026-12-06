'use strict';
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(process.argv[2] || fs.readFileSync(path.join(process.cwd(), 'runs', 'soak-latest.txt'), 'utf8').trim());
fs.writeFileSync(path.join(root, 'STOP'), new Date().toISOString());
const pidFile = path.join(process.cwd(), 'runs', 'soak.pid');
if (fs.existsSync(pidFile)) {
  const pid = Number(fs.readFileSync(pidFile, 'utf8'));
  try { process.kill(pid, 'SIGTERM'); } catch { /* already exited */ }
  console.log(`stop requested for ${pid}; status=${root}/status.json`);
} else {
  console.log(`stop file written: ${root}/STOP`);
}
