'use strict';
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(process.argv[2] || fs.readFileSync(path.join(process.cwd(), 'runs', 'soak-latest.txt'), 'utf8').trim());
const status = JSON.parse(fs.readFileSync(path.join(root, 'status.json'), 'utf8'));
const metrics = fs.existsSync(path.join(root, 'metrics.jsonl')) ? fs.readFileSync(path.join(root, 'metrics.jsonl'), 'utf8').trim().split(/\r?\n/).filter(Boolean) : [];
let alive = false;
try { process.kill(status.pid, 0); alive = true; } catch { /* not running */ }
console.log(JSON.stringify({ ...status, pidAlive: alive, metricSamples: metrics.length, root }, null, 2));
