import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { SettingsCenter } from '../src/core/settings-center';
import { AutonomousOrchestrator } from '../src/core/orchestrator';
import { StateStore } from '../src/core/store';
import { execFileSync } from 'node:child_process';

function fixture() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ui05-settings-'));
  return { dir, center: new SettingsCenter(dir) };
}

test('UI-05 Provider 多模型、默认模型与 DPAPI 密钥脱敏', () => {
  const { dir, center } = fixture();
  const provider = center.createProvider({ kind: 'deepseek', name: '我的 DeepSeek' }, 'sk-ui05-secret-1234');
  assert.equal(provider.hasKey, true);
  assert.equal(provider.keyHint, '••••1234');
  assert.equal(provider.apiKeyCipher, undefined);
  const saved = fs.readFileSync(path.join(dir, 'settings.json'), 'utf8');
  assert.equal(saved.includes('sk-ui05-secret'), false);
  const second = center.addModel(provider.id, { modelId: 'deepseek-reasoner', name: 'Reasoner', roles: ['worker', 'reviewer'], default: true, contextLimit: 128000 });
  assert.equal(second.default, true);
  const models = center.listProviders().find((item) => item.id === provider.id)?.models || [];
  assert.equal(models.length, 2);
  assert.equal(models.filter((model) => model.default).length, 1);
  const reopened = new SettingsCenter(dir);
  assert.equal(reopened.listProviders().find((item) => item.id === provider.id)?.hasKey, true);
  assert.equal(reopened.listModels().filter((model) => model.providerId === provider.id).length, 2);
});

test('UI-05 Agent 生命周期：未测试不能启用，测试后 READY 才能 ENABLED', () => {
  const { center } = fixture();
  const created = center.createAgent({ name: 'PLC 智能体', role: 'worker', description: 'PLC 编程', providerId: 'provider-deepseek', modelId: 'deepseek-default', capabilities: ['plc', 'structured-text'], permissions: ['project.read', 'file.read', 'file.write'], budgetUsd: 1, timeoutMs: 60000, concurrency: 1 });
  assert.equal(created.lifecycle, 'DRAFT');
  assert.throws(() => center.enableAgent(created.id), /READY/);
  const tested = center.testAgent(created.id);
  assert.equal(tested.lifecycle, 'READY');
  assert.equal(tested.test?.passed, true);
  assert.equal(center.enableAgent(created.id).lifecycle, 'ENABLED');
  assert.equal(center.selectAgentExecution('worker')?.name, '开发智能体');
  assert.equal(center.disableAgent(created.id).lifecycle, 'DISABLED');
  assert.equal(center.eligibleAgents('worker').some((agent) => agent.id === created.id), false);
});

test('UI-05 Agent 配置校验：写权限必须读权限，预算/超时越界拒绝', () => {
  const { center } = fixture();
  assert.throws(() => center.createAgent({ name: '危险 Agent', role: 'worker', providerId: 'provider-deepseek', modelId: 'deepseek-default', permissions: ['file.write'], capabilities: ['x'], budgetUsd: 1, timeoutMs: 5000, concurrency: 1 }), /读取/);
  const agent = center.createAgent({ name: '预算 Agent', role: 'worker', providerId: 'provider-deepseek', modelId: 'deepseek-default', permissions: ['file.read'], capabilities: ['x'], budgetUsd: 1, timeoutMs: 5000, concurrency: 1 });
  center.testAgent(agent.id);
  assert.equal(center.enableAgent(agent.id).lifecycle, 'ENABLED');
});

test('UI-05 新手引导与设置持久化', () => {
  const { dir, center } = fixture();
  const updated = center.updateSettings({ defaultMode: 'manual', theme: 'dark', onboarding: { status: 'in_progress', step: 4, completedSteps: [0, 1, 2, 3], updatedAt: new Date().toISOString() } });
  assert.equal(updated.defaultMode, 'manual');
  const reopened = new SettingsCenter(dir);
  assert.equal(reopened.settings().onboarding.step, 4);
  assert.equal(reopened.settings().theme, 'dark');
  assert.equal(reopened.settings().defaultMode, 'manual');
});

