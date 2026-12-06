import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BudgetGuard, BudgetExceededError } from '../src/core/budget';
import { ApprovalService } from '../src/core/approvals';
import { TerminalCommandPolicy } from '../src/core/visual/terminal-policy';
import { WorkspaceBoundary } from '../src/core/workspace-guard';
import { buildSafeEnv } from '../src/core/security';
import { isProcessElevated } from '../src/core/security/elevation';
import { createStore, tempDir } from './helpers';
import { newId, nowIso } from '../src/core/store';
import fs from 'node:fs';
import path from 'node:path';

test('预算硬限制在调用 Provider 前拒绝', () => {
  const dir = tempDir();
  const store = createStore(dir);
  store.addUsage({
    id: newId('use'),
    provider: 'deepseek',
    taskId: 'task-1',
    calls: 2,
    costUsd: 1,
    createdAt: nowIso(),
  });
  const guard = new BudgetGuard(store, {
    enabled: true,
    dailyCalls: 10,
    dailyCostUsd: 5,
    maxCallsPerTask: 2,
    maxCostPerTask: 2,
  });
  assert.throws(() => guard.preflight('deepseek', 'task-1'), BudgetExceededError);
  assert.throws(() => guard.preflight('deepseek', 'task-1'), /上限 2/);
  assert.doesNotThrow(() => guard.preflight('deepseek', 'task-2'));
  fs.rmSync(dir, { recursive: true, force: true });
});

test('审批服务记录 pending/approved/denied', () => {
  const dir = tempDir();
  const store = createStore(dir);
  const service = new ApprovalService(store);
  const approval = service.request({
    taskId: 'task-1',
    action: 'delete_outside_workspace',
    risk: 'critical',
    reason: 'test',
  });
  assert.equal(service.list('pending').length, 1);
  const decided = service.decide(approval.id, false, 'tester', 'denied by test');
  assert.equal(decided.status, 'denied');
  assert.throws(() => service.decide(approval.id, true, 'tester'), /已处理/);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('终端命令策略拦截危险命令、绝对路径和 cd', () => {
  const policy = new TerminalCommandPolicy();
  assert.equal(policy.validate('echo ok', 'agent').allowed, true);
  assert.equal(policy.validate('node --test tests/a.test.js', 'agent').allowed, true);
  assert.equal(policy.validate('cd ..', 'human').allowed, false);
  assert.equal(policy.validate('type C:\\Windows\\win.ini', 'human').allowed, false);
  assert.equal(policy.validate('echo x > out.txt', 'human').allowed, false);
  assert.equal(policy.validate('node -e "process.exit(0)"', 'human').allowed, false);
  assert.equal(policy.validate('del important.txt', 'human').allowed, false);
  assert.equal(policy.validate('powershell -Command dir', 'human').allowed, false);
  assert.equal(policy.validate('git status', 'human').allowed, true);
});

test('工作目录边界拒绝其他项目/受保护路径，环境不泄露 API Key', () => {
  const dir = tempDir();
  const inside = path.join(dir, 'workspace');
  const outside = path.join(dir, 'other-project');
  const protectedDir = path.join(inside, 'production-db');
  fs.mkdirSync(inside, { recursive: true });
  fs.mkdirSync(outside, { recursive: true });
  fs.mkdirSync(protectedDir, { recursive: true });
  const boundary = new WorkspaceBoundary([inside], [protectedDir]);
  assert.equal(boundary.assertAllowed(path.join(inside, 'src')), path.join(inside, 'src'));
  assert.throws(() => boundary.assertAllowed(outside), /越出工作目录/);
  assert.throws(() => boundary.assertAllowed(protectedDir), /保护策略/);
  assert.equal(boundary.commandMentionsProtectedPath(`type ${protectedDir}\\db.sqlite`), true);
  assert.equal(boundary.commandMentionsProtectedPath('echo hello'), false);

  const env = buildSafeEnv({ DEEPSEEK_API_KEY: 'sk-should-not-pass', PATH: process.env.PATH || '' });
  assert.equal(env.DEEPSEEK_API_KEY, undefined);
  assert.equal(String(env.PATH), String(process.env.PATH));
  // 测试机应为普通用户；若 CI 以管理员运行，安全策略会 fail closed。
  if (process.platform === 'win32') assert.equal(isProcessElevated(), false);
  fs.rmSync(dir, { recursive: true, force: true });
});
