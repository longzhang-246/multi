'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawn, execFileSync } = require('node:child_process');
const { setTimeout: delay } = require('node:timers/promises');
const WebSocket = require('ws');

const [exe, profile, evidence, phase] = process.argv.slice(2).map((item, index) => index < 3 ? path.resolve(item) : item);
assert.ok(profile.includes('release01'), 'Isolated acceptance profile required');
fs.mkdirSync(profile, { recursive: true });
fs.mkdirSync(evidence, { recursive: true });
const evidenceFile = path.join(evidence, phase + '.json');
const report = { phase, startedAt: new Date().toISOString(), exceptions: [], pages: [], images: [] };
const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(DEEPSEEK_|OPENAI_|DASHSCOPE_|QWEN_|CODEX_|ELECTRON_RUN_AS_NODE|MDC_)/i.test(key)));
env.Path = [path.join(process.env.SystemRoot, 'System32'), process.env.SystemRoot].join(';');
delete env.PATH;
Object.assign(env, { MDC_DESKTOP_PROFILE: profile, MDC_ALLOW_SCRIPTED_ORCHESTRATOR: '1', MDC_SCRIPTED_DELAY_MS: '1500' });

async function wait(label, inspect, timeout = 35000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    const value = await inspect();
    if (value) return value;
    await delay(150);
  }
  throw Error('Timed out: ' + label);
}

