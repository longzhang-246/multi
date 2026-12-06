'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');
const { execFileSync, spawn } = require('node:child_process');
const { setTimeout: delay } = require('node:timers/promises');
const repo = path.resolve(__dirname, '..');

function git(root, args) { execFileSync('git', ['-C', root, ...args], { stdio: 'ignore' }); }

async function driver() {
  const { startServer } = require('../dist/src/server');
  const { StateStore } = require('../dist/src/core/store');
  const evidence = path.resolve(process.argv[2] || 'docs/evidence/ui-05-p2-02-manual-collaboration');
  fs.mkdirSync(evidence, { recursive: true });
  const baseDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mdc-ui05-manual-'));
  const dataDir = path.join(baseDir, 'data');
  const projectRoot = path.join(baseDir, 'project'); fs.mkdirSync(projectRoot); fs.writeFileSync(path.join(projectRoot, 'app.js'), 'module.exports=1;\n');
  git(projectRoot, ['init', '-q', '-b', 'main']); git(projectRoot, ['config', 'user.name', 'p']); git(projectRoot, ['config', 'user.email', 'p@local']); git(projectRoot, ['add', '-A']); git(projectRoot, ['commit', '-qm', 'base']);
  const store = new StateStore(dataDir); store.load(); store.createProject({ name: '手动协作演示', rootPath: projectRoot, baseBranch: 'main' });
  const server = await startServer({ port: 0, baseDir, dataDir, dashboardDir: path.join(repo, 'dashboard') });
  try {
    const config = path.join(baseDir, 'electron.json');
    const cfg = { url: server.url, evidence, profile: path.join(baseDir, 'profile') };
    fs.writeFileSync(config, JSON.stringify(cfg));
    const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE;
    const run = async (file) => { const child = spawn(path.join(repo, 'node_modules', 'electron', 'dist', 'electron.exe'), [__filename, file], { env, stdio: 'inherit' }); const [code] = await once(child, 'exit'); assert.equal(code, 0); };
    await run(config);
    const restart = path.join(baseDir, 'restart.json');
    fs.writeFileSync(restart, JSON.stringify({ ...cfg, restart: true, profile: path.join(baseDir, 'restart-profile') }));
    await run(restart);
  } finally { server.server.closeAllConnections(); await server.close(); }
}

