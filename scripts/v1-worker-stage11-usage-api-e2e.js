const fs = require('node:fs'); const os = require('node:os'); const path = require('node:path'); const { startServer } = require('../dist/src/server'); const { StateStore } = require('../dist/src/core/store'); const { BudgetManager } = require('../dist/src/core/budget-manager');
(async () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'mdc-worker-usage-api-')); fs.mkdirSync(path.join(base, 'dashboard'), { recursive: true }); const dataDir = path.join(base, 'data'); const store = new StateStore(dataDir); store.load(); const budget = new BudgetManager(store, { enabled: true, dailyCalls: 20, dailyCostUsd: 20, maxCallsPerTask: 10, maxCostPerTask: 20 });
  const inputs = [
    ['deepseek', 'deepseek-local', 'worker-deep', 13, 9],
    ['openai', 'gpt-local', 'worker-openai', 17, 8],
    ['qwen', 'qwen-local', 'worker-qwen', 19, 7],
  ];
  for (const [provider, model, workerId, inputTokens, outputTokens] of inputs) budget.record({ provider, model, taskId: `task-${workerId}`, runId: `run-${workerId}`, orchestrationId: 'orch-usage', agentId: 'agent-worker', workerId, purpose: 'developer', requestId: `run-${workerId}:request`, attemptId: `run-${workerId}:1`, usage: { inputTokens, outputTokens, calls: 1 } });
  budget.record({ provider: 'codex', model: 'codex-unknown', taskId: 'task-codex', runId: 'run-codex', orchestrationId: 'orch-usage', agentId: 'agent-worker', workerId: 'worker-codex', purpose: 'developer', requestId: 'run-codex:request', attemptId: 'run-codex:1', usage: { inputTokens: 4, outputTokens: 3, calls: 1 } });
  const server = await startServer({ port: 0, baseDir: base, dataDir }); const first = { usage: await fetch(server.url + '/api/usage?limit=20').then((r) => r.json()), costs: await fetch(server.url + '/api/costs').then((r) => r.json()) }; await server.close();
  const restarted = await startServer({ port: 0, baseDir: base, dataDir }); const afterRestart = { usage: await fetch(restarted.url + '/api/usage?limit=20').then((r) => r.json()), costs: await fetch(restarted.url + '/api/costs').then((r) => r.json()) }; await restarted.close();
  const out = { first, afterRestart, usageCount: afterRestart.usage.usage.length, workerIds: afterRestart.usage.usage.map((item) => item.workerId) }; fs.writeFileSync(path.join(process.cwd(), 'docs/evidence/v1-batch11-usage-api.json'), JSON.stringify(out, null, 2)); console.log(JSON.stringify(out, null, 2));
})().catch((error) => { console.error(error); process.exitCode = 1; });
