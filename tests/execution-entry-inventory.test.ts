import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

/**
 * Every production subprocess entry must be classified. Adding a new
 * spawn/execFile/runProcess site without updating this registry fails the
 * release gate instead of silently creating a fourth execution path.
 *
 * CONTROLLED_TOOL  bounded internal tool (git/DPAPI/launcher/diagnostics)
 * ISOLATED_NODE    code path that only runs inside an execution node copy
 * DENIED           explicit fail-closed or best-effort bounded control path
 * TEST_ONLY        never included; tests are not scanned
 */
const ENTRY_CLASSIFICATION: Record<string, 'CONTROLLED_TOOL' | 'ISOLATED_NODE' | 'DENIED'> = {
  'src/core/multi3/git.ts': 'CONTROLLED_TOOL',
  'src/core/multi3/plugin-resources.ts': 'CONTROLLED_TOOL',
  'src/core/multi3/plugin-tests.ts': 'CONTROLLED_TOOL',
  'src/core/multi3/project-modes.ts': 'CONTROLLED_TOOL',
  'src/core/multi3/runner-delivery.ts': 'CONTROLLED_TOOL',
  'src/core/multi3/secret-store.ts': 'CONTROLLED_TOOL',
  'src/core/multi3/worker-manager.ts': 'DENIED',
  'src/core/security/elevation.ts': 'CONTROLLED_TOOL',
  'src/core/supervisor/job-keeper.ts': 'CONTROLLED_TOOL',
  'src/core/visual/terminal.ts': 'DENIED',
  'src/core/worker/worker-supervisor.ts': 'CONTROLLED_TOOL',
  'src/core/agent-runtime.ts': 'DENIED',
  'src/core/codex-reviewer.ts': 'DENIED',
  'src/core/demo.ts': 'CONTROLLED_TOOL',
  'src/core/doctor.ts': 'CONTROLLED_TOOL',
  'src/core/exec.ts': 'DENIED',
  'src/core/log-consistency.ts': 'CONTROLLED_TOOL',
  'src/core/orchestrator.ts': 'CONTROLLED_TOOL',
  'src/core/planner.ts': 'CONTROLLED_TOOL',
  'src/core/review-evidence-collector.ts': 'CONTROLLED_TOOL',
  'src/core/review-evidence-resolver.ts': 'CONTROLLED_TOOL',
  'src/core/settings-center.ts': 'CONTROLLED_TOOL',
  'src/core/test-runner.ts': 'DENIED',
  'src/core/workspace.ts': 'CONTROLLED_TOOL',
  'src/worker/process-lock.ts': 'CONTROLLED_TOOL',
  'src/worker/codex-fixture-runner.ts': 'ISOLATED_NODE',
  'src/worker/observed-agent.ts': 'ISOLATED_NODE',
  'src/worker/worker-main.ts': 'DENIED',
  'src/management.ts': 'CONTROLLED_TOOL',
  'src/server.ts': 'CONTROLLED_TOOL',
  'src/core/multi3/auto-runner.ts': 'DENIED',
  'src/core/workbuddy-gateway.ts': 'DENIED',
};

function walk(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    return entry.isDirectory() ? walk(full) : [full];
  });
}

test('all production subprocess entries are classified and host execution stays fail-closed', () => {
  const root = path.resolve('.');
  const pattern = /\b(?:spawn|spawnSync|execFile|execFileSync|runProcess|fork)\s*\(/;
  const found: string[] = [];
  for (const file of walk(path.join(root, 'src'))) {
    if (!file.endsWith('.ts')) continue;
    const relative = path.relative(root, file).replaceAll('\\', '/');
    const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/);
    if (lines.some((line) => pattern.test(line) && !line.trim().startsWith('//'))) found.push(relative);
  }
  const unknown = found.filter((file) => !ENTRY_CLASSIFICATION[file]);
  assert.deepEqual(unknown, [], 'unclassified production subprocess entry: ' + unknown.join(', '));
  assert.ok(found.includes('src/core/exec.ts'));
  assert.ok(found.includes('src/worker/codex-fixture-runner.ts'));

  const exec = fs.readFileSync(path.join(root, 'src/core/exec.ts'), 'utf8');
  assert.match(exec, /return \{exitCode:126/);
  const policy = fs.readFileSync(path.join(root, 'src/core/external-execution-policy.ts'), 'utf8');
  assert.match(policy, /throw new Error\(HOST_EXECUTION_DENIED\)/);
  const main = fs.readFileSync(path.join(root, 'src/worker/worker-main.ts'), 'utf8');
  assert.match(main, /assertLegacyExternalExecution\(dataDir\)/);
});
