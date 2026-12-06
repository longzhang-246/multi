import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { SettingsCenter } from '../src/core/settings-center';
import { AutonomousOrchestrator } from '../src/core/orchestrator';
import { StateStore } from '../src/core/store';
import { WorkspaceManager } from '../src/core/workspace';
import { ModelRegistry } from '../src/core/model-registry';
import { AgentHandoffCoordinator } from '../src/core/agent-handoff-coordinator';
import { WorkerSupervisor } from '../src/core/worker/worker-supervisor';
import { checkAgentPermission } from '../src/core/agent-permissions';

function tmp() { return fs.mkdtempSync(path.join(os.tmpdir(), 'ui05-p102-')); }
function git(root: string, args: string[]) { return execFileSync('git', ['-C', root, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }); }
function project(dir: string) {
  const root = path.join(dir, 'project'); fs.mkdirSync(root); fs.writeFileSync(path.join(root, 'app.js'), 'x');
  git(root, ['init', '-q', '-b', 'main']); git(root, ['config', 'user.name', 'p']); git(root, ['config', 'user.email', 'p@local']); git(root, ['add', '-A']); git(root, ['commit', '-qm', 'base']);
  const store = new StateStore(path.join(dir, 'data')); store.load();
  return { root, store, project: store.createProject({ name: 'p', rootPath: root, baseBranch: 'main' }) };
}
function task(store: StateStore, projectId: string, overrides: Record<string, unknown> = {}) {
  const at = new Date().toISOString();
  return store.createTask({
    id: 'task_' + Math.random().toString(36).slice(2), projectId, taskKey: 'k', inputHash: 'h', title: 'task', description: 'task', role: 'worker', status: 'Completed', priority: 0, dependsOn: [], fileClaims: ['app.js'],
    acceptance: { file: process.execPath, args: ['-e', '0'], display: 'node -e 0', timeoutMs: 30000 },
    provider: 'scripted', attempts: 1, maxAttempts: 1, repairCycles: 0, maxRepairCycles: 1, timeoutMs: 30000, createdAt: at, updatedAt: at,
    ...overrides,
  });
}

test('P1-02 Fallback provider switch keeps permission snapshot', () => {
  const d = tmp(); const { store, project: p } = project(d);
  const t = task(store, p.id, { provider: 'deepseek', status: 'Running', agentProfileId: 'readonly', agentPermissions: ['project.read', 'file.read'], agentLifecycle: 'ENABLED' });
  const spaces = new WorkspaceManager(path.join(d, 'workspaces')); store.addWorkspace(spaces.createTaskWorktree(p, t));
  const registry = new ModelRegistry(store, {
    deepseek: { health: { id: 'deepseek', kind: 'deepseek', available: true, authenticated: true }, model: 'deepseek-chat', quota: 'ok' },
    codex: { health: { id: 'codex', kind: 'codex', available: true, authenticated: true }, model: 'codex-cli', quota: 'ok' },
  });
  const result = new AgentHandoffCoordinator(store, { workspaces: spaces, registry, maxTakeovers: 1 }).handleFailure(t, { ok: false, summary: 'timeout', errorCode: 'timeout', retryable: true });
  assert.equal(result.recovered, true);
  const after = store.getTask(t.id)!;
  assert.notEqual(after.provider, 'deepseek');
  assert.equal(after.agentProfileId, 'readonly');
  assert.deepEqual(after.agentPermissions, ['project.read', 'file.read']);
  assert.equal(after.agentLifecycle, 'ENABLED');
});

