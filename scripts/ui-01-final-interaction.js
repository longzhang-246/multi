'use strict';

// Launch with Electron, not Node. The fixture owns every persistent path.
const { app, BrowserWindow } = require('electron');
const assert = require('node:assert/strict');
const { execFileSync, fork } = require('node:child_process');
const { once } = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');

const baseDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mdc-ui01-'));
const profile = path.join(baseDir, 'electron');
fs.mkdirSync(profile);
app.setPath('userData', profile);
app.setPath('sessionData', profile);
const evidence = path.resolve(process.argv[2] || path.join(baseDir, 'evidence'));
fs.mkdirSync(evidence, { recursive: true });
const result = { baseDir, profile, electron: process.versions.electron, requests: [] };

async function until(check) {
  for (let attempt = 0; attempt < 240; attempt += 1) {
    const value = await check();
    if (value) return value;
    await delay(125);
  }
  throw new Error('Timed out waiting for Electron or backend state');
}

app.whenReady().then(async () => {
  let backend;
  let win;
  try {
    const projectDir = path.join(baseDir, 'project');
    fs.mkdirSync(projectDir);
    fs.writeFileSync(path.join(projectDir, 'app.js'), 'module.exports = 1;\n');
    fs.writeFileSync(path.join(projectDir, 'app.test.js'), "require('node:assert/strict').equal(require('./app'), 2);\n");
    const git = (...args) => execFileSync('git', args, { cwd: projectDir, stdio: 'ignore' });
    git('init', '-b', 'main');
    git('add', '.');
    git('config', 'user.name', 'UI fixture');
    git('config', 'user.email', 'ui@example.invalid');
    git('commit', '-m', 'Seed');
    const node = process.env.MDC_UI01_NODE;
    assert.ok(node && path.isAbsolute(node), 'Set MDC_UI01_NODE to the absolute Node executable');
    backend = fork(path.join(__dirname, 'ui-01-scripted-server.js'), [baseDir], { execPath: node });
    const [{ url, project }] = await once(backend, 'message', { signal: AbortSignal.timeout(10000) });
    assert.ok(url, 'Scripted-only backend did not start');
    const server = { url };
    const get = (route) => fetch(url + route).then((response) => response.json());
    result.project = { id: project.id, name: project.name };
    const endpoint = '/api/orchestrator/runs';
    result.guards = [];
    for (const body of [{ provider: 'deepseek' }, { provider: 'openai' }, { provider: 'qwen' }, { provider: 'codex' }, { plannerMode: 'ai' }, { fallbackOrder: ['qwen'] }]) {
      const response = await fetch(server.url + endpoint, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ goal: 'Guard probe', projectId: project.id, ...body }),
      });
      result.guards.push({ body, status: response.status, response: await response.json() });
      assert.equal(response.status, 403);
    }
    const health = await fetch(server.url + '/api/health').then((response) => response.json());
    result.providers = health.providers;
    assert.deepEqual(Object.values(health.providers).filter((provider) => provider.available).map((provider) => provider.id), ['scripted']);

    win = new BrowserWindow({ width: 1440, height: 900, webPreferences: { contextIsolation: true, sandbox: true } });
    win.removeMenu();
    const wc = win.webContents;
    const command = (method, params) => wc.debugger.sendCommand(method, params);
    const js = (code) => wc.executeJavaScript(code);
    const screenshot = async (name) => {
      await js('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
      fs.writeFileSync(path.join(evidence, name + '.png'), (await wc.capturePage()).toPNG());
    };
    await Promise.race([
      win.loadURL(server.url),
      delay(10000).then(() => { throw new Error('Electron loadURL timed out'); }),
    ]);
    result.window = { title: win.getTitle(), visible: win.isVisible(), bounds: win.getBounds(), url: wc.getURL() };
    wc.debugger.attach('1.3');
    await Promise.race([
      command('Network.enable'),
      delay(10000).then(() => { throw new Error('Electron CDP Network.enable timed out'); }),
    ]);
    const requests = new Map();
    wc.debugger.on('message', (_event, method, data) => {
      if (method === 'Network.requestWillBeSent' && data.request.method === 'POST' && data.request.url === server.url + endpoint) {
        const entry = { requestId: data.requestId, body: JSON.parse(data.request.postData) };
        result.requests.push(entry);
        requests.set(data.requestId, entry);
      }
      if (method === 'Network.responseReceived' && requests.has(data.requestId)) {
        requests.get(data.requestId).status = data.response.status;
      }
      if (method === 'Network.loadingFinished' && requests.has(data.requestId)) {
        void command('Network.getResponseBody', { requestId: data.requestId }).then(({ body }) => {
          const response = JSON.parse(body);
          requests.get(data.requestId).response = { runId: response.runId, status: response.run?.status, error: response.error };
        }).catch(() => {});
      }
    });
    const point = (selector) => js(`(() => {
      const element = document.querySelector(${JSON.stringify(selector)});
      element.scrollIntoView({ block: 'center' });
      const rect = element.getBoundingClientRect();
      return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
    })()`);
    const click = async (selector, count = 1) => {
      const position = await point(selector);
      for (let index = 1; index <= count; index += 1) {
        await command('Input.dispatchMouseEvent', { ...position, type: 'mousePressed', button: 'left', clickCount: index });
        await command('Input.dispatchMouseEvent', { ...position, type: 'mouseReleased', button: 'left', clickCount: index });
      }
    };
    await until(() => js('document.querySelector("#homeProject").options.length === 3'));
    result.initialProject = await js('document.querySelector("#homeProject").value');
    assert.notEqual(result.initialProject, project.id);
    await js('document.querySelector("#homeProject").focus()');
    await command('Input.dispatchKeyEvent', { type: 'keyDown', key: 'ArrowDown', code: 'ArrowDown', windowsVirtualKeyCode: 40 });
    await command('Input.dispatchKeyEvent', { type: 'keyUp', key: 'ArrowDown', code: 'ArrowDown', windowsVirtualKeyCode: 40 });
    await until(() => js(`document.querySelector("#homeProject").value === ${JSON.stringify(project.id)}`));
    const goal = '修改 app.js，使其导出数值 2';
    await click('#homeGoal');
    await command('Input.insertText', { text: goal });
    assert.equal(await js('document.querySelector("#homeGoal").value'), goal);
    await screenshot('01-project-and-goal');
    await click('#homeStartTask', 2);
    const accepted = await until(() => result.requests[0]?.response);
    assert.equal(result.requests[0].status, 202);
    assert.deepEqual(result.requests[0].body, { goal, projectId: project.id });
    const run = await until(async () => {
      const { run: current } = await get(endpoint + '/' + accepted.runId);
      return ['completed', 'failed', 'blocked'].includes(current?.status) && current;
    });
    const state = await get('/api/state');
    const tasks = state.tasks.filter((task) => task.projectId === project.id);
    const usage = (await get('/api/usage')).usage;
    result.backend = { run, tasks, usage, testResults: state.testResults };
    assert.ok(usage.every((row) => row.provider === 'scripted'));
    assert.ok(tasks.some((task) => task.orchestrationId === run.id && task.provider === 'scripted'));
    assert.equal(run.status, 'completed', JSON.stringify(run.events));
    result.homeStatus = await until(async () => {
      const value = await js('document.querySelector("#homeRunStatus").textContent');
      return value.includes('completed') && value;
    });
    assert.ok(result.homeStatus.includes(goal));
    assert.equal(result.requests.length, 1);
    assert.equal((await get(endpoint)).runs.length, 1);
    await screenshot('02-created-run');

    // Change only the project ID on the wire to produce a real backend 404.
    await command('Fetch.enable', { patterns: [{ urlPattern: server.url + endpoint, requestStage: 'Request' }] });
    wc.debugger.on('message', (_event, method, data) => {
      if (method !== 'Fetch.requestPaused') return;
      const body = JSON.parse(data.request.postData);
      body.projectId = 'missing-ui01-fixture-project';
      result.failureRequestOverride = { projectId: body.projectId };
      void command('Fetch.continueRequest', { requestId: data.requestId, postData: Buffer.from(JSON.stringify(body)).toString('base64') });
    });
    await click('#homeGoal');
    await command('Input.insertText', { text: '验证创建任务失败提示' });
    await click('#homeStartTask');
    result.errorToast = await until(() => js('(() => { const el = document.querySelector("#toast"); return !el.hidden && el.textContent.includes("创建失败") && el.textContent; })()'));
    assert.equal(result.errorToast, '创建失败: 项目不存在');
    await screenshot('03-server-error');
    await until(() => result.requests[1]?.response);
    assert.equal(result.requests[1].status, 404);
    assert.equal((await get(endpoint)).runs.length, 1);
    result.ok = true;
  } catch (error) {
    result.error = error.stack;
    console.error(error);
  } finally {
    win?.destroy();
    const eventsPath = path.join(baseDir, 'data', 'events.jsonl');
    if (fs.existsSync(eventsPath)) fs.copyFileSync(eventsPath, path.join(evidence, 'backend-events.jsonl'));
    fs.writeFileSync(path.join(evidence, 'interaction.json'), JSON.stringify(result, null, 2));
    if (backend?.connected) backend.disconnect();
    app.exit(result.ok ? 0 : 1);
  }
});
