#!/usr/bin/env node
/*
 * Multi 3.0 release gate.
 *
 * Scope decision (2026-12-06): the legacy host-execution suite is retained in
 * the repository but excluded from the release gate. Its 32 failures require
 * host process/ConPTY/Visual execution that is intentionally disabled until a
 * Worker isolation executor replaces it. This script only runs tests that are
 * compatible with the fail-closed security model.
 */
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const root = path.resolve(__dirname, '..');
const tests = path.join(root, 'dist', 'tests');
const multi3Dir = path.join(tests, 'multi3');
const selected = [
  'orchestration-service.test.js',
  'plan-validator.test.js',
  'public-skills.test.js',
  'public-skills-http.test.js',
  'role-catalog.test.js',
  'execution-entry-inventory.test.js',
  'jobkeeper.test.js',
  'worker-api-nodes.test.js',
  'worker-codex-failure.test.js',
  'worker-node-agent.test.js',
  'worker-job-runner.test.js',
  'worker-job-runner-e2e.test.js',
  'worker-job-cancel-e2e.test.js',
  'worker-job-dispatch.test.js',
  'job-templates.test.js',
  'execution-boundary-policy.test.js',
  'chat-policy.test.js',
  'brain-model-independence.test.js',
  'agent-lifecycle.test.js',
  'node-process-lock.test.js',
  'job-keeper.test.js',
  'secret-store.test.js',
  'elevation-boundary.test.js',
  'server-lifecycle.test.js',
  'agent-exam-failure.test.js',
  'delivery-evidence-gate.test.js',
  'requirement-freeze-gate.test.js',
  'requirement-change-approval.test.js',
  'scheduler.test.js',
  'multi3/project-worktree-plugin.test.js',
  'worker-job-dispatch-e2e.test.js',
  'worker-job-build-e2e.test.js',
  'worker-job-test-run-e2e.test.js',
  'worker-job-node-e2e.test.js',
  'worker-job-resume-e2e.test.js',
  'worker-dispatch-authorization.test.js',
  'worker-copy-only.test.js',
  'worker-snapshot-transfer.test.js',
  'worker-task-journal.test.js',
  'worker-control-lifecycle.test.js',
  'ui05-settings.test.js',
  'terminal-execution-boundary.test.js',
  'terminal-http-boundary.test.js',
  'execution-node-registry.test.js',
  'artifact-preview.test.js',
  'preview-media.test.js',
];

const files = [];
if (fs.existsSync(multi3Dir)) {
  for (const name of fs.readdirSync(multi3Dir).filter((item) => item.endsWith('.test.js')).sort()) {
    files.push(path.join(multi3Dir, name));
  }
}
for (const name of selected) {
  const file = path.join(tests, name);
  if (!fs.existsSync(file)) {
    console.error(`[release] missing required test: ${name}`);
    process.exit(2);
  }
  files.push(file);
}

let failed = 0;
const results = [];
for (const file of files) {
  const relative = path.relative(root, file).replaceAll('\\', '/');
  const started = Date.now();
  const result = spawnSync(process.execPath, [file], { cwd: root, stdio: 'inherit', env: process.env });
  const status = result.status ?? 1;
  const durationMs = Date.now() - started;
  results.push({ file: relative, status, durationMs });
  console.log(`[release] ${status === 0 ? 'PASS' : 'FAIL'} ${relative} (${durationMs}ms)`);
  if (status !== 0) failed += 1;
}

const summary = {
  scope: 'release-gate-security-compatible',
  files: files.length,
  pass: files.length - failed,
  fail: failed,
  excludedLegacy: 32,
  results,
};
fs.mkdirSync(path.join(root, 'docs'), { recursive: true });
fs.writeFileSync(path.join(root, 'docs', 'RELEASE_TEST_RESULTS.json'), JSON.stringify(summary, null, 2) + '\n');
console.log(`[release] files=${files.length} pass=${files.length - failed} fail=${failed}`);
process.exit(failed ? 1 : 0);