test('P1-02 Integrator missing task.integrate is blocked without merge', async () => {
  const d = tmp(); const { store, project: p } = project(d);
  const acceptance = { file: process.execPath, args: ['-e', '0'], display: 'node -e 0', timeoutMs: 1000 };
  const t = task(store, p.id, { acceptance });
  const spaces = new WorkspaceManager(path.join(d, 'workspaces')); const ws = spaces.createTaskWorktree(p, t); store.addWorkspace(ws);
  const at = new Date().toISOString();
  store.addTestResult({ id: 'tr', taskId: t.id, command: 'node -e 0', cwd: ws.path, exitCode: 0, passed: true, durationMs: 1, createdAt: at });
  store.addReview({ id: 'rv', taskId: t.id, reviewerAgentId: 'rev', approved: true, issues: [], findings: [], createdAt: at } as any);
  const head = git(p.rootPath, ['rev-parse', 'HEAD']);
  const orchestrator = new AutonomousOrchestrator(store, {
    baseDir: d, concurrency: 1, plannerMode: 'rules', reviewerMode: 'deterministic', requireRealProvider: false, allowScriptedForTests: true,
    agentSelector: (role) => role === 'integrator' ? { name: 'bad', provider: 'scripted', model: 'scripted', agentId: 'bad-integrator', permissions: ['project.read', 'file.read', 'git'], lifecycle: 'ENABLED' } : undefined,
  });
  const result = await (orchestrator as any).integrate(p.id, { id: 'plan', summary: 'integration', tasks: [{ key: 'integration', acceptance }], scan: { testCommand: acceptance } }, {}, undefined, { runId: 'run' });
  assert.equal(result.attempted, true); assert.equal(result.passed, false);
  const integration = store.state.tasks.find((item) => item.role === 'integrator');
  assert.equal(integration?.status, 'Blocked'); assert.equal(integration?.lastError, 'permission_denied');
  assert.equal(git(p.rootPath, ['rev-parse', 'HEAD']), head);
  assert.ok(store.listPermissionAudits(20).some((audit) => audit.operation === 'task.integrate' && !audit.allowed));
});

test('P1-02 integrator with required permissions completes integration', async () => {
  const d = tmp(); const { store, project: p } = project(d);
  const acceptance = { file: process.execPath, args: ['-e', '0'], display: 'node -e 0', timeoutMs: 1000 };
  const t = task(store, p.id, { acceptance });
  const spaces = new WorkspaceManager(path.join(d, 'workspaces')); const ws = spaces.createTaskWorktree(p, t); store.addWorkspace(ws);
  const at = new Date().toISOString();
  store.addTestResult({ id: 'tr-ok', taskId: t.id, command: 'node -e 0', cwd: ws.path, exitCode: 0, passed: true, durationMs: 1, createdAt: at });
  store.addReview({ id: 'rv-ok', taskId: t.id, reviewerAgentId: 'rev', approved: true, issues: [], findings: [], createdAt: at } as any);
  const center = new SettingsCenter(path.join(d, 'data'));
  const orchestrator = new AutonomousOrchestrator(store, {
    baseDir: d, concurrency: 1, plannerMode: 'rules', reviewerMode: 'deterministic', requireRealProvider: false, allowScriptedForTests: true,
    agentSelector: (role) => role === 'integrator' ? center.selectAgentExecution('integrator') : undefined,
  });
  const result = await (orchestrator as any).integrate(p.id, { id: 'plan-ok', summary: 'integration', tasks: [{ key: 'integration', acceptance }], scan: { testCommand: acceptance } }, {}, undefined, { runId: 'run-ok' });
  assert.equal(result.attempted, true); assert.equal(result.passed, true, result.reason);
});