async function run() {
  const portFile = path.join(profile, 'DevToolsActivePort');
  if (fs.existsSync(portFile)) fs.unlinkSync(portFile);
  const start = Date.now();
  const app = spawn(exe, ['--remote-debugging-port=0', '--remote-debugging-address=127.0.0.1'], { env, cwd: path.dirname(exe), stdio: 'ignore' });
  let ws;
  let send;
  try {
    const port = await wait('debug port', async () => fs.existsSync(portFile) && Number(fs.readFileSync(portFile, 'utf8').split(/\r?\n/)[0]));
    const tab = await wait('dashboard renderer', async () => {
      try { return (await (await fetch('http://127.0.0.1:' + port + '/json/list')).json()).find((page) => page.type === 'page' && page.url.startsWith('http://127.0.0.1')); }
      catch { return false; }
    });
    ws = new WebSocket(tab.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => { ws.addEventListener('open', resolve, { once: true }); ws.addEventListener('error', reject, { once: true }); });
    const pending = new Map();
    let count = 0;
    ws.addEventListener('message', ({ data }) => {
      const msg = JSON.parse(data);
      if (msg.method === 'Runtime.exceptionThrown') report.exceptions.push(msg.params.exceptionDetails.text);
      if (msg.id && pending.has(msg.id)) {
        const { resolve, reject } = pending.get(msg.id);
        pending.delete(msg.id);
        if (msg.error) reject(Error(JSON.stringify(msg.error)));
        else resolve(msg.result);
      }
    });
    send = (method, params = {}) => new Promise((resolve, reject) => {
      const id = ++count;
      pending.set(id, { resolve, reject });
      ws.send(JSON.stringify({ id, method, params }));
    });
    await send('Runtime.enable');
    const js = async (expression) => {
      const response = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
      if (response.exceptionDetails) throw Error(response.exceptionDetails.exception?.description || response.exceptionDetails.text);
      return response.result.value;
    };
    const authToken = await wait('desktop auth token', () => js('window.mdcAuth?.getToken?.()'));
    const api = async (route, body, method = body === undefined ? 'GET' : 'POST') => {
      const init = { method, headers: { 'content-type': 'application/json', 'x-mdc-token': authToken }, body: body === undefined ? undefined : JSON.stringify(body) };
      const res = await js(`(async() => { const r = await fetch(${JSON.stringify('/api/' + route)}, ${JSON.stringify(init)}); return { status: r.status, data: await r.json() }; })()`);
      assert.ok(res.status < 300, route + ' ' + res.status + ' ' + (res.data.error || ''));
      return res.data;
    };
    const click = async (selector) => {
      const point = await js(`(() => {
        const el = document.querySelector(${JSON.stringify(selector)});
        if (!el) throw Error('Missing element');
        el.scrollIntoView({ block: 'center' });
        const rect = el.getBoundingClientRect();
        return {x: rect.x + rect.width / 2, y: rect.y + rect.height / 2};
      })()`);
      for (const type of ['mousePressed','mouseReleased']) {
        await send('Input.dispatchMouseEvent', { ...point, type, button: 'left', clickCount: 1 });
      }
    };
    const see = (selector, value) => wait(value, () => js(`document.querySelector(${JSON.stringify(selector)})?.textContent.includes(${JSON.stringify(value)})`));
    const shot = async (name) => {
      await delay(180);
      const result = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
      fs.writeFileSync(path.join(evidence, name + '.png'), Buffer.from(result.data, 'base64'));
      report.images.push(name);
    };
    await wait('authenticated UI', async () => {
      try { return (await api('projects')).items; } catch { return false; }
    });
    report.startupMs = Date.now() - start;
    report.pid = app.pid;
    if (phase !== 'initial') {
      const baseline = JSON.parse(fs.readFileSync(path.join(evidence, 'initial.json'), 'utf8'));
      assert.notEqual(baseline.pid, report.pid);
      assert.ok((await api('projects')).items.some((item) => item.id === baseline.projectId));
      assert.ok((await api('settings')).agents.some((item) => item.id === baseline.agentId && item.lifecycle === 'ENABLED'));
      assert.equal((await api('orchestrator/runs/' + baseline.runId)).run.status, 'completed');
      report.persisted = { projectId: baseline.projectId, agentId: baseline.agentId, runId: baseline.runId };
      await shot(phase + '-persisted');
      return;
    }

    await wait('onboarding initialized', () => js('!document.querySelector("#stOnboarding").hidden'));
    await click('#stOnboardingSkip');
    await wait('onboarding dismissed', () => js('document.querySelector("#stOnboarding").hidden'));
    const os = await api('system');
    assert.ok(os);
    for (const [name, hash] of [['home','overview'],['projects','my-projects'],['tasks','development-tasks'],['workspace','devopsWorkspace'],
      ['engineering','engineeringCenter'],['settings','settingsCenter'],['manual','manualCenter']]) {
      await click(`.nav a[href="#${hash}"]`);
      await wait(hash, () => js(`location.hash === '#${hash}'`));
      report.pages.push(name);
      await shot('page-' + name);
    }
    await click('.nav a[href="#settingsCenter"]');
    for (const view of ['providers','agents','runtime','software']) {
      await click(`[data-st-view="${view}"]`);
      await wait(view, () => js(`!document.querySelector('[data-st-panel="${view}"]').hidden`));
      report.pages.push(view);
      await shot('settings-' + view);
    }

    const { project } = await api('projects', { name: 'Release acceptance project' });
    report.projectId = project.id;
    const git = path.join(path.dirname(exe), 'resources/app/runtime/git/cmd/git.exe');
    const smoke = "require('node:test')('installed fixture', () => {});\n";
    fs.writeFileSync(path.join(project.rootPath, 'smoke.test.js'), smoke);
    for (const args of [['add','smoke.test.js'],['-c','user.name=Release QA','-c','user.email=release@example.invalid','commit','-m','acceptance fixture']]) {
      execFileSync(git, ['-C', project.rootPath, ...args], { stdio: 'ignore' });
    }
    const { provider } = await api('settings/providers', { name: 'Release Scripted', kind: 'scripted' });
    const { agent } = await api('settings/agents', { name: 'Release Worker', role: 'worker', providerId: provider.id,
      modelId: provider.models[0].id, capabilities: ['development'], permissions: ['project.read','file.read','file.write','git'] });
    await api('settings/agents/' + agent.id + '/test', {});
    await api('settings/agents/' + agent.id + '/enable', {});
    report.agentId = agent.id;
    const file = 'deliverable.js';
    const { plan } = await api('manual/plans', { projectId: project.id, goal: 'Installed Scripted demo',
      plan: { summary: 'Installed Scripted demo', tasks: [{ key: 'work', title: 'Installed real worker', description: 'Package acceptance',
        role: 'worker', agentProfileId: agent.id, dependsOn: [], fileClaims: [file],
        acceptance: { file: 'node', args: ['--test','smoke.test.js'], display: 'node --test smoke.test.js' },
        payload: { files: [{ path: file, content: 'module.exports = 42;\n' }] } }] } });
    await js("history.replaceState(null, '', '/?test=1#manualCenter'); dispatchEvent(new HashChangeEvent('hashchange'));");
    await click('#mcRefresh');
    await see('#mcPlanSelect', plan.goal);
    await click('[data-mc-action="approve"]');
    await see('#mcApprovalState', '已批准');
    await click('[data-mc-task="approve"]');
    await see('#mcApprovalState', '1/1');
    await click('[data-mc-action="execute"]');
    await see('#mcRunState', '已完成');
    report.runId = (await api('manual/plans/' + plan.id)).plan.execution.runId;
    const completed = await api('orchestrator/runs/' + report.runId + '/workspace');
    assert.equal(completed.run.status, 'completed');
    assert.equal(completed.workers.length, 1);
    assert.equal(completed.workers[0].agentProfileId, agent.id);
    assert.equal(completed.workers[0].provider, 'scripted');
    report.worker = { id: completed.workers[0].workerId, pid: completed.workers[0].pid, status: completed.workers[0].status };
    await send('Page.reload');
    await see('#mcRunState', '已完成');
    for (const theme of ['light','dark']) {
      for (let step = 0; step < 3 && await js('document.body.dataset.theme') !== theme; step++) await click('#mcTheme');
      assert.equal(await js('document.body.dataset.theme'), theme);
      for (const [width,height] of [[1280,800],[1440,900],[1920,1080]]) {
        await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
        const dimensions = await js('({width:innerWidth,height:innerHeight,scroll:document.documentElement.scrollWidth})');
        assert.deepEqual(dimensions, { width,height,scroll:width });
        await shot(theme + '-' + width + 'x' + height);
      }
    }
    assert.deepEqual(report.exceptions, []);
  } finally {
    if (send) await Promise.race([send('Browser.close').catch(() => {}), delay(1500)]);
    ws?.close();
    await delay(400);
    if (app.exitCode === null) app.kill();
  }
}

run().then(() => { report.ok = true; }).catch((error) => { report.ok = false; report.error = error.stack; console.error(error); process.exitCode = 1; })
  .finally(() => { fs.writeFileSync(evidenceFile, JSON.stringify(report, null, 2) + '\n'); });
