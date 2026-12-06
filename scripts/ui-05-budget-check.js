'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');
const { spawn } = require('node:child_process');
const { setTimeout: delay } = require('node:timers/promises');
const repo = path.resolve(__dirname, '..');

async function driver() {
  const { startServer } = require('../dist/src/server');
  const { StateStore } = require('../dist/src/core/store');
  const evidence = path.resolve(process.argv[2] || 'docs/evidence/ui-05-p2-01-budget-settings');
  fs.mkdirSync(evidence, { recursive: true });
  const baseDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mdc-ui05-budget-'));
  const dataDir = path.join(baseDir, 'data');
  const store = new StateStore(dataDir); store.load();
  const projectRoot = path.join(baseDir, 'project'); fs.mkdirSync(projectRoot); fs.writeFileSync(path.join(projectRoot, 'app.js'), 'module.exports=1;\n');
  const project = store.createProject({ name: '棰勭畻婕旂ず', rootPath: projectRoot, baseBranch: 'main' });
  const at = new Date().toISOString();
  const task = store.createTask({ id: 'task_budget_e2e', projectId: project.id, taskKey: 'budget', inputHash: 'budget', title: '棰勭畻婕旂ず浠诲姟', description: 'budget', role: 'worker', status: 'Completed', priority: 0, dependsOn: [], fileClaims: ['app.js'], acceptance: { file: process.execPath, args: ['-e', '0'], display: 'node -e 0', timeoutMs: 1000 }, provider: 'scripted', attempts: 1, maxAttempts: 1, repairCycles: 0, maxRepairCycles: 1, timeoutMs: 1000, createdAt: at, updatedAt: at });
  store.addUsage({ id: 'use_budget_e2e', provider: 'scripted', model: 'scripted', taskId: task.id, agentId: 'agent-developer', inputTokens: 100, outputTokens: 20, calls: 1, costUsd: 1.1, usageStatus: 'actual', createdAt: at });
  const server = await startServer({ port: 0, baseDir, dataDir, dashboardDir: path.join(repo, 'dashboard') });
  try {
    const config = path.join(baseDir, 'electron.json');
    const electronConfig = { url: server.url, evidence, profile: path.join(baseDir, 'profile') };
    fs.writeFileSync(config, JSON.stringify(electronConfig));
    const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE;
    const run = async (file) => { const child = spawn(path.join(repo, 'node_modules', 'electron', 'dist', 'electron.exe'), [__filename, file], { env, stdio: 'inherit' }); const [code] = await once(child, 'exit'); assert.equal(code, 0); };
    await run(config);
    const restart = path.join(baseDir, 'restart.json');
    fs.writeFileSync(restart, JSON.stringify({ ...electronConfig, restart: true, profile: path.join(baseDir, 'restart-profile') }));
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
      await win.loadURL(cfg.url); await delay(800);
      const value = await win.webContents.executeJavaScript('fetch("/api/settings").then((r)=>r.json())');
      assert.equal(value.budget.config.maxCostPerTask, 3);
      assert.equal(value.budget.config.dailyCostUsd, 8);
      assert.ok(value.budgetHistory.length >= 2);
      fs.writeFileSync(path.join(cfg.evidence, 'restart.json'), JSON.stringify({ ok: true, maxCostPerTask: 3, dailyCostUsd: 8, history: value.budgetHistory.length }, null, 2));
    } finally { win.destroy(); app.exit(0); }
    return;
  }
  const win = new BrowserWindow({ width: 1440, height: 900, webPreferences: { sandbox: true } }); win.removeMenu();
  const evidence = { ok: false, images: [], checks: [] };
  const js = (code) => win.webContents.executeJavaScript(code);
  const wait = async (check, label) => { for (let i = 0; i < 200; i += 1) { if (await check()) return; await delay(100); } throw new Error('timeout: ' + label); };
  const click = async (selector) => js(`(() => { const el=document.querySelector(${JSON.stringify(selector)}); if(!el) throw new Error('missing ${selector}'); el.click(); })()`);
  const text = (selector) => js(`document.querySelector(${JSON.stringify(selector)})?.textContent || ''`);
  const shot = async (name, matrix = false) => {
    win.webContents.invalidate(); await delay(350);
    const geometry = await js('({width:innerWidth,scroll:document.documentElement.scrollWidth,theme:document.body.dataset.theme})');
    if (matrix) assert.ok(geometry.width + 1 >= geometry.scroll, JSON.stringify(geometry));
    evidence.images.push({ name, ...geometry });
    if (!win.webContents.debugger.isAttached()) win.webContents.debugger.attach('1.3');
    const frame = await win.webContents.debugger.sendCommand('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
    fs.writeFileSync(path.join(cfg.evidence, name + '.png'), Buffer.from(frame.data, 'base64'));
  };
  try {
    await win.loadURL(cfg.url);
    await wait(() => js('!document.querySelector("#stOnboarding").hidden'), 'onboarding');
    await click('#stOnboardingSkip');
    await wait(() => js('document.querySelector("#stOnboarding").hidden'), 'skip onboarding');
    await click('.nav a[href="#settingsCenter"]');
    await wait(() => js('document.body.hasAttribute("data-settings-page")'), 'settings route');
    await click('[data-st-view="runtime"]');
    await wait(() => js('document.querySelectorAll("#stBudget .st-metric").length === 6'), 'budget metrics');
    assert.match(await text('#stBudget'), /\$2\.00|\$2/);
    await shot('budget');
    await click('[data-st-budget-edit]');
    await wait(() => js('document.querySelector("#stBudgetDialog").open'), 'budget dialog');
    assert.equal(await js('document.querySelector("#stBudgetOldTask").textContent'), '$2');
    await shot('budget-dialog');
    await js('document.querySelector("#stBudgetTask").value="3"; document.querySelector("#stBudgetDaily").value="8"');
    await click('[data-st-close="stBudgetDialog"]');
    await wait(() => js('!document.querySelector("#stBudgetDialog").open'), 'cancel budget');
    const afterCancel = await js('fetch("/api/settings").then((r)=>r.json())');
    assert.equal(afterCancel.budget.config.maxCostPerTask, 2);
    evidence.checks.push('cancel leaves backend unchanged');
    await click('[data-st-budget-edit]');
    await js('document.querySelector("#stBudgetTask").value="3"; document.querySelector("#stBudgetDaily").value="8"; document.querySelector("#stBudgetReason").value="E2E raise"; document.querySelector("#stBudgetForm").requestSubmit()');
    await wait(() => js('document.querySelector("#stBudgetDialog").open === false'), 'save raise');
    await wait(() => js('document.querySelector("#stBudget").textContent.includes("3")'), 'raise visible');
    const raised = await js('fetch("/api/settings").then((r)=>r.json())');
    assert.equal(raised.budget.config.maxCostPerTask, 3);
    assert.equal(raised.budget.config.dailyCostUsd, 8);
    evidence.checks.push('confirmed raise persisted');
    await shot('budget-raised');
    await click('[data-st-budget-edit]');
    await js('document.querySelector("#stBudgetTask").value="0"; document.querySelector("#stBudgetDaily").value="8"; document.querySelector("#stBudgetReason").value="invalid"; document.querySelector("#stBudgetForm").requestSubmit()');
    await wait(() => js('document.querySelector("#stBudgetDialog").open === true'), 'invalid remains open');
    const invalidConfig = await js('fetch("/api/settings").then((r)=>r.json())');
    assert.equal(invalidConfig.budget.config.maxCostPerTask, 3);
    evidence.checks.push('invalid value rejected');
    await click('[data-st-close="stBudgetDialog"]');
    await js('window.confirm = () => true; true');
    await click('[data-st-budget-reset]');
    await wait(() => js('document.querySelector("#stBudget").textContent.includes("$2")'), 'restore defaults');
    const restored = await js('fetch("/api/settings").then((r)=>r.json())');
    assert.equal(restored.budget.config.maxCostPerTask, 2);
    assert.equal(restored.budget.config.dailyCostUsd, 5);
    evidence.checks.push('restore defaults');
    await click('[data-st-budget-edit]');
    await js('document.querySelector("#stBudgetTask").value="3"; document.querySelector("#stBudgetDaily").value="8"; document.querySelector("#stBudgetReason").value="P2 restart"; document.querySelector("#stBudgetForm").requestSubmit()');
    await wait(() => js('document.querySelector("#stBudgetDialog").open === false'), 'save restart budget');
    await click('[data-st-view="runtime"]');
    await js('document.querySelector("#stBudgetHistory").scrollIntoView({block:"center"})');
    await shot('budget-history');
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
