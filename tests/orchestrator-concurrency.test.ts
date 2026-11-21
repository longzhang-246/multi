import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { AutonomousOrchestrator } from '../src/core/orchestrator';
import { StateStore } from '../src/core/store';
import { tempDir } from './helpers';

function emptyProject(dir: string, name: string): string {
  const root = path.join(dir, name);
  fs.mkdirSync(root, { recursive: true });
  fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ name, scripts: { test: 'node -e "process.exit(0)"' } }), 'utf8');
  execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: root });
  execFileSync('git', ['config', 'user.name', 'R25'], { cwd: root });
  execFileSync('git', ['config', 'user.email', 'r25@local'], { cwd: root });
  execFileSync('git', ['add', '-A'], { cwd: root });
  execFileSync('git', ['commit', '-q', '-m', 'empty'], { cwd: root });
  return root;
}

function orchestrator(store: StateStore, dir: string, orchestrationId: string): AutonomousOrchestrator {
  return new AutonomousOrchestrator(store, {
    baseDir: dir, plannerMode: 'rules', reviewerMode: 'deterministic', providerOverride: 'scripted',
    requireRealProvider: false, allowScriptedForTests: true, orchestrationId,
  });
}

test('R25：同实例并发 run 被拒绝，不串审计', async () => {
  const dir = tempDir();
  const store = new StateStore(path.join(dir, 'data'));
  store.load();
  const project = store.createProject({ name: 'P', rootPath: emptyProject(dir, 'p'), baseBranch: 'main' });
  const orch = orchestrator(store, dir, 'r-one');
  const first = orch.run(project.id, 'one');
  const second = orch.run(project.id, 'two');
  await assert.rejects(second, /not reentrant/);
  await first;
  assert.equal(store.listenerCount('event'), 0);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('R25：Store Guard 按 orchestrationId 隔离', () => {
  const dir = tempDir();
  const store = new StateStore(path.join(dir, 'data'));
  store.load();
  const project = store.createProject({ name: 'P', rootPath: path.join(dir, 'p'), baseBranch: 'main' });
  const makeTask = (id: string, orchestrationId: string): void => {
    store.createTask({ id, projectId: project.id, taskKey: id, inputHash: id, title: id, description: '', status: 'Running', provider: 'scripted', role: 'worker', priority: 1, dependsOn: [], fileClaims: [], attempts: 1, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), orchestrationId } as never);
    store.setTaskStatus(id, 'Review');
  };
  makeTask('a', 'run-a');
  makeTask('b', 'run-b');
  const calls: string[] = [];
  const offA = store.registerStatusGuard('run-a', () => calls.push('a'));
  store.registerStatusGuard('run-b', () => calls.push('b'));
  store.setTaskStatus('a', 'Completed');
  store.setTaskStatus('b', 'Completed');
  assert.deepEqual(calls, ['a', 'b']);
  offA();
  fs.rmSync(dir, { recursive: true, force: true });
});

test('R25：不同项目并发的 Session 不互相污染', async () => {
  const dir = tempDir();
  const store = new StateStore(path.join(dir, 'data'));
  store.load();
  const a = store.createProject({ name: 'A', rootPath: emptyProject(dir, 'a'), baseBranch: 'main' });
  const b = store.createProject({ name: 'B', rootPath: emptyProject(dir, 'b'), baseBranch: 'main' });
  await Promise.all([
    orchestrator(store, dir, 'run-a').run(a.id, 'a'),
    orchestrator(store, dir, 'run-b').run(b.id, 'b'),
  ]);
  for (const project of [a, b]) {
    const sessionDir = path.join(dir, 'runs', 'sessions', project.id);
    const files = fs.readdirSync(sessionDir).filter((file) => file.endsWith('.jsonl'));
    assert.equal(files.length, 1);
    const text = fs.readFileSync(path.join(sessionDir, files[0]), 'utf8');
    const lines = text.trim().split('\n').filter(Boolean).map((line) => JSON.parse(line));
    assert.ok(lines.every((event) => !event.projectId || event.projectId === project.id), 'cross project event leaked');
  }
  fs.rmSync(dir, { recursive: true, force: true });
});

test('R25：同项目两个 Run 的 Session 按 runId 隔离', async () => {
  const dir = tempDir();
  const store = new StateStore(path.join(dir, 'data'));
  store.load();
  const project = store.createProject({ name: 'P', rootPath: emptyProject(dir, 'same'), baseBranch: 'main' });
  await Promise.all([
    orchestrator(store, dir, 'run-one').run(project.id, 'one'),
    orchestrator(store, dir, 'run-two').run(project.id, 'two'),
  ]);
  const sessionDir = path.join(dir, 'runs', 'sessions', project.id);
  const files = fs.readdirSync(sessionDir).filter((file) => file.endsWith('.jsonl'));
  assert.equal(files.length, 2);
  for (const file of files) {
    const lines = fs.readFileSync(path.join(sessionDir, file), 'utf8').trim().split('\n').filter(Boolean).map((line) => JSON.parse(line));
    const runIds = new Set(lines.map((event) => event.runId).filter(Boolean));
    assert.equal(runIds.size <= 1, true, `session ${file} contains multiple runs`);
  }
  fs.rmSync(dir, { recursive: true, force: true });
});

test('R26：无 orchestrationId 的终态任务拒绝使用其他 Run Guard', () => {
  const dir = tempDir();
  const store = new StateStore(path.join(dir, 'data'));
  store.load();
  const project = store.createProject({ name: 'P', rootPath: path.join(dir, 'p'), baseBranch: 'main' });
  store.createTask({ id: 't', projectId: project.id, taskKey: 't', inputHash: 't', title: 't', description: '', status: 'Running', provider: 'scripted', role: 'worker', priority: 1, dependsOn: [], fileClaims: [], attempts: 1, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() } as never);
  store.setTaskStatus('t', 'Review');
  store.registerStatusGuard('run-a', () => undefined);
  assert.throws(() => store.setTaskStatus('t', 'Completed'), /no orchestrationId/);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('R26-2：同一 orchestration 两个真实进程租约只有一个成功', async () => {
  const dir = tempDir();
  const { spawn } = await import('node:child_process');
  const run = (id: string): Promise<string> => new Promise((resolve) => {
    const child = spawn(process.execPath, [path.join(process.cwd(), 'scripts', 'lease-probe.js'), dir, 'p', 'orch', id, '6000'], { stdio: ['ignore', 'pipe', 'ignore'] });
    let out = '';
    child.stdout.on('data', (chunk) => { out += chunk.toString(); });
    child.on('exit', () => resolve(out));
  });
  const outputs = await Promise.all([run('r1'), run('r2')]);
  const parsed = outputs.filter(Boolean).map((text) => JSON.parse(text) as { ok: boolean });
  assert.equal(parsed.filter((item) => item.ok).length, 1);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('R26-3：A context close 不影响 B 的 listener/guard/session', () => {
  const dir = tempDir();
  const store = new StateStore(path.join(dir, 'data'));
  store.load();
  const project = store.createProject({ name: 'P', rootPath: path.join(dir, 'p'), baseBranch: 'main' });
  const orch = orchestrator(store, dir, 'orch-a');
  const a = (orch as any).createRunAuditContext(project.id, 'orch-a', 'run-a');
  const b = (orch as any).createRunAuditContext(project.id, 'orch-b', 'run-b');
  assert.equal(store.listenerCount('event'), 2);
  assert.equal((store as any).statusGuards.size, 2);
  (orch as any).closeRunAuditContext(a);
  assert.equal(store.listenerCount('event'), 1);
  assert.equal((store as any).statusGuards.size, 1);
  b.sessionLog.append({ eventId: 'b-event', projectId: project.id, orchestrationId: 'orch-b', runId: 'run-b', type: 'probe' });
  (orch as any).closeRunAuditContext(b);
  assert.equal(store.listenerCount('event'), 0);
  assert.equal((store as any).statusGuards.size, 0);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('R26-3C：A 清理失败 DEGRADED，B 的 listener/guard/session 不受影响', () => {
  const dir = tempDir();
  const store = new StateStore(path.join(dir, 'data'));
  store.load();
  const project = store.createProject({ name: 'P', rootPath: path.join(dir, 'p'), baseBranch: 'main' });
  const orch = orchestrator(store, dir, 'orch-a');
  const a = (orch as any).createRunAuditContext(project.id, 'orch-a', 'run-a');
  const b = (orch as any).createRunAuditContext(project.id, 'orch-b', 'run-b');
  a.sessionLog.close = () => { throw new Error('injected A close failure'); };
  assert.throws(() => (orch as any).closeRunAuditContext(a), /cleanup failed/);
  assert.equal(a.status, 'DEGRADED');
  assert.equal(store.listenerCount('event'), 1);
  assert.equal((store as any).statusGuards.size, 1);
  b.sessionLog.append({ eventId: 'b-after-a-failure', projectId: project.id, orchestrationId: 'orch-b', runId: 'run-b', type: 'probe' });
  (orch as any).closeRunAuditContext(b);
  assert.equal(store.listenerCount('event'), 0);
  fs.rmSync(dir, { recursive: true, force: true });
});