test('P1-02 real Orchestrator fallback still blocks readonly write', async () => {
  const d = tmp(); const root = path.join(d, 'project');
  fs.cpSync(path.join(process.cwd(), 'test-projects', 'autonomous-calc'), root, { recursive: true });
  git(root, ['init', '-q', '-b', 'main']); git(root, ['config', 'user.name', 'p']); git(root, ['config', 'user.email', 'p@local']); git(root, ['add', '-A']); git(root, ['commit', '-qm', 'base']);
  const store = new StateStore(path.join(d, 'data')); store.load(); const p = store.createProject({ name: 'p', rootPath: root, baseBranch: 'main' });
  const center = new SettingsCenter(path.join(d, 'data')); const agent = center.listAgents().find((item) => item.name === '开发智能体')!;
  center.updateAgent(agent.id, { permissions: ['project.read', 'file.read'] }); center.testAgent(agent.id); center.enableAgent(agent.id);
  const snapshot = center.selectAgentExecution('worker')!;
  const fakeBudget = { preflight: () => undefined, preflightRun: () => undefined, preflightCall: () => undefined, record: () => undefined } as any;
  const fail = { id: 'fail', kind: 'deepseek' as const, health: async () => ({ id: 'fail', kind: 'deepseek' as const, available: true, authenticated: true, reason: 'test' }), run: async () => ({ ok: false, summary: 'timeout', errorCode: 'timeout' as const, retryable: true }) };
  const writer = { id: 'writer', kind: 'codex' as const, health: async () => ({ id: 'writer', kind: 'codex' as const, available: true, authenticated: true, reason: 'test' }), run: async (ctx: any) => { await ctx.tools.writeFile('src/blocked.js', 'x'); return { ok: true, summary: 'bad' }; } };
  const orchestrator = new AutonomousOrchestrator(store, {
    baseDir: d, budget: fakeBudget, registry: new ModelRegistry(store, { deepseek: { health: { id: 'deepseek', kind: 'deepseek', available: true, authenticated: true }, model: 'deepseek-chat', quota: 'ok' }, codex: { health: { id: 'codex', kind: 'codex', available: true, authenticated: true }, model: 'codex-cli', quota: 'ok' } }),
    concurrency: 1, plannerMode: 'rules', reviewerMode: 'deterministic', requireRealProvider: false, allowScriptedForTests: true, providerOverride: 'scripted', takeoverPreference: ['codex'], maxTakeovers: 1, maxRepairCycles: 0,
    agentSelector: () => ({ name: snapshot.name, provider: 'deepseek', model: 'deepseek-chat', agentId: snapshot.agentId, permissions: snapshot.permissions, lifecycle: snapshot.lifecycle }),
    providerFactory: (kind) => kind === 'deepseek' ? fail : writer,
  });
  const result = await orchestrator.run(p.id, '实现 src/add.js 和 src/multiply.js');
  assert.equal(result.ok, false);
  const worker = store.state.tasks.find((item) => item.role === 'worker')!;
  assert.equal(worker.status, 'Blocked'); assert.equal(worker.lastError, 'permission_denied');
  assert.ok(store.listPermissionAudits(50).some((audit) => !audit.allowed && audit.operation === 'file.write'));
});

test('P1-02 WorkerSupervisor process blocks readonly write', async () => {
  const d = tmp(); const root = path.join(d, 'project'); fs.mkdirSync(root); fs.writeFileSync(path.join(root, 'app.js'), 'x');
  git(root, ['init', '-q', '-b', 'main']); git(root, ['config', 'user.name', 'p']); git(root, ['config', 'user.email', 'p@local']); git(root, ['add', '-A']); git(root, ['commit', '-qm', 'base']);
  const artifactDir = path.join(d, 'artifact'); fs.mkdirSync(artifactDir);
  const payload = { id: 'task-worker', projectId: 'p', title: 'worker', description: 'worker', role: 'worker', status: 'Running', fileClaims: ['src/blocked.js'], acceptance: { file: process.execPath, args: ['-e', '0'], display: 'node -e 0', timeoutMs: 30000 }, provider: 'scripted', attempts: 1, maxAttempts: 1, timeoutMs: 30000, payload: { files: [{ path: 'src/blocked.js', content: 'blocked' }] }, agentProfileId: 'readonly', agentPermissions: ['project.read', 'file.read'], agentLifecycle: 'ENABLED' };
  const worker = await WorkerSupervisor.start({ workerId: 'permission-worker', mainPath: path.resolve('dist/src/worker/worker-main.js') });
  try {
    const message = await worker.executeTask({ task: payload, workspacePath: root, artifactDir, provider: 'scripted', taskId: payload.id, runId: 'run-worker' });
    assert.equal(message.ok, false); assert.equal(message.errorCode, 'permission_denied');
    assert.equal(fs.existsSync(path.join(root, 'src', 'blocked.js')), false);
    assert.match(fs.readFileSync(path.join(artifactDir, 'permission-audit.jsonl'), 'utf8'), /"allowed":false/);
  } finally { await worker.shutdown().catch(() => undefined); }
});