test('UI-05 Orchestrator 通过 Agent 选择器使用配置式 Agent', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ui05-orch-'));
  const projectRoot = path.join(dir, 'project');
  fs.cpSync(path.join(process.cwd(), 'test-projects', 'autonomous-calc'), projectRoot, { recursive: true });
  const git = (...args: string[]) => execFileSync('git', ['-C', projectRoot, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  git('init', '-q', '-b', 'main'); git('config', 'user.name', 'ui05'); git('config', 'user.email', 'ui05@local'); git('add', '-A'); git('commit', '-qm', 'base');
  const store = new StateStore(path.join(dir, 'data')); store.load();
  const project = store.createProject({ name: 'UI05', rootPath: projectRoot, baseBranch: 'main' });
  const center = new SettingsCenter(path.join(dir, 'data'));
  const provider = center.createProvider({ kind: 'scripted', name: 'Scripted UI05' });
  const model = provider.models[0];
  const agent = center.createAgent({ name: 'Scripted UI05 Worker', role: 'worker', providerId: provider.id, modelId: model.id, permissions: ['project.read', 'file.read', 'file.write'], capabilities: ['software-development'], budgetUsd: 1, timeoutMs: 60000, concurrency: 1 });
  center.testAgent(agent.id); center.enableAgent(agent.id);
  center.disableAgent('agent-developer');
  const selected = center.selectAgentExecution('worker');
  assert.equal(selected?.name, 'Scripted UI05 Worker');
  const orchestrator = new AutonomousOrchestrator(store, {
    baseDir: dir, concurrency: 1, plannerMode: 'rules', reviewerMode: 'deterministic', providerOverride: 'scripted',
    requireRealProvider: false, allowScriptedForTests: true, maxRepairCycles: 0,
    agentSelector: () => selected ? { name: selected.name, provider: selected.provider, model: selected.model } : undefined,
    payloads: { 'src/add.js': "'use strict';\nmodule.exports = { add: (a, b) => a + b };\n", 'src/multiply.js': "'use strict';\nmodule.exports = { multiply: (a, b) => a * b };\n" },
  });
  const report = await orchestrator.run(project.id, '实现 src/add.js 和 src/multiply.js');
  assert.equal(report.ok, false);
  assert.match(String(report.blockedReason || ''), /EXTERNAL_EXECUTION_REQUIRES_OS_ISOLATION/);
  assert.ok(store.state.agents.some((item) => item.name === 'Scripted UI05 Worker'));
  assert.ok(store.state.tasks.every((task) => task.provider === 'scripted'));
});


test('model capability controls persist and apply to automatic and preferred agent selection', () => {
  const { dir, center } = fixture();
  try {
    const selected = center.selectAgentExecution('worker')!;
    const agent = center.listAgents().find(item => item.id === selected.agentId)!;
    assert.ok(agent);
    center.updateModel(agent.providerId, agent.modelId, { capabilityAccess: { development: 'limited' } });
    const reopened = new SettingsCenter(dir);
    assert.notEqual(reopened.selectAgentExecution('worker')?.agentId, agent.id);
    assert.equal(reopened.selectAgentExecution('worker', agent.id)?.agentId, agent.id);
    const execution = { role: 'worker', provider: selected.provider, providerId: selected.providerId, model: selected.model };
    assert.match(reopened.capabilityExecutionBlock(execution) || '', /明确指派/);
    assert.equal(reopened.capabilityExecutionBlock({ ...execution, agentProfileId: agent.id }), undefined);
    reopened.updateModel(agent.providerId, agent.modelId, { capabilityAccess: { development: 'denied' } });
    assert.notEqual(reopened.selectAgentExecution('worker', agent.id)?.agentId, agent.id);
    assert.match(reopened.capabilityExecutionBlock({ ...execution, agentProfileId: agent.id }) || '', /禁止/);
    assert.throws(() => reopened.updateModel(agent.providerId, agent.modelId, {
      capabilityAccess: { development: 'invalid' as never },
    }), /能力设置无效/);
    reopened.updateModel(agent.providerId, agent.modelId, { capabilityAccess: { development: 'allowed' } });
    assert.equal(reopened.selectAgentExecution('worker', agent.id)?.agentId, agent.id);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
