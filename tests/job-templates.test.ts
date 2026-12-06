import test from 'node:test';
import assert from 'node:assert/strict';
import { JOB_TEMPLATES, resolveJobTemplate } from '../src/core/multi3/job-templates';

test('job templates use fixed allowlisted tools and bounded paths', () => {
  const allowed = new Set(['node.exe', 'npm.cmd', 'pyinstaller.exe']);
  for (const template of Object.values(JOB_TEMPLATES)) {
    assert.ok(allowed.has(template.executable), template.id);
    assert.equal(template.args.includes('&&'), false);
    assert.ok(template.allowedPaths.length > 0);
    assert.ok(template.timeoutMs >= 100 && template.timeoutMs <= 1_800_000);
  }
  const resolved = resolveJobTemplate('npm-test', { allowedPaths: ['coverage'], timeoutMs: 120000 });
  assert.equal(resolved.executable, 'npm.cmd');
  assert.deepEqual(resolved.args, ['test']);
  assert.deepEqual(resolved.allowedPaths, ['coverage']);
  assert.equal(resolved.timeoutMs, 120000);
  assert.throws(() => resolveJobTemplate('unknown'), /WORKER_JOB_TEMPLATE_UNKNOWN/);
});
