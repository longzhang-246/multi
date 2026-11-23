'use strict';

const { app, BrowserWindow } = require('electron');
const assert = require('node:assert/strict');
const { execFileSync, fork } = require('node:child_process');
const { once } = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mdc-ui02-'));
const profile = path.join(root, 'profile');
fs.mkdirSync(profile);
app.setPath('userData', profile);
app.setPath('sessionData', profile);
const evidenceDir = path.resolve(process.argv[2] || path.join(root, 'evidence'));
fs.mkdirSync(evidenceDir, { recursive: true });
const evidence = { electron: process.versions.electron, checks: [], screenshots: [], requests: [] };

async function waitFor(check, name) {
  for (let attempt = 0; attempt < 160; attempt += 1) {
    const result = await check();
    if (result) return result;
    await delay(125);
  }
  throw new Error('Timed out: ' + name);
}

app.whenReady().then(async () => {
  let backend;
  let window;
  try {
    const projectDir = path.join(root, 'project');
    fs.mkdirSync(projectDir);
    fs.writeFileSync(path.join(projectDir, 'app.js'), 'module.exports = 1;\n');
    fs.writeFileSync(path.join(projectDir, 'app.test.js'), "require('node:assert/strict').equal(require('./app'), 2);\n");
    const git = (...args) => execFileSync('git', args, { cwd: projectDir, stdio: 'ignore' });
    git('init', '-b', 'main');
    git('config', 'user.name', 'UI fixture');
    git('config', 'user.email', 'ui@example.invalid');
    git('add', '.');
    git('commit', '-m', 'Seed');
    const node = process.env.MDC_UI01_NODE;
    assert.ok(node && path.isAbsolute(node), 'Set MDC_UI01_NODE to the absolute Node executable');
    backend = fork(path.join(__dirname, 'ui-01-scripted-server.js'), [root], { execPath: node });
    const [{ url, project }] = await once(backend, 'message', { signal: AbortSignal.timeout(10000) });
    const read = (route) => fetch(url + '/api/' + route).then((r) => r.json());
    window = new BrowserWindow({ width: 1440, height: 900, autoHideMenuBar: true, webPreferences: { sandbox: true } });
    window.removeMenu();
    const wc = window.webContents;
    await window.loadURL(url);
    wc.debugger.attach('1.3');
    const cdp = (method, params) => wc.debugger.sendCommand(method, params);
    const js = (code) => wc.executeJavaScript(code);
    await cdp('Network.enable');
    wc.debugger.on('message', (_event, method, data) => {
      if (method === 'Network.responseReceived' && /\/api\/(projects|tasks|orchestrator\/runs)(?:\/|\?|$)/.test(data.response.url)) {
        evidence.requests.push({ path: new URL(data.response.url).pathname, query: new URL(data.response.url).search, status: data.response.status });
      }
    });
    const click = async (selector) => {
      const point = await js(`(() => {
        const element = document.querySelector(${JSON.stringify(selector)});
        if (!element) throw new Error('Missing target');
        element.scrollIntoView({ block: 'center' });
        const rect = element.getBoundingClientRect();
        return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
      })()`);
      for (const type of ['mousePressed', 'mouseReleased']) {
        await cdp('Input.dispatchMouseEvent', { ...point, type, button: 'left', clickCount: 1 });
      }
    };
    const type = async (selector, value) => {
      await click(selector);
      await cdp('Input.insertText', { text: value });
    };
    const content = (selector, expected) => waitFor(() => js(`document.querySelector(${JSON.stringify(selector)})?.textContent.includes(${JSON.stringify(expected)})`), expected);
    const select = async (selector, value) => {
      await js(`(() => {
        const element = document.querySelector(${JSON.stringify(selector)});
        element.value = ${JSON.stringify(value)};
        element.dispatchEvent(new Event('change', { bubbles: true }));
      })()`);
    };
    const paint = () => js('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
    const screenshot = async (name) => {
      await paint();
      const metrics = await js('({ width: innerWidth, height: innerHeight, scrollWidth: document.documentElement.scrollWidth, mainWidth: document.querySelector(".main").clientWidth, mainScroll: document.querySelector(".main").scrollWidth, theme: document.body.dataset.theme })');
      assert.ok(metrics.scrollWidth <= metrics.width + 1, JSON.stringify(metrics));
      assert.ok(metrics.mainScroll <= metrics.mainWidth + 1, JSON.stringify(metrics));
      evidence.screenshots.push({ name, bounds: window.getBounds(), ...metrics });
      fs.writeFileSync(path.join(evidenceDir, name + '.png'), (await wc.capturePage()).toPNG());
    };

    await click('.nav a[href="#development-tasks"]');
    await content('#managementResults', '还没有开发任务');
    evidence.checks.push('empty-task-list');
    await click('.nav a[href="#my-projects"]');
    await content('#managementResults', project.name);
    await click('#managementNew');
    await type('[name="name"]', '产品体验项目');
    await type('[name="description"]', '用于核对项目创建、搜索和任务关联。');
    await click('#managementCreate [type="submit"]');
    await content('#managementResults', '产品体验项目');
    const created = await read('projects?q=' + encodeURIComponent('产品体验项目'));
    assert.equal(created.total, 1);
    assert.equal(created.items[0].description, '用于核对项目创建、搜索和任务关联。');
    evidence.created = created.items[0];
    evidence.checks.push('project-created-and-persisted');
    await click('[data-action="back"]');
    await select('#managementSort', 'name');
    await type('#managementSearch', '产品体验');
    await content('#managementResults', '产品体验项目');
    await waitFor(() => js('document.querySelectorAll(".management-card").length === 1'), 'project search filtered');
    assert.ok(evidence.requests.some((request) => request.path === '/api/projects' && request.query.includes('sort=name')));
    evidence.checks.push('project-sort-and-search');

    await click('.nav a[href="#overview"]');
    await waitFor(() => js(`[...document.querySelector('#homeProject').options].some(option => option.value === ${JSON.stringify(project.id)})`), 'home project option');
    await select('#homeProject', project.id);
    await type('#homeGoal', '修改 app.js，使其导出数值 2');
    await click('#homeStartTask');
    await content('#homeRunStatus', 'completed');
    const runs = await read('orchestrator/runs');
    assert.equal(runs.runs.length, 1);
    assert.equal(runs.runs[0].providerOverride, 'scripted');
    evidence.runId = runs.runs[0].id;
    await click('.nav a[href="#development-tasks"]');
    await content('#managementResults', '修改 app.js');
    await select('#managementProject', project.id);
    await click('[data-group="failed"]');
    await content('#managementResults', '没有匹配的结果');
    await click('[data-group="completed"]');
    await content('#managementResults', '修改 app.js');
    await type('#managementSearch', 'app.js');
    const tasks = await read('tasks?projectId=' + project.id + '&group=completed&q=app.js');
    const task = tasks.items.find((item) => item.title.includes('app.js'));
    assert.ok(task);
    evidence.taskId = task.id;
    await click(`[data-action="task"][data-id="${task.id}"]`);
    await content('#managementResults', '编排已完成');
    assert.equal(await js('document.querySelectorAll(".management-timeline li").length'), 7);
    assert.equal(await js('document.querySelector(".management-detail details").open'), false);
    await screenshot('task-detail');
    await click('.management-detail summary');
    await content('.management-detail details', task.id);
    await click('[data-action="diff"]');
    await content('#managementDiff', 'app.js');
    evidence.checks.push('real-task-filters-detail-and-diff');
    await screenshot('task-advanced');
    await click('[data-action="workspace"]');
    await waitFor(() => js(`document.body.dataset.uiMode === 'devops' && document.querySelector('#devopsProjectSelect').value === ${JSON.stringify(project.id)}`), 'open corresponding project');
    evidence.checks.push('task-to-project-workspace');

    for (const [width, height] of [[1280, 800], [1440, 900], [1920, 1080]]) {
      window.setBounds({ x: 0, y: 0, width, height });
      for (const theme of ['light', 'dark']) {
        for (let tries = 0; tries < 3 && await js('document.body.dataset.theme') !== theme; tries += 1) await click('#themeToggle');
        assert.equal(await js('document.body.dataset.theme'), theme);
        await click('.nav a[href="#my-projects"]');
        await content('#managementResults', '产品体验项目');
        await screenshot(`projects-${theme}-${width}x${height}`);
        await click('.nav a[href="#development-tasks"]');
        await content('#managementResults', '修改 app.js');
        await screenshot(`tasks-${theme}-${width}x${height}`);
      }
    }
    const failList = (_event, method, data) => {
      if (method === 'Fetch.requestPaused') void cdp('Fetch.failRequest', { requestId: data.requestId, errorReason: 'Failed' });
    };
    wc.debugger.on('message', failList);
    await cdp('Fetch.enable', { patterns: [{ urlPattern: url + '/api/projects?*' }] });
    await click('.nav a[href="#my-projects"]');
    await content('#managementResults', '重试');
    await cdp('Fetch.disable');
    wc.debugger.off('message', failList);
    await click('[data-action="reload"]');
    await content('#managementResults', '产品体验项目');
    evidence.checks.push('project-list-network-error-and-retry');
    evidence.ok = true;
  } catch (error) {
    evidence.error = error.stack;
    console.error(error);
  } finally {
    window?.destroy();
    if (backend?.connected) backend.disconnect();
    fs.writeFileSync(path.join(evidenceDir, 'interaction.json'), JSON.stringify(evidence, null, 2));
    app.exit(evidence.ok ? 0 : 1);
  }
});
