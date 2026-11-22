'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { execFileSync } = require('node:child_process');

let calls = [];
function successBody(kind) {
  return {
    id: `chat-${kind}-${Date.now()}`,
    choices: [{ index: 0, message: { role: 'assistant', content: JSON.stringify({ summary: `${kind} worker`, files: [{ path: 'src/route.js', content: 'module.exports = 1;\n' }] }) }, finish_reason: 'stop' }],
    usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
  };
}
function startProvider() {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      req.resume(); req.on('end', () => {
        const auth = req.headers.authorization || '';
        const kind = auth.includes('deep-key') ? 'deepseek' : auth.includes('gpt-key') ? 'openai' : auth.includes('qwen-key') ? 'qwen' : 'unknown';
        calls.push({ kind, path: req.url });
        res.setHeader('content-type', 'application/json');
        if (String(req.url).endsWith('/models')) { res.writeHead(200); res.end(JSON.stringify({ data: [{ id: 'deep-local' }, { id: 'gpt-local' }, { id: 'qwen-local' }] })); return; }
        res.writeHead(200); res.end(JSON.stringify(successBody(kind)));
      });
    });
    server.listen(0, '127.0.0.1', () => resolve(server.address().port));
  });
}
function git(cwd, args) { execFileSync('git', ['-C', cwd, ...args], { stdio: 'ignore', windowsHide: true }); }
function repo(base) { const root = path.join(base, 'project'); fs.mkdirSync(root, { recursive: true }); fs.writeFileSync(path.join(root, 'README.md'), 'routing\n'); git(root, ['init','-q','-b','main']); git(root, ['config','user.name','r']); git(root, ['config','user.email','r@t']); git(root, ['add','-A']); git(root, ['commit','-qm','base']); return root; }
async function wait(url, id) { const end = Date.now() + 45000; while (Date.now() < end) { const b = await (await fetch(`${url}/api/orchestrator/runs/${id}`)).json(); if (b.run && ['completed','failed','cancelled','timed_out'].includes(b.run.status)) return b.run; await new Promise((r) => setTimeout(r, 200)); } throw new Error('run timeout'); }
(async () => {
  const port = await startProvider(); const p = `http://127.0.0.1:${port}`;
  process.env.DEEPSEEK_API_KEY = 'deep-key'; process.env.DEEPSEEK_BASE_URL = p; process.env.DEEPSEEK_MODEL = 'deep-local';
  process.env.OPENAI_API_KEY = 'gpt-key'; process.env.OPENAI_BASE_URL = p; process.env.OPENAI_MODEL = 'gpt-local';
  process.env.DASHSCOPE_API_KEY = 'qwen-key'; process.env.QWEN_BASE_URL = p; process.env.QWEN_MODEL = 'qwen-local';
  const { StateStore } = require('../dist/src/core/store'); const { startServer } = require('../dist/src/server');
  const results = [];
  for (const provider of ['deepseek', 'openai', 'qwen']) {
    const base = fs.mkdtempSync(path.join(os.tmpdir(), `mdc-route-${provider}-`)); const projectRoot = repo(base); const dataDir = path.join(base, 'data'); const seed = new StateStore(dataDir); seed.load(); const project = seed.createProject({ name: provider, rootPath: projectRoot, baseBranch: 'main' }); const server = await startServer({ port: 0, baseDir: base, dataDir });
    try {
      const res = await fetch(`${server.url}/api/workers`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ projectId: project.id, provider, goal: '实现 src/route.js 导出常量 1', maxTakeovers: 0 }) });
      const created = await res.json(); const run = res.status === 202 ? await wait(server.url, created.runId) : null;
      const workers = (await (await fetch(`${server.url}/api/workers`)).json()).workers.filter((w) => w.orchestrationId === created.runId);
      const usage = (await (await fetch(`${server.url}/api/usage?limit=50`)).json()).usage;
      const ownUsage = usage.filter((u) => u.orchestrationId === created.runId);
      results.push({ provider, http: res.status, run: run && run.status, workers: workers.map((w) => ({ provider: w.provider, status: w.status })), usage: ownUsage.map((u) => u.provider), allWorkersMatch: workers.every((w) => w.provider === provider), allUsageMatch: ownUsage.every((u) => u.provider === provider), calls: calls.slice() });
    } finally { await server.close().catch(() => undefined); try { fs.rmSync(base, { recursive: true, force: true, maxRetries: 5 }); } catch {} }
  }
  const dir = path.join(process.cwd(), 'docs', 'evidence', 'core-batch01'); fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, 'routing.json'), JSON.stringify(results, null, 2));
  for (const r of results) console.log(JSON.stringify(r));
  const ok = results.every((r) => r.run === 'completed' && r.allWorkersMatch && r.allUsageMatch);
  process.exit(ok ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(1); });
