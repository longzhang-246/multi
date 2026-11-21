'use strict';
const path = require('node:path');
const { OrchestrationLease } = require(path.join(__dirname, '..', 'dist', 'src', 'core', 'orchestration-lease'));
const [runsDir, projectId, orchestrationId, runId, holdMs] = process.argv.slice(2);
try {
  const lease = OrchestrationLease.acquire(runsDir, projectId, orchestrationId, runId);
  console.log(JSON.stringify({ ok: true, runId }));
  setTimeout(() => { lease.release(); process.exit(0); }, Number(holdMs || 500));
} catch (error) {
  console.log(JSON.stringify({ ok: false, error: String(error) }));
  process.exit(2);
}
