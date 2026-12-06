import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { AutonomousOrchestrator } from '../src/core/orchestrator';
import { StateStore } from '../src/core/store';
import { DeepSeekPlanningClient, DeepSeekPlanner } from '../src/core/ai-planner';
import { CostPolicy, defaultCostPolicyConfig } from '../src/core/cost-policy';
import { tempDir } from './helpers';

test('Planner 正常执行：真实 DeepSeek Adapter HTTP、计划返回、Usage 归属与重启持久化', async () => {
  const dir = tempDir();
  const root = path.join(dir, 'project');
  fs.mkdirSync(root, { recursive: true });
  const store = new StateStore(path.join(dir, 'data'));
  store.load();
  const project = store.createProject({ name: 'planner-success', rootPath: root, baseBranch: 'main' });
  const requests: string[] = [];
  const planBody = {
    summary: 'local planner plan',
    assumptions: ['local'],
    risks: [],
    tasks: [{
      key: 'work-1', title: 'local task', description: 'implement src/a.js',
      role: 'worker', fileClaims: ['src/a.js'], dependsOn: [], acceptance: 'node acceptance',
    }],
  };
  const fakeFetch = async (input: any, init?: any) => {
    requests.push(String(input));
    const body = String(init?.body || '');
    assert.match(body, /local goal/);
    return {
      ok: true, status: 200,
      text: async () => JSON.stringify({
        choices: [{ message: { content: JSON.stringify(planBody) } }],
        usage: { prompt_tokens: 20, completion_tokens: 10 },
      }),
      json: async () => ({}),
    };
  };
  const client = new DeepSeekPlanningClient('sk-local', 'http://127.0.0.1:9', 'deepseek-chat', fakeFetch);
  const planner = new DeepSeekPlanner(client);
  const orchestrator = new AutonomousOrchestrator(store, {
    baseDir: dir,
    plannerMode: 'ai',
    reviewerMode: 'deterministic',
    providerOverride: 'scripted',
    requireRealProvider: false,
    allowScriptedForTests: true,
    aiPlanner: planner,
    costPolicy: new CostPolicy({
      ...defaultCostPolicyConfig(),
      prices: [{ provider: 'deepseek', model: 'deepseek-chat', inputPerMillionUsd: 0.2, outputPerMillionUsd: 0.8, source: 'local-test', effectiveAt: '2026-01-01T00:00:00Z' }],
    }),
  });
  try {
    const report = await orchestrator.run(project.id, 'local goal');
    assert.equal(requests.length, 1);
    assert.ok(requests[0].endsWith('/chat/completions'));
    const plannerUsage = store.state.usage.find((usage) => usage.purpose === 'ai-planner');
    assert.ok(plannerUsage, 'planner usage must be recorded');
    assert.equal(plannerUsage.provider, 'deepseek');
    assert.equal(plannerUsage.model, 'deepseek-chat');
    assert.equal(plannerUsage.inputTokens, 20);
    assert.equal(plannerUsage.outputTokens, 10);
    assert.equal(plannerUsage.totalTokens, 30);
    assert.equal(plannerUsage.runId, report.id);
    assert.equal(plannerUsage.orchestrationId, report.id);
    assert.equal(plannerUsage.requestId, `${report.id}:planner`);
    assert.equal(plannerUsage.attemptId, `${report.id}:planner:1`);
    assert.equal(plannerUsage.usageStatus, 'actual');
    assert.equal(plannerUsage.costUsd, undefined);

    const reloaded = new StateStore(path.join(dir, 'data'));
    reloaded.load();
    const persisted = reloaded.state.usage.find((usage) => usage.purpose === 'ai-planner');
    assert.equal(persisted?.requestId, `${report.id}:planner`);
    const cost = new CostPolicy({
      ...defaultCostPolicyConfig(),
      prices: [{ provider: 'deepseek', model: 'deepseek-chat', inputPerMillionUsd: 0.2, outputPerMillionUsd: 0.8, source: 'local-test', effectiveAt: '2026-01-01T00:00:00Z' }],
    }).report(reloaded.state.usage);
    assert.equal(cost.providers.deepseek.calls, 1);
    assert.equal(cost.providers.deepseek.unknownCalls, 1);
    assert.equal(cost.knownCostUsd, 0);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
