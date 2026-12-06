'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');
const { execFileSync, spawn } = require('node:child_process');
const { setTimeout: delay } = require('node:timers/promises');
const repo = path.resolve(__dirname, '..');

async function driver() {
  const { startServer } = require('../dist/src/server');
  const evidence = path.resolve(process.argv[2] || 'docs/evidence/ui-03-ai-workspace');
  fs.mkdirSync(evidence, { recursive: true });
  for (const outcome of ['success', 'failure']) {
    const baseDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mdc-ui03-'));
    const projectDir = path.join(baseDir, 'project');
    fs.mkdirSync(projectDir);
    fs.writeFileSync(path.join(projectDir, 'app.js'), 'module.exports = 1;\n');
    fs.writeFileSync(path.join(projectDir, 'legacy.js'), 'module.exports = "original";\n');
    fs.writeFileSync(path.join(projectDir, 'app.test.js'), `const test = require('node:test');
const assert = require('node:assert/strict');
test('valid app value', async () => {
  const value = require('./app');
  await new Promise(resolve => setTimeout(resolve, 1600));
  assert.ok(value === 1 || value === 2);
});
`);
    const git = (...args) => execFileSync('git', args, { cwd: projectDir, stdio: 'ignore' });
    git('init', '-b', 'main');
    git('config', 'user.name', 'UI-03 fixture');
    git('config', 'user.email', 'fixture@example.invalid');
    git('add', '.');
    git('commit', '-m', 'Seed');
    // Worktree-only Git fixtures exercise the Added/Deleted display before development.
    fs.unlinkSync(path.join(projectDir, 'legacy.js'));
    fs.writeFileSync(path.join(projectDir, 'draft.js'), 'module.exports = "draft";\n');
    const server = await startServer({
      port: 0, baseDir, dashboardDir: path.join(repo, 'dashboard'),
      scriptedOnly: {
        workerMode: true,
        payloads: { 'app.js': 'module.exports = 0;\n', 'notes.js': 'module.exports = "ready";\n' },
        fixPayloads: { 'app.js': outcome === 'success' ? 'module.exports = 2;\n' : 'module.exports = 3;\n' },
      },
    });
    try {
      const project = server.store.createProject({ name: outcome === 'success' ? '协作验收项目' : '失败路径验收项目', rootPath: projectDir, baseBranch: 'main' });
      const guards = [];
      for (const provider of ['deepseek', 'openai', 'qwen', 'codex']) {
        const response = await fetch(server.url + '/api/orchestrator/runs', {
          method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ projectId: project.id, goal: 'Guard probe', provider }),
        });
        assert.equal(response.status, 403);
        guards.push({ provider, status: response.status });
      }
      const config = path.join(baseDir, 'electron.json');
      fs.writeFileSync(config, JSON.stringify({ url: server.url, outcome, evidence, projectId: project.id, guards, profile: path.join(baseDir, 'profile') }));
      const env = { ...process.env };
      delete env.ELECTRON_RUN_AS_NODE;
      const child = spawn(path.join(repo, 'node_modules', 'electron', 'dist', 'electron.exe'), [__filename, config], { env, stdio: 'inherit' });
      const [code] = await once(child, 'exit');
      assert.equal(code, 0, outcome);
    } finally {
      fs.copyFileSync(path.join(baseDir, 'data', 'events.jsonl'), path.join(evidence, outcome + '-events.jsonl'));
      server.server.closeAllConnections();
      await server.close();
    }
  }
}

