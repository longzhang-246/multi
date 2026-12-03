import { evidenceDir } from './test-evidence-dir';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { AutonomousOrchestrator } from '../src/core/orchestrator';
import { StateStore } from '../src/core/store';
import { tempDir } from './helpers';

function makeOrchestrator(dir: string): { store: StateStore; orchestrator: AutonomousOrchestrator } {
  const store = new StateStore(path.join(dir, 'data'));
  store.load();
  const orchestrator = new AutonomousOrchestrator(store, {
    baseDir: dir, plannerMode: 'rules', reviewerMode: 'deterministic', providerOverride: 'scripted',
    requireRealProvider: false, allowScriptedForTests: true,
  });
  return { store, orchestrator };
}

test('R24：非法 projectId 不创建日志资源、不残留 Guard/Listener', async () => {
  const dir = tempDir();
  const { store, orchestrator } = makeOrchestrator(dir);
  await assert.rejects(() => orchestrator.run('missing-project', 'x'), /项目不存在/);
  assert.equal(fs.existsSync(path.join(dir, 'runs', 'projects', 'missing-project')), false);
  assert.equal((store as unknown as { statusGuards?: Map<string, unknown> }).statusGuards?.size || 0, 0);
  assert.equal(store.listenerCount('event'), 0);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('R24：Session 初始化失败不残留 Guard/Listener', async () => {
  const dir = tempDir();
  const { store, orchestrator } = makeOrchestrator(dir);
  const project = store.createProject({ name: 'P', rootPath: path.join(dir, 'root'), baseBranch: 'main' });
  fs.mkdirSync(path.join(dir, 'runs', 'sessions'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'runs', 'sessions', project.id), 'blocked', 'utf8');
  await assert.rejects(() => orchestrator.run(project.id, 'x'), /production audit init failed/);
  assert.equal((store as unknown as { statusGuards?: Map<string, unknown> }).statusGuards?.size || 0, 0);
  assert.equal(store.listenerCount('event'), 0);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('R24：重复 finish 不重复写终态事件', () => {
  const dir = tempDir();
  const { store, orchestrator } = makeOrchestrator(dir);
  const project = store.createProject({ name: 'P', rootPath: path.join(dir, 'root'), baseBranch: 'main' });
  const audit = (orchestrator as any).createRunAuditContext(project.id, 'local', 'r-one');
  const report = { id: 'r-one', projectId: project.id, goal: 'x', startedAt: new Date().toISOString(), finishedAt: '', ok: false, realAi: false, providerHealth: {}, plannerMode: 'rules', reviewerMode: 'deterministic', scheduler: [], tasks: [], agents: [], reviews: [], handoffs: [], logPath: '' };
  const logDir = path.join(dir, 'runs', 'report');
  fs.mkdirSync(logDir, { recursive: true });
  (orchestrator as any).finish(report, logDir, audit);
  const count = () => store.readEvents().filter((event) => event.type === 'orchestrator_finished' && (event.data as { orchestrationId?: string }).orchestrationId === 'r-one').length;
  assert.equal(count(), 1);
  (orchestrator as any).finish(report, logDir, audit);
  assert.equal(count(), 1);
  assert.equal((store as unknown as { statusGuards?: Map<string, unknown> }).statusGuards?.size || 0, 0);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('R24：Session close 失败仍清理 Guard 并记录错误', () => {
  const dir = tempDir();
  const { store, orchestrator } = makeOrchestrator(dir);
  const project = store.createProject({ name: 'P', rootPath: path.join(dir, 'root'), baseBranch: 'main' });
  const audit = (orchestrator as any).createRunAuditContext(project.id, 'local', 'r-close');
  audit.sessionLog.close = () => { throw new Error('injected session close failure'); };
  const report = { id: 'r-close', projectId: project.id, goal: 'x', startedAt: new Date().toISOString(), finishedAt: '', ok: false, realAi: false, providerHealth: {}, plannerMode: 'rules', reviewerMode: 'deterministic', scheduler: [], tasks: [], agents: [], reviews: [], handoffs: [], logPath: '' };
  const logDir = path.join(dir, 'runs', 'report-close');
  fs.mkdirSync(logDir, { recursive: true });
  (orchestrator as any).finish(report, logDir, audit);
  assert.equal((store as unknown as { statusGuards?: Map<string, unknown> }).statusGuards?.size || 0, 0);
  assert.match(String(audit.closeErrors.join('; ')), /session close/);
  assert.ok(store.readEvents().some((event) => event.type === 'production_audit_close_failed'));
  fs.rmSync(dir, { recursive: true, force: true });
});

test('R24：连续 10 次真实 Run 不累积 listener/guard，Session 独立', async () => {
  const dir = tempDir();
  const projectRoot = path.join(dir, 'empty-project');
  fs.mkdirSync(projectRoot, { recursive: true });
  fs.writeFileSync(path.join(projectRoot, 'package.json'), JSON.stringify({ name: 'empty', scripts: { test: 'node -e "process.exit(0)"' } }), 'utf8');
  const { execFileSync } = await import('node:child_process');
  execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: projectRoot });
  execFileSync('git', ['config', 'user.name', 'R24'], { cwd: projectRoot });
  execFileSync('git', ['config', 'user.email', 'r24@local'], { cwd: projectRoot });
  execFileSync('git', ['add', '-A'], { cwd: projectRoot });
  execFileSync('git', ['commit', '-q', '-m', 'empty'], { cwd: projectRoot });
  const { store, orchestrator } = makeOrchestrator(dir);
  const project = store.createProject({ name: 'Empty', rootPath: projectRoot, baseBranch: 'main' });
  for (let i = 0; i < 10; i += 1) {
    await orchestrator.run(project.id, `run-${i}`);
    assert.equal(store.listenerCount('event'), 0, `listener leaked after run ${i}`);
    assert.equal((store as unknown as { statusGuard?: unknown }).statusGuard, undefined, `guard leaked after run ${i}`);
  }
  const sessionDir = path.join(dir, 'runs', 'sessions', project.id);
  const sessions = fs.readdirSync(sessionDir).filter((file) => file.endsWith('.jsonl'));
  assert.equal(sessions.length, 10);
  fs.mkdirSync(path.join(evidenceDir()), { recursive: true });
  fs.copyFileSync(path.join(dir, 'runs', 'projects', project.id, 'events.jsonl'), path.join(process.cwd(), 'docs', 'evidence', 'r24-lifecycle-events.jsonl'));
  fs.rmSync(dir, { recursive: true, force: true });
});
