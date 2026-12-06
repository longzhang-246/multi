import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { AutonomousOrchestrator } from '../src/core/orchestrator';
import { StateStore } from '../src/core/store';
import { tempDir } from './helpers';

function git(root: string, args: string[]): string {
  return execFileSync('git', ['-C', root, ...args], { encoding: 'utf8', windowsHide: true }).trim();
}

test('R23：真实 Orchestrator.resume() 初始化审计并清理', async () => {
  const dir = tempDir();
  const projectRoot = path.join(dir, 'project');
  fs.cpSync(path.join(process.cwd(), 'test-projects', 'autonomous-calc'), projectRoot, { recursive: true });
  git(projectRoot, ['init', '-q', '-b', 'main']);
  git(projectRoot, ['config', 'user.name', 'Resume Test']);
  git(projectRoot, ['config', 'user.email', 'resume@local']);
  git(projectRoot, ['add', '-A']);
  git(projectRoot, ['commit', '-q', '-m', 'fixture']);
  const store = new StateStore(path.join(dir, 'data'));
  store.load();
  const project = store.createProject({ name: 'Resume', rootPath: projectRoot, baseBranch: 'main' });
  const orchestrator = new AutonomousOrchestrator(store, {
    baseDir: dir, plannerMode: 'rules', reviewerMode: 'deterministic', providerOverride: 'scripted',
    requireRealProvider: false, allowScriptedForTests: true,
  });
  const report = await orchestrator.resume(project.id, 'resume existing tasks');
  assert.equal(report.plannerMode, 'recovery');
  assert.ok(fs.existsSync(path.join(dir, 'runs', 'projects', project.id, 'events.jsonl')));
  assert.ok(fs.readdirSync(path.join(dir, 'runs', 'sessions', project.id)).some((file) => file.startsWith('session-') && file.endsWith('.jsonl')));
  assert.equal((store as unknown as { statusGuard?: unknown }).statusGuard, undefined);
  fs.rmSync(dir, { recursive: true, force: true });
});