async function electron() {
  const { app, BrowserWindow } = require('electron');
  const cfg = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
  assert.match(cfg.url, /^http:\/\/127\.0\.0\.1:\d+$/);
  fs.mkdirSync(cfg.profile, { recursive: true });
  app.setPath('userData', cfg.profile);
  app.setPath('sessionData', cfg.profile);
  await app.whenReady();
  const evidence = { electron: process.versions.electron, project: cfg.projectId, guards: cfg.guards, actions: [], images: [] };
  const save = (name) => path.join(cfg.evidence, name);
  const win = new BrowserWindow({ width: 1440, height: 900, webPreferences: { sandbox: true } });
  win.removeMenu();
  try {
    await win.loadURL(cfg.url);
    const wc = win.webContents;
    wc.debugger.attach('1.3');
    const cdp = (method, params) => wc.debugger.sendCommand(method, params);
    const js = (code) => wc.executeJavaScript(code);
    const get = async (route) => {
      const response = await fetch(cfg.url + '/api/' + route);
      assert.equal(response.status, 200, route);
      return response.json();
    };
    async function wait(check, label) {
      for (let i = 0; i < 250; i += 1) {
        const value = await check();
        if (value) return value;
        await delay(100);
      }
      throw new Error('Timed out: ' + label);
    }
    const see = (selector, value) => wait(() => js(`document.querySelector(${JSON.stringify(selector)})?.textContent.includes(${JSON.stringify(value)})`), value);
    const click = async (selector) => {
      const point = await js(`(() => {
        const element = document.querySelector(${JSON.stringify(selector)});
        if (!element) throw new Error('Missing click target');
        element.scrollIntoView({ block: 'center', behavior: 'instant' });
        const rect = element.getBoundingClientRect();
        return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
      })()`);
      for (const type of ['mousePressed', 'mouseReleased']) {
        await cdp('Input.dispatchMouseEvent', { ...point, type, button: 'left', clickCount: 1 });
      }
    };
    const shot = async (name, matrix = false) => {
      await js('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
      await delay(300);
      const geometry = await js('({ width: innerWidth, scroll: document.documentElement.scrollWidth, main: document.querySelector(".main").clientWidth, mainScroll: document.querySelector(".main").scrollWidth, theme: document.body.dataset.theme, visible: !document.querySelector("#aiWorkspace").hidden })');
      assert.ok(geometry.visible);
      if (matrix) {
        assert.ok(geometry.width + 1 >= geometry.scroll, JSON.stringify(geometry));
        assert.ok(geometry.main + 1 >= geometry.mainScroll, JSON.stringify(geometry));
      }
      evidence.images.push({ name, bounds: win.getBounds(), ...geometry });
      fs.writeFileSync(save(name + '.png'), (await wc.capturePage()).toPNG());
    };
    await cdp('Network.enable');
    wc.debugger.on('message', (_event, method, data) => {
      if (method === 'Network.responseReceived' && /\/api\/(orchestrator\/runs|projects\/[^/]+\/(file|files|diff)|workers\/[^/]+\/logs)/.test(data.response.url)) {
        const url = new URL(data.response.url);
        if (!url.pathname.endsWith('/workspace')) evidence.actions.push({ path: url.pathname + url.search, status: data.response.status });
      }
    });
    await wait(() => js('!document.querySelector("#stOnboarding").hidden'), 'settings onboarding');
    await click('#stOnboardingSkip');
    await wait(() => js('document.querySelector("#stOnboarding").hidden'), 'dismiss onboarding');
    await click('.nav a[href="#devopsWorkspace"]');
    await see('#wsGitSummary', '新增 1');
    await see('#wsGitSummary', '删除 1');
    await click('[data-ws="file"][data-id="legacy.js"]');
    await see('#wsCode', '文件已删除');
    await click('[data-ws="file"][data-id="draft.js"]');
    await see('#wsCode', 'draft');
    await click('.nav a[href="#overview"]');
    await wait(() => js('document.querySelector("#homeProject").options.length > 1'), 'isolated project selector');
    await click('#homeGoal');
    await cdp('Input.insertText', { text: '调整 app.js；新增 notes.js' });
    await click('#homeStartTask');
    const run = await wait(async () => (await get('orchestrator/runs')).runs[0], 'created Run');
    evidence.runId = run.id;
    const state = () => get('orchestrator/runs/' + run.id + '/workspace');
    await click('.nav a[href="#devopsWorkspace"]');
    if (!await js('document.querySelector("#wsRun").value')) await click('#wsRefresh');
    await see('#wsRunTitle', '调整 app.js');
    const parallel = await wait(async () => {
      const data = await state();
      return data.workers.filter((worker) => worker.status === 'running').length >= 2 && data;
    }, 'two actual parallel Workers');
    evidence.parallel = parallel.workers.map(({ workerId, taskId, runId, status, pid }) => ({ workerId, taskId, runId, status, pid }));
    assert.equal(new Set(evidence.parallel.map((worker) => worker.pid)).size, 2);
    await wait(() => js(`document.querySelectorAll('[data-role="worker"] [data-state="running"]').length === 2`), 'parallel canvas');
    if (cfg.outcome === 'success') {
      await shot('parallel-developers');
      await click('[data-ws="pause"]');
      await see('#wsRunControl', '已暂停');
      await shot('paused');
      await click('[data-ws="resume"]');
      await wait(async () => (await state()).run.events.some((event) => event.stage === 'control' && event.message === '已恢复'), 'resume event');
    }
    const fixing = await wait(async () => {
      const data = await state();
      return data.tasks.some((task) => task.role === 'fixer' && task.status === 'Running') && data;
    }, 'Fixer running after rejected review');
    const failedTask = fixing.tasks.find((task) => task.role === 'worker' && task.fileClaims.includes('app.js'));
    assert.ok(fixing.reviews.some((review) => review.taskId === failedTask.id && !review.approved));
    assert.ok(fixing.tests.some((test) => test.taskId === failedTask.id && test.exitCode === 1));
    await wait(() => js(`Boolean(document.querySelector('[data-role="fixer"] [data-state="running"]'))`), 'Fixer canvas status');
    await shot(cfg.outcome + '-fixer');
    await click(`[data-ws="task-files"][data-id="${failedTask.id}"]`);
    await see('#wsFileTitle', 'app.js');
    await see('#wsCode', 'module.exports');
    assert.equal(await js('document.querySelector("#wsFileScope").value'), failedTask.id);
    await js(`(() => {
      const scope = document.querySelector('#wsFileScope');
      scope.value = '';
      scope.dispatchEvent(new Event('change', { bubbles: true }));
    })()`);
    const final = await wait(async () => {
      const data = await state();
      return data.run.finishedAt && data;
    }, 'finished Run');
    evidence.final = final;
    assert.ok(final.workers.every((worker) => worker.provider === 'scripted'));
    assert.equal(final.run.status, cfg.outcome === 'success' ? 'completed' : 'failed');
    if (cfg.outcome === 'success') {
      const fixer = final.tasks.find((task) => task.role === 'fixer');
      assert.ok(final.reviews.some((review) => review.taskId === fixer.id && review.approved));
      assert.equal(final.run.reportSummary.integration.test.exitCode, 0);
      assert.ok(final.run.reportSummary.integration.commit);
      await see('#wsDelivery', '交付已确认');
      await see('#wsFiles', 'app.js');
      await click('#wsFileSearch');
      await cdp('Input.insertText', { text: 'app.js' });
      await wait(() => js('document.querySelectorAll("#wsFiles button").length === 1'), 'file search');
      await click('[data-ws="file"][data-id="app.js"]');
      await see('#wsCode', 'module.exports = 2');
      assert.ok(await js('document.querySelector("#wsCode .ws-syntax-number")'));
      await click('#wsDiffDetails > summary');
      await click('#wsDiff details > summary');
      await see('#wsDiff', '+module.exports = 2;');
      await shot('delivery-diff');
      if (!await js('document.querySelector("#wsAdvanced").open')) await click('#wsAdvanced > summary');
      await see('#wsTechnical', '退出码 0');
      await click('#wsTechnical [data-ws="logs"]');
      await wait(() => js('document.querySelector("#wsWorkerLog").textContent.includes("Worker") || document.querySelector("#wsWorkerLog").textContent.includes("task.")'), 'Worker log output');
      await shot('advanced-logs');
      await click('#wsAdvanced > summary');
      for (const [width, height] of [[1280, 800], [1440, 900], [1920, 1080]]) {
        win.setBounds({ x: 0, y: 0, width, height });
        for (const theme of ['light', 'dark']) {
          for (let i = 0; i < 3 && await js('document.body.dataset.theme') !== theme; i += 1) await click('#themeToggle');
          assert.equal(await js('document.body.dataset.theme'), theme);
          await js('document.querySelector(".main").scrollTop = 0');
          await shot(theme + '-' + width + 'x' + height, true);
        }
      }
    } else {
      assert.ok(!final.run.reportSummary.integration?.attempted);
      await see('#wsNext', '修复任务未通过验收');
      await shot('failure-result');
    }
    evidence.ok = true;
  } catch (error) {
    evidence.error = error.stack;
    console.error(error);
  } finally {
    win.destroy();
    fs.writeFileSync(save(cfg.outcome + '-interaction.json'), JSON.stringify(evidence, null, 2));
    app.exit(evidence.ok ? 0 : 1);
  }
}

(process.versions.electron ? electron() : driver()).catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
