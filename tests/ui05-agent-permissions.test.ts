import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { checkAgentPermission, safeWorkspacePath, PermissionDeniedError } from '../src/core/agent-permissions';
import { SettingsCenter } from '../src/core/settings-center';
import { AutonomousOrchestrator } from '../src/core/orchestrator';
import { StateStore } from '../src/core/store';
import { ReviewGate } from '../src/core/review';
import { WorkspaceManager } from '../src/core/workspace';
import { ContextManager } from '../src/core/context-manager';

function dir() { return fs.mkdtempSync(path.join(os.tmpdir(), 'ui05-perm-')); }
const base = { agentProfileId: 'agent-readonly', permissions: ['project.read', 'file.read'], lifecycle: 'ENABLED', taskId: 'task-1', runId: 'run-1', projectId: 'project-1' };

test('UI-05 P1-01 权限守卫：只读 Agent 可读、写入/删除/终端/网络默认拒绝', () => {
  assert.equal(checkAgentPermission({ ...base, operation: 'file.read', target: 'src/app.js' }).allowed, true);
  for (const [operation, extra] of [['file.write', { target: 'src/app.js' }], ['file.delete', { target: 'src/app.js' }], ['terminal', { command: 'git status' }], ['network', { url: 'https://example.com' }], ['git', { target: 'commit' }]] as const) {
    const result = checkAgentPermission({ ...base, operation, ...(extra as any) });
    assert.equal(result.allowed, false, operation);
    assert.match(result.reason, /缺少|默认拒绝/);
  }
});

test('UI-05 P1-01 权限守卫：缺少配置/停用/权限服务异常默认拒绝', () => {
  assert.equal(checkAgentPermission({ ...base, permissions: undefined, operation: 'file.read', target: 'src/app.js' }).allowed, false);
  assert.equal(checkAgentPermission({ ...base, lifecycle: 'DISABLED', operation: 'file.read', target: 'src/app.js' }).allowed, false);
  assert.equal(checkAgentPermission({ ...base, lifecycle: 'ERROR', operation: 'file.read', target: 'src/app.js' }).allowed, false);
  const denied = checkAgentPermission({ ...base, agentProfileId: 'agent-x', permissions: undefined, operation: 'file.read' });
  assert.equal(denied.allowed, false);
  assert.equal(denied.rule, 'permissions-missing');
});

test('UI-05 P1-01 权限守卫：路径穿越和符号链接越权被拒绝', () => {
  const root = dir();
  const outsideDir = dir();
  const outside = path.join(outsideDir, 'outside.txt'); fs.writeFileSync(outside, 'secret');
  fs.mkdirSync(path.join(root, 'src'));
  assert.equal(safeWorkspacePath(root, '../outside.txt').ok, false);
  assert.equal(safeWorkspacePath(root, 'C:/Windows/win.ini').ok, false);
  const link = path.join(root, 'src', 'link');
  fs.symlinkSync(outsideDir, link, 'junction');
  assert.equal(safeWorkspacePath(root, 'src/link/outside.txt', 'file.read').ok, false);
});

test('UI-05 P1-01 权限守卫：有权限的 Agent 可通过文件/终端/网络检查', () => {
  const allowed = { ...base, permissions: ['project.read', 'file.read', 'file.write', 'git', 'terminal', 'network'] };
  assert.equal(checkAgentPermission({ ...allowed, operation: 'file.write', target: 'src/app.js' }).allowed, true);
  assert.equal(checkAgentPermission({ ...allowed, operation: 'terminal', command: 'git status' }).allowed, true);
  assert.equal(checkAgentPermission({ ...allowed, operation: 'network', url: 'https://example.com' }).allowed, true);
  assert.equal(checkAgentPermission({ ...allowed, operation: 'terminal', command: 'rm -rf /' }).allowed, false);
});

test('UI-05 P1-01 Fixer 继承父任务最小权限', () => {
  const d = dir();
  const projectRoot = path.join(d, 'project'); fs.mkdirSync(projectRoot); fs.writeFileSync(path.join(projectRoot, 'app.js'), 'x');
  execFileSync('git', ['init', '-q'], { cwd: projectRoot }); execFileSync('git', ['config', 'user.name', 'p'], { cwd: projectRoot }); execFileSync('git', ['config', 'user.email', 'p@local'], { cwd: projectRoot }); execFileSync('git', ['add', '-A'], { cwd: projectRoot }); execFileSync('git', ['commit', '-qm', 'base'], { cwd: projectRoot });
  const store = new StateStore(path.join(d, 'data')); store.load();
  const project = store.createProject({ name: 'p', rootPath: projectRoot, baseBranch: 'main' });
  const at = new Date().toISOString();
  const parent = store.createTask({ id: 'task_parent', projectId: project.id, taskKey: 'k', inputHash: 'h', title: '开发', description: 'd', role: 'worker', status: 'Failed', priority: 0, dependsOn: [], fileClaims: ['app.js'], acceptance: { file: process.execPath, args: ['--test'], display: 'node --test', timeoutMs: 1000 }, provider: 'scripted', attempts: 1, maxAttempts: 1, repairCycles: 0, maxRepairCycles: 1, timeoutMs: 1000, createdAt: at, updatedAt: at, agentProfileId: 'readonly', agentPermissions: ['project.read', 'file.read'], agentLifecycle: 'ENABLED' });
  const gate = new ReviewGate(store, new WorkspaceManager(path.join(d, 'workspaces')));
  const fix = gate.createFixTask(parent, ['需要修改']);
  assert.ok(fix);
  assert.equal(fix.agentProfileId, 'readonly');
  assert.deepEqual(fix.agentPermissions, ['project.read', 'file.read']);
});

