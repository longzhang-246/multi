import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { GptSupervisor, OpenAiGptProvider } from '../src/core/supervisor/gpt-supervisor';
import { StateStore } from '../src/core/store';
import { BudgetManager } from '../src/core/budget-manager';

function fakeResponse(content: string, usage?: { prompt_tokens: number; completion_tokens: number }) {
  return {
    ok: true,
    status: 200,
    text: async () => JSON.stringify({ choices: [{ message: { content } }], usage }),
  };
}

test('GPT 无 Key 时必须显示未配置并 Blocked，不能伪造在线', async () => {
  const provider = new OpenAiGptProvider({ apiKey: '', fetchImpl: async () => fakeResponse('{}') });
  const supervisor = new GptSupervisor(provider);
  const status = supervisor.status();
  assert.equal(status.configured, false);
  assert.equal(status.available, false);
  assert.equal(status.authenticated, false);
  assert.match(status.reason, /未配置/);
  await assert.rejects(
    () => supervisor.plan({
      goal: '实现功能',
      scan: { rootPath: '.', branch: 'main', files: [], languages: [], packageScripts: {}, hasTests: false },
    }),
    /未配置/,
  );
});

test('GPT 配置后可按结构化 JSON 分配执行模型与审核', async () => {
  const provider = new OpenAiGptProvider({
    apiKey: 'test-key',
    fetchImpl: async (_input, init) => {
      const body = String(init?.body || '');
      if (body.includes('assignments')) {
        return fakeResponse('{"summary":"plan","assignments":[{"taskKey":"work-1","executor":"deepseek","reason":"cheap"}],"reviewRequired":true,"maxRepairCycles":2}');
      }
      return fakeResponse('{"approved":false,"issues":["src/a.js:1: bug"]}');
    },
  });
  const supervisor = new GptSupervisor(provider);
  assert.equal(supervisor.status().configured, true);
  const plan = await supervisor.plan({
    goal: '实现功能',
    scan: { rootPath: '.', branch: 'main', files: [], languages: [], packageScripts: {}, hasTests: false },
  });
  assert.equal(plan.assignments[0].executor, 'deepseek');
  const review = await supervisor.review({
    task: {
      id: 't', projectId: 'p', taskKey: 'k', inputHash: 'h', title: 't', description: 'd',
      role: 'worker', status: 'Running', priority: 1, dependsOn: [], fileClaims: ['src/a.js'],
      acceptance: { file: 'node', args: [], display: 'node' }, provider: 'deepseek',
      attempts: 1, maxAttempts: 1, repairCycles: 0, maxRepairCycles: 1, timeoutMs: 1000,
      createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
    },
    diff: '+ bug',
    testPassed: true,
  });
  assert.equal(review.approved, false);
  assert.deepEqual(review.issues, ['src/a.js:1: bug']);
});

test('GPT 调用也经过 BudgetManager，并记录真实 usage', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mdc-gpt-budget-'));
  try {
    const store = new StateStore(path.join(dir, 'data'));
    store.load();
    const budget = new BudgetManager(store, {
      enabled: true, dailyCalls: 10, dailyCostUsd: 1, maxCallsPerTask: 2, maxCostPerTask: 1,
    });
    const provider = new OpenAiGptProvider({
      apiKey: 'test-key',
      fetchImpl: async () => fakeResponse(
        '{"summary":"plan","assignments":[],"reviewRequired":true,"maxRepairCycles":1}',
        { prompt_tokens: 11, completion_tokens: 7 },
      ),
    });
    const supervisor = new GptSupervisor(provider, budget);
    await supervisor.plan({
      goal: '实现功能',
      scan: { rootPath: '.', branch: 'main', files: [], languages: [], packageScripts: {}, hasTests: false },
    });
    const usage = store.state.usage.at(-1);
    assert.equal(usage?.provider, 'openai');
    assert.equal(usage?.inputTokens, 11);
    assert.equal(usage?.outputTokens, 7);
    assert.equal(usage?.usageStatus, 'actual');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('GPT 连接检查：200 /models 才可用，403 保持 blocked', async () => {
  const ok = new OpenAiGptProvider({
    apiKey: 'test-key',
    model: 'gpt-4o-mini',
    fetchImpl: async () => ({ ok: true, status: 200, text: async () => '{"data":[]}' }),
  } as never);
  const healthy = await ok.checkConnection();
  assert.equal(healthy.available, true);
  assert.equal(healthy.authenticated, true);

  const denied = new OpenAiGptProvider({
    apiKey: 'test-key',
    model: 'gpt-4o-mini',
    fetchImpl: async () => ({
      ok: false,
      status: 403,
      text: async () => '{"error":{"message":"Missing scopes: api.model.read"}}',
    }),
  } as never);
  const blocked = await denied.checkConnection();
  assert.equal(blocked.available, false);
  assert.equal(blocked.authenticated, false);
  assert.match(blocked.reason, /403|api\.model\.read/);
});