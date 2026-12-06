const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { startServer } = require('../dist/src/server');

(async () => {
  process.env.MDC_ALLOW_WORKER_FIXTURE = '1';
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'mdc-worker-http-fixture-'));
  fs.mkdirSync(path.join(base, 'dashboard'), { recursive: true });
  execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: base });
  fs.writeFileSync(path.join(base, 'README.md'), 'fixture\n');
  execFileSync('git', ['add', '.'], { cwd: base });
  execFileSync('git', ['-c', 'user.email=fixture@example.invalid', '-c', 'user.name=fixture', 'commit', '-qm', 'fixture'], { cwd: base });
  const { StateStore } = require('../dist/src/core/store');
  const store = new StateStore(path.join(base, 'data')); store.load();
  const project = store.createProject({ name: 'http-fixture', rootPath: base, baseBranch: 'main' });
  let server = await startServer({ port: 0, baseDir: base, dataDir: path.join(base, 'data') });
  const out = { base, steps: [] };
  async function request(url, options) { const response = await fetch(server.url + url, options); const body = await response.json(); out.steps.push({ url, status: response.status, body }); return { response, body }; }
  const created = await request('/api/workers', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ fixture: true, projectId: project.id, goal: 'controlled fixture', sleepMs: 30000 }) });
  const workerId = created.body.worker.workerId;
  await new Promise((resolve) => setTimeout(resolve, 200));
  await request(`/api/workers/${workerId}/pause`, { method: 'POST' });
  await request(`/api/workers/${workerId}/resume`, { method: 'POST' });
  await request(`/api/workers/${workerId}/cancel`, { method: 'POST' });
  await new Promise((resolve) => setTimeout(resolve, 400));
  await request(`/api/workers/${workerId}`);
  await request(`/api/workers/${workerId}/result`);
  await server.close();
  server = await startServer({ port: 0, baseDir: base, dataDir: path.join(base, 'data') });
  await request(`/api/workers/${workerId}`);
  const restarted = await fetch(server.url + `/api/workers/${workerId}/cancel`, { method: 'POST' });
  out.restartControl = { status: restarted.status, body: await restarted.json() };
  await server.close();
  fs.writeFileSync(path.join(process.cwd(), 'docs/evidence/v1-batch05-http-fixture.json'), JSON.stringify(out, null, 2));
  console.log(JSON.stringify(out, null, 2));
})().catch((error) => { console.error(error); process.exitCode = 1; });
