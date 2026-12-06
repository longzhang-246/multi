import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { AutonomousOrchestrator } from '../src/core/orchestrator';
import { StateStore } from '../src/core/store';
import { CostPolicy, defaultCostPolicyConfig } from '../src/core/cost-policy';
import { tempDir } from './helpers';

test('Planner 真实入口：预算不足时在 aiPlanner.plan 前阻断', async () => {
  const dir = tempDir();
  const root = path.join(dir, 'project');
  fs.mkdirSync(root, { recursive: true });
  const store = new StateStore(path.join(dir, 'data'));
  store.load();
  const project = store.createProject({ name: 'planner-budget', rootPath: root, baseBranch: 'main' });
  store.addUsage({
    id: 'usage-planner', provider: 'deepseek', model: 'deepseek-chat', calls: 1,
    costUsd: 0.1, createdAt: new Date().toISOString(), usageStatus: 'actual',
  });
  let plannerCalls = 0;
  const aiPlanner = {
    provider: 'deepseek' as const,
    model: 'deepseek-chat',
    plan: async () => {
      plannerCalls += 1;
      throw new Error('planner must not be called');
    },
  };
  const policy = new CostPolicy({
    ...defaultCostPolicyConfig(),
    models: { 'deepseek:deepseek-chat': { calls: 1 } },
  });
  const orchestrator = new AutonomousOrchestrator(store, {
    baseDir: dir,
    plannerMode: 'ai',
    reviewerMode: 'deterministic',
    providerOverride: 'scripted',
    requireRealProvider: false,
    allowScriptedForTests: true,
    aiPlanner,
    costPolicy: policy,
  });
  try {
    const report = await orchestrator.run(project.id, '实现一个函数');
    assert.equal(plannerCalls, 0);
    assert.match(String(report.blockedReason), /Planner budget blocked/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
