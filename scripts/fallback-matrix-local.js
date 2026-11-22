'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { execFileSync } = require('node:child_process');

const keys = { deepseek: 'deep-key', openai: 'gpt-key', qwen: 'qwen-key' };
const models = { deepseek: 'deep-local', openai: 'gpt-local', qwen: 'qwen-local' };
let fail = new Set();
const calls = [];
let providerPort = 0;

function successBody(kind) {
  return {
    id: `chatcmpl-${kind}-${Date.now()}`,
    object: 'chat.completion',
    choices: [{ index: 0, message: { role: 'assistant', content: JSON.stringify({ summary: `${kind} success`, files: [{ path: 'src/fallback.js', content: `module.exports = '${kind}';\n` }] }) }, finish_reason: 'stop' }],
    usage: { prompt_tokens: 11, completion_tokens: 7, total_tokens: 18 },
  };
}
function startProvider() {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      req.resume(); req.on('end', () => {
        const auth = req.headers.authorization || '';
        const kind = Object.keys(keys).find((k) => auth.includes(keys[k])) || 'unknown';
        calls.push({ kind, at: new Date().toISOString(), path: req.url });
        res.setHeader('content-type', 'application/json');
        if (req.url.endsWith('/models')) { res.writeHead(200); res.end(JSON.stringify({ data: [{ id: 'deep-local' }, { id: 'gpt-local' }, { id: 'qwen-local' }] })); return; }
        if (fail.has(kind)) { res.writeHead(500); res.end(JSON.stringify({ error: { message: `injected ${kind} failure` } })); return; }
        res.writeHead(200); res.end(JSON.stringify(successBody(kind)));
      });
    });
    server.listen(0, '127.0.0.1', () => { providerPort = server.address().port; resolve(server); });
  });
}
function git(cwd, args) { execFileSync('git', ['-C', cwd, ...args], { stdio: 'ignore', windowsHide: true }); }
function setupRepo(base) {
  const root = path.join(base, 'project');
  fs.mkdirSync(root, { recursive: true });
  fs.writeFileSync(path.join(root, 'README.md'), 'fallback fixture\n');
  git(root, ['init', '-q', '-b', 'main']); git(root, ['config', 'user.name', 'fb']); git(root, ['config', 'user.email', 'fb@test']);
  git(root, ['add', '-A']); git(root, ['commit', '-q', '-m', 'base']);
  return root;
}
async function waitRun(url, id, timeout = 45000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    const body = await (await fetch(`${url}/api/orchestrator/runs/${id}`)).json();
    if (body.run && ['completed', 'failed', 'cancelled', 'timed_out'].includes(body.run.status)) return body.run;
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error('run timeout ' + id);
}
async function scenario(name, initial, order, expectedFinal, opts = {}) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), `mdc-fb-${name}-`));
  const projectRoot = setupRepo(base);
  const dataDir = path.join(base, 'data');
  const { StateStore } = require('../dist/src/core/store');
  const { startServer } = require('../dist/src/server');
  const seed = new StateStore(dataDir); seed.load();
  if (opts.seedOpenaiUsage) seed.addUsage({ id: 'seed-openai', provider: 'openai', model: 'gpt-local', calls: 1, inputTokens: 1, outputTokens: 0, costUsd: 0, usageStatus: 'actual', createdAt: new Date().toISOString(), purpose: 'seed' });
  if (opts.modelCallsEnv) process.env.MDC_MODEL_CALLS = String(opts.modelCallsEnv);
  const project = seed.createProject({ name, rootPath: projectRoot, baseBranch: 'main' });
  let server = await startServer({ port: 0, baseDir: base, dataDir });
  try {
    const created = await (await fetch(`${server.url}/api/workers`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ projectId: project.id, provider: initial, fallbackOrder: order, maxTakeovers: 3, providerLocked: opts.providerLocked === true, goal: 'create src/fallback.js', payloads: { 'src/fallback.js': "module.exports = 'ok';\n" } }),
    })).json();
    const run = await waitRun(server.url, created.runId);
    const attempts = (await (await fetch(`${server.url}/api/fallback-attempts?limit=50`)).json()).attempts;
    const usage = (await (await fetch(`${server.url}/api/usage?limit=50`)).json()).usage;
    const workers = (await (await fetch(`${server.url}/api/workers`)).json()).workers;
    const blocks = (await (await fetch(`${server.url}/api/takeover-blocks`)).json()).blocks.filter((b) => b.projectId === project.id);
    const ownWorkers = workers.filter((w) => w.orchestrationId === created.runId);
    const ownAttempts = attempts.filter((a) => a.runId && (a.runId === created.runId || ownWorkers.some((w) => w.runId === a.runId)));
    let restart;
    if (name === 'deepseek-to-gpt') {
      await server.close();
      server = await startServer({ port: 0, baseDir: base, dataDir });
      const a2 = (await (await fetch(`${server.url}/api/fallback-attempts?limit=50`)).json()).attempts;
      const u2 = (await (await fetch(`${server.url}/api/usage?limit=50`)).json()).usage;
      const c2 = await (await fetch(`${server.url}/api/costs`)).json();
      restart = { attempts: a2.length, usage: u2.length, costs: c2, attemptIdsEqual: JSON.stringify(a2.map((a) => a.attemptId).sort()) === JSON.stringify(attempts.filter((a) => a.runId && (a.runId === created.runId || ownWorkers.some((w) => w.runId === a.runId))).map((a) => a.attemptId).sort()) };
    }
    return { name, initial, order, expectedFinal, runStatus: run.status, blockedReason: run.blockedReason, attempts: ownAttempts, usage, workers: ownWorkers, blocks, restart, calls: calls.slice() };
  } finally {
    if (opts.modelCallsEnv) delete process.env.MDC_MODEL_CALLS;
    await server.close().catch(() => undefined);
    try { fs.rmSync(base, { recursive: true, force: true, maxRetries: 5 }); } catch { /* windows */ }
  }
}
(async () => {
  const provider = await startProvider();
  const p = `http://127.0.0.1:${providerPort}`;
  process.env.DEEPSEEK_API_KEY = keys.deepseek; process.env.DEEPSEEK_BASE_URL = p; process.env.DEEPSEEK_MODEL = models.deepseek;
  process.env.OPENAI_API_KEY = keys.openai; process.env.OPENAI_BASE_URL = p; process.env.OPENAI_MODEL = models.openai;
  process.env.DASHSCOPE_API_KEY = keys.qwen; process.env.QWEN_BASE_URL = p; process.env.QWEN_MODEL = models.qwen;
  process.env.CODEX_EXE = path.join(process.cwd(), 'tools', 'FakeCodex.exe');

  const out = { startedAt: new Date().toISOString(), scenarios: [], limitations: ['Codex CLI 未使用真实计费执行；本地 Codex 进程替身未在本脚本覆盖', 'budget/providerLocked/cycle 需专项测试，不包含在本 HTTP 矩阵'] };
  try {
    fail = new Set(['deepseek']); out.scenarios.push(await scenario('deepseek-to-gpt', 'deepseek', ['openai'], 'openai'));
    fail = new Set(['openai']); out.scenarios.push(await scenario('gpt-to-qwen', 'openai', ['qwen'], 'qwen'));
    fail = new Set(['qwen']); out.scenarios.push(await scenario('qwen-to-deepseek', 'qwen', ['deepseek'], 'deepseek'));
    fail = new Set(); out.scenarios.push(await scenario('codex-to-gpt', 'codex', ['openai'], 'openai'));
    fail = new Set(['deepseek', 'openai', 'qwen']); out.scenarios.push(await scenario('all-fail', 'deepseek', ['openai', 'qwen'], 'none'));
    fail = new Set(['deepseek']); out.scenarios.push(await scenario('empty-order', 'deepseek', [], 'none'));
    fail = new Set(['deepseek']); out.scenarios.push(await scenario('locked-deepseek', 'deepseek', ['openai', 'qwen'], 'none', { providerLocked: true }));
    fail = new Set(['deepseek', 'qwen']); out.scenarios.push(await scenario('order-qwen-fail', 'deepseek', ['qwen'], 'none'));
    fail = new Set(['openai']); out.scenarios.push(await scenario('exclude-deepseek', 'openai', ['qwen'], 'qwen'));
    fail = new Set(['deepseek']); out.scenarios.push(await scenario('budget-block', 'deepseek', ['openai'], 'none', { modelCallsEnv: 1, seedOpenaiUsage: true }));
    fail = new Set(['deepseek', 'openai']); out.scenarios.push(await scenario('cycle-a-b-a', 'deepseek', ['openai', 'deepseek'], 'none'));
    fail = new Set(['deepseek', 'openai', 'qwen']); out.scenarios.push(await scenario('all-four-fail', 'codex', ['deepseek', 'openai', 'qwen'], 'none'));
  } finally { provider.close(); }
  const dir = path.join(process.cwd(), 'docs', 'evidence', 'v1-fallback-final');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'matrix.json'), JSON.stringify(out, null, 2));
  for (const s of out.scenarios) console.log(JSON.stringify({ name: s.name, runStatus: s.runStatus, attempts: s.attempts.length, workers: s.workers.map((w) => w.provider + ':' + w.status), usage: s.usage.length }));
  const completedScenarios = new Set(['deepseek-to-gpt', 'gpt-to-qwen', 'qwen-to-deepseek', 'codex-to-gpt', 'exclude-deepseek']);
  const ok = out.scenarios.every((s) => completedScenarios.has(s.name) ? s.runStatus === 'completed' : s.runStatus === 'failed');
  console.log(JSON.stringify({ ok, scenarios: out.scenarios.length }));
  process.exitCode = ok ? 0 : 1;
})().catch((e) => { console.error(e); process.exit(1); });
