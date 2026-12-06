import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { AutonomousOrchestrator } from '../src/core/orchestrator';
import { StateStore } from '../src/core/store';
import { DeepSeekPlanningClient, DeepSeekPlanner } from '../src/core/ai-planner';
import { CostPolicy, defaultCostPolicyConfig } from '../src/core/cost-policy';
import { tempDir } from './helpers';

test('Planner 真实 localhost TCP HTTP：请求、计划、Usage、预算阻断全链路', async () => {
  const dir = tempDir();
  const root = path.join(dir, 'project');
  fs.mkdirSync(root, { recursive: true });
  const store = new StateStore(path.join(dir, 'data'));
  store.load();
  const project = store.createProject({ name: 'planner-http', rootPath: root, baseBranch: 'main' });
  const requests: Array<{ url?: string; body: string }> = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => { body += chunk; });
    req.on('end', () => {
      requests.push({ url: req.url, body });
      const plan = {
        summary: 'tcp planner',
        assumptions: [], risks: [],
        tasks: [{ key: 'work-1', title: 't', description: 'implement src/a.js', role: 'worker', fileClaims: ['src/a.js'], dependsOn: [] }],
      };
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({
        choices: [{ message: { content: JSON.stringify(plan) } }],
        usage: { prompt_tokens: 7, completion_tokens: 3 },
      }));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const baseUrl = `http://127.0.0.1:${address.port}`;
  const planner = new DeepSeekPlanner(new DeepSeekPlanningClient('sk-local', baseUrl, 'deepseek-chat'));
  const orchestrator = new AutonomousOrchestrator(store, {
    baseDir: dir, plannerMode: 'ai', reviewerMode: 'deterministic',
    providerOverride: 'scripted', requireRealProvider: false, allowScriptedForTests: true,
    aiPlanner: planner,
    costPolicy: new CostPolicy(defaultCostPolicyConfig()),
  });
  try {
    const report = await orchestrator.run(project.id, 'tcp goal');
    assert.equal(requests.length, 1);
    assert.equal(requests[0].url, '/chat/completions');
    assert.match(requests[0].body, /tcp goal/);
    assert.match(requests[0].body, /deepseek-chat/);
    const usage = store.state.usage.find((item) => item.purpose === 'ai-planner');
    assert.ok(usage);
    assert.equal(usage.provider, 'deepseek');
    assert.equal(usage.model, 'deepseek-chat');
    assert.equal(usage.inputTokens, 7);
    assert.equal(usage.outputTokens, 3);
    assert.equal(usage.totalTokens, 10);
    assert.equal(usage.requestId, `${report.id}:planner`);
    assert.equal(usage.attemptId, `${report.id}:planner:1`);
    assert.equal(usage.usageStatus, 'actual');
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
