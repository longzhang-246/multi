const fs = require('node:fs'); const os = require('node:os'); const path = require('node:path'); const { execFileSync } = require('node:child_process'); const { startServer } = require('../dist/src/server');
(async () => {
  process.env.MDC_ALLOW_WORKER_FIXTURE = '1';
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'mdc-worker-stage6-')); fs.mkdirSync(path.join(base, 'dashboard'), { recursive: true });
  execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: base }); fs.writeFileSync(path.join(base, 'README.md'), 'fixture'); execFileSync('git', ['add', '.'], { cwd: base }); execFileSync('git', ['-c', 'user.email=x@y', '-c', 'user.name=x', 'commit', '-qm', 'fixture'], { cwd: base });
  const { StateStore } = require('../dist/src/core/store'); const store = new StateStore(path.join(base, 'data')); store.load(); const project = store.createProject({ name: 'stage6', rootPath: base, baseBranch: 'main' });
  const server = await startServer({ port: 0, baseDir: base, dataDir: path.join(base, 'data') }); const out = { base, cases: [] };
  async function request(url, options) { const r = await fetch(server.url + url, options); let b = {}; try { b = await r.json(); } catch {} return { status: r.status, body: b }; }
  for (const mode of ['timeout', 'crash']) {
    const created = await request('/api/workers', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ fixture: true, mode, projectId: project.id, goal: mode, sleepMs: 30000, timeoutMs: 300 }) });
    const id = created.body.worker.workerId; let detail;
    for (let i = 0; i < 30; i++) { await new Promise((resolve) => setTimeout(resolve, 150)); detail = await request('/api/workers/' + id); if (['failed', 'abnormal_exit', 'cancelled', 'success'].includes(detail.body.status)) break; }
    out.cases.push({ mode, created, detail, logs: await request('/api/workers/' + id + '/logs?limit=20'), result: await request('/api/workers/' + id + '/result') });
  }
  await server.close(); fs.writeFileSync(path.join(process.cwd(), 'docs/evidence/v1-batch06-http-exceptions.json'), JSON.stringify(out, null, 2)); console.log(JSON.stringify(out, null, 2));
})().catch((error) => { console.error(error); process.exitCode = 1; });
