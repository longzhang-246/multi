'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { startServer } = require('../dist/src/server');
const { StateStore } = require('../dist/src/core/store');
const { saveCostPolicyConfig, defaultCostPolicyConfig } = require('../dist/src/core/cost-policy');

(async () => {
  const root = process.cwd();
  const baseDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mdc-dashboard-'));
  fs.cpSync(path.join(root, 'dashboard'), path.join(baseDir, 'dashboard'), { recursive: true });
  const dataDir = path.join(baseDir, 'data');
  const store = new StateStore(dataDir);
  store.load();
  const project = store.createProject({ name: 'Dashboard Fixture', rootPath: baseDir, baseBranch: 'main' });
  const now = new Date();
  const at = (daysAgo, hour) => new Date(now.getFullYear(), now.getMonth(), now.getDate() - daysAgo, hour).toISOString();
  const add = (id, provider, model, runId, costUsd, createdAt) => store.addUsage({
    id, provider, model, runId, taskId: `task-${runId}`, agentId: 'agent-demo',
    workerId: 'worker-demo', calls: 1, costUsd, createdAt,
    usageStatus: costUsd === undefined ? 'unknown' : 'actual',
    inputTokens: 100, outputTokens: 40, totalTokens: 140,
    requestId: `req-${id}`, attemptId: `att-${id}`, orchestrationId: 'orch-demo', purpose: 'developer',
  });
  add('u1', 'deepseek', 'deepseek-chat', 'run-a', 0.12, at(1, 9));
  add('u2', 'qwen', 'qwen-max', 'run-b', undefined, at(1, 10));
  add('u3', 'openai', 'gpt-test', 'run-c', 0.34, at(0, 9));
  add('u4', 'codex', 'codex-cli', 'run-d', undefined, at(0, 10));
  store.appendEvent('model_routed', {
    projectId: project.id, taskId: 'task-run-c',
    data: {
      taskId: 'task-run-c', taskKey: 'work-c', role: 'developer',
      fromProvider: 'deepseek', fromModel: 'deepseek-chat',
      toProvider: 'openai', toModel: 'gpt-test',
      executor: 'openai', switched: true, priceImpact: 'higher',
      reason: 'strategy=auto, cost-aware budget fallback', alternatives: ['qwen'],
    },
  });
  const cfg = defaultCostPolicyConfig();
  cfg.monthly = { costUsd: 5 };
  cfg.daily = { costUsd: 1 };
  cfg.prices = [
    { provider: 'deepseek', model: 'deepseek-chat', inputPerMillionUsd: 0.2, outputPerMillionUsd: 0.8, source: 'fixture', effectiveAt: '2026-01-01T00:00:00Z' },
    { provider: 'qwen', model: 'qwen-max', inputPerMillionUsd: 0.4, outputPerMillionUsd: 1.2, source: 'fixture', effectiveAt: '2026-01-01T00:00:00Z' },
    { provider: 'openai', model: 'gpt-test', inputPerMillionUsd: 2, outputPerMillionUsd: 8, source: 'fixture', effectiveAt: '2026-01-01T00:00:00Z' },
    { provider: 'codex', model: 'codex-cli', inputPerMillionUsd: 1, outputPerMillionUsd: 4, source: 'fixture', effectiveAt: '2026-01-01T00:00:00Z' },
  ];
  saveCostPolicyConfig(baseDir, cfg);
  const server = await startServer({ port: 0, baseDir, dataDir });
  console.log(JSON.stringify({ url: server.url, baseDir, dataDir }));
  process.on('SIGTERM', async () => { await server.close(); process.exit(0); });
})().catch((error) => { console.error(error); process.exit(1); });