async function electron() {
  const { app, BrowserWindow } = require('electron');
  const cfg = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
  fs.mkdirSync(cfg.profile, { recursive: true }); app.setPath('userData', cfg.profile); app.setPath('sessionData', cfg.profile);
  await app.whenReady();
  if (cfg.restart) {
    const win = new BrowserWindow({ width: 1440, height: 900, webPreferences: { sandbox: true } }); win.removeMenu();
    try {
      await win.loadURL(cfg.url);
      const plans = await win.webContents.executeJavaScript('fetch("/api/manual/plans").then((r)=>r.json())');
      assert.ok(plans.plans.length >= 1);
      fs.writeFileSync(path.join(cfg.evidence, 'restart.json'), JSON.stringify({ ok: true, plans: plans.plans.length, version: plans.plans[0].currentVersion, status: plans.plans[0].status }, null, 2));
    } finally { win.destroy(); app.exit(0); }
    return;
  }
  const win = new BrowserWindow({ width: 1440, height: 900, webPreferences: { sandbox: true } }); win.removeMenu();
  const evidence = { ok: false, images: [], checks: [] };
  const js = (code) => win.webContents.executeJavaScript(code);
  const wait = async (check, label) => { for (let i = 0; i < 240; i += 1) { if (await check()) return; await delay(100); } throw new Error('timeout: ' + label); };
  const click = async (selector) => js(`(() => { const el=document.querySelector(${JSON.stringify(selector)}); if(!el) throw new Error('missing ${selector}'); el.click(); })()`);
  const text = (selector) => js(`document.querySelector(${JSON.stringify(selector)})?.textContent || ''`);
  const shot = async (name, matrix = false) => {
    win.webContents.invalidate(); await delay(350);
    const g = await js('({width:innerWidth,scroll:document.documentElement.scrollWidth,theme:document.body.dataset.theme})');
    if (matrix) assert.ok(g.width + 1 >= g.scroll, JSON.stringify(g));
    evidence.images.push({ name, ...g });
    if (!win.webContents.debugger.isAttached()) win.webContents.debugger.attach('1.3');
    const frame = await win.webContents.debugger.sendCommand('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
    fs.writeFileSync(path.join(cfg.evidence, name + '.png'), Buffer.from(frame.data, 'base64'));
  };
  try {
    await win.loadURL(cfg.url);
    await wait(() => js('!document.querySelector("#stOnboarding").hidden'), 'onboarding');
    await click('#stOnboardingSkip');
    await wait(() => js('document.querySelector("#stOnboarding").hidden'), 'skip');
    await click('.nav a[href="#manualCenter"]');
    await wait(() => js('document.body.hasAttribute("data-manual-page")'), 'manual route');
    await click('[data-mc-action="generate"]');
    await wait(() => js('document.querySelector("#mcProject").options.length >= 1'), 'projects');
    await js('document.querySelector("#mcGoal").value="实现 add 并补充测试"; document.querySelector("#mcGenerateForm").requestSubmit()');
    await wait(() => js('document.querySelectorAll("#mcTasks .mc-task").length >= 1'), 'plan tasks');
    evidence.checks.push('planner plan saved v1');
    await shot('manual-plan');
    await click('[data-mc-task="edit"]');
    await wait(() => js('document.querySelector("#mcEditDialog").open'), 'edit task');
    await js('document.querySelector("#mcTaskTitle").value="实现 add 模块（人工修改）"; document.querySelector("#mcTaskDesc").value="用户审核后修改的要求"; document.querySelector("#mcEditForm").requestSubmit()');
    await wait(() => js('[...document.querySelectorAll("#mcTasks .mc-task")].some((el)=>el.textContent.includes("人工修改"))'), 'task edited');
    await click('[data-mc-action="add-task"]');
    await js('document.querySelector("#mcTaskKey").value="ui-followup"; document.querySelector("#mcTaskTitle").value="补充 UI 校验"; document.querySelector("#mcTaskDesc").value="用户新增任务"; document.querySelector("#mcTaskRole").value="worker"; document.querySelector("#mcTaskFiles").value="app.js"; document.querySelector("#mcEditForm").requestSubmit()');
    await wait(() => js('[...document.querySelectorAll("#mcTasks .mc-task")].some((el)=>el.textContent.includes("补充 UI 校验"))'), 'task added');
    evidence.checks.push('edit + add tasks');
    await click('[data-mc-action="save"]');
    await wait(() => js('document.querySelector("#mcVersions").textContent.includes("v2")'), 'save v2');
    evidence.checks.push('save v2');
    await shot('manual-plan-v2');
    await click('[data-mc-action="approve"]');
    await wait(() => js('document.querySelector("#mcPlanStatus").textContent.includes("approved")'), 'approve plan');
    await click('[data-mc-task="approve"]');
    await wait(() => js('document.querySelector("#mcApprovalState").textContent.includes("1/")'), 'approve task');
    evidence.checks.push('plan/task approval');
    await shot('manual-approved');
    await win.reload();
    await wait(() => js('document.querySelector("#mcPlanStatus").textContent.includes("approved")'), 'reload status');
    await shot('manual-reloaded');
    for (const [width, height] of [[1280, 800], [1440, 900], [1920, 1080]]) {
      win.setBounds({ x: 0, y: 0, width, height });
      for (const theme of ['light', 'dark']) {
        for (let i = 0; i < 3 && await js('document.body.dataset.theme') !== theme; i += 1) await click('#themeToggle');
        await shot(`${theme}-${width}x${height}`, true);
      }
    }
    evidence.ok = true;
  } catch (error) { evidence.error = error.stack; console.error(error); }
  finally { win.destroy(); fs.writeFileSync(path.join(cfg.evidence, 'interaction.json'), JSON.stringify(evidence, null, 2)); app.exit(evidence.ok ? 0 : 1); }
}

(process.versions.electron ? electron() : driver()).catch((error) => { console.error(error); process.exitCode = 1; });