test('UI-05 P1-01 续接 Worker 继承父任务权限，不获得额外权限', () => {
  const d = dir();
  const store = new StateStore(path.join(d, 'data')); store.load();
  const project = store.createProject({ name: 'p', rootPath: d, baseBranch: 'main' });
  const at = new Date().toISOString();
  const parent = store.createTask({ id: 'task_cont_parent', projectId: project.id, taskKey: 'k2', inputHash: 'h2', title: '开发', description: 'd', role: 'worker', status: 'Running', priority: 0, dependsOn: [], fileClaims: ['app.js'], acceptance: { file: process.execPath, args: ['--test'], display: 'node --test', timeoutMs: 1000 }, provider: 'scripted', attempts: 1, maxAttempts: 1, repairCycles: 0, maxRepairCycles: 1, timeoutMs: 1000, createdAt: at, updatedAt: at, agentProfileId: 'readonly', agentPermissions: ['project.read', 'file.read'], agentLifecycle: 'ENABLED' });
  store.addUsage({ id: 'usage_cont', provider: 'scripted', model: 'scripted', taskId: parent.id, inputTokens: 7000, outputTokens: 0, calls: 1, usageStatus: 'actual', createdAt: at });
  const context = new ContextManager(store, { contextLimitTokens: 10000 });
  const handoff = context.build(parent.id, { createContinuation: true });
  assert.ok(handoff.continuationTaskId);
  const child = store.getTask(handoff.continuationTaskId!);
  assert.ok(child);
  assert.equal(child.agentProfileId, 'readonly');
  assert.deepEqual(child.agentPermissions, ['project.read', 'file.read']);
  assert.equal(child.agentLifecycle, 'ENABLED');
});

test('UI-05 P1-01 运行时写入拒绝：Task Blocked、Run failed、审计持久化', async () => {
  const d = dir();
  const projectRoot = path.join(d, 'project');
  fs.cpSync(path.join(process.cwd(), 'test-projects', 'autonomous-calc'), projectRoot, { recursive: true });
  const git = (...args: string[]) => execFileSync('git', ['-C', projectRoot, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  git('init', '-q', '-b', 'main'); git('config', 'user.name', 'p'); git('config', 'user.email', 'p@local'); git('add', '-A'); git('commit', '-qm', 'base');
  const store = new StateStore(path.join(d, 'data')); store.load();
  const project = store.createProject({ name: 'p', rootPath: projectRoot, baseBranch: 'main' });
  const center = new SettingsCenter(path.join(d, 'data'));
  const provider = center.createProvider({ kind: 'scripted', name: 'Scripted Perm' });
  const agent = center.createAgent({ name: '只读 Agent', role: 'worker', providerId: provider.id, modelId: provider.models[0].id, permissions: ['project.read', 'file.read'], capabilities: ['readonly'], budgetUsd: 1, timeoutMs: 30000, concurrency: 1 });
  center.testAgent(agent.id); center.enableAgent(agent.id);
  center.disableAgent('agent-developer');
  const orchestrator = new AutonomousOrchestrator(store, {
    baseDir: d, concurrency: 1, plannerMode: 'rules', reviewerMode: 'deterministic', providerOverride: 'scripted', requireRealProvider: false, allowScriptedForTests: true, maxRepairCycles: 0,
    agentSelector: () => center.selectAgentExecution('worker'),
    providerFactory: () => ({ id: 'perm-writer', kind: 'scripted', health: async () => ({ id: 'perm-writer', kind: 'scripted', available: true, authenticated: true, reason: 'test' }), run: async (ctx: any) => { await ctx.tools.writeFile('src/blocked.js', 'blocked'); return { ok: true, summary: 'should not write' }; } }),
    payloads: {},
  });
  const report = await orchestrator.run(project.id, '实现 src/add.js 和 src/multiply.js');
  assert.equal(report.ok, false);
  const blocked = store.state.tasks.find((task) => task.agentProfileId === agent.id);
  assert.equal(blocked?.status, 'Blocked', JSON.stringify(blocked));
  assert.equal(blocked?.lastError, 'permission_denied');
  assert.equal(store.state.runs.some((run) => run.taskId === blocked?.id && run.errorCode === 'permission_denied'), true);
  const audits = store.listPermissionAudits(50);
  assert.ok(audits.some((audit) => audit.allowed === false && audit.operation === 'file.write'));
  assert.equal(fs.existsSync(path.join(projectRoot, 'src', 'blocked.js')), false);
});
