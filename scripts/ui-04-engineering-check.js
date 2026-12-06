'use strict';

/* UI-04: isolated deterministic data + real Electron interaction. */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');
const { execFileSync, spawn } = require('node:child_process');
const { setTimeout: delay } = require('node:timers/promises');
const repo = path.resolve(__dirname, '..');

function makeTask(projectId, id, title) {
  const at = new Date().toISOString();
  return { id, projectId, taskKey: id, inputHash: id, title, description: title, role: 'worker', status: 'Completed', priority: 1, dependsOn: [], fileClaims: ['app.js'], acceptance: { file: process.execPath, args: ['--test'], display: 'node --test', timeoutMs: 60000 }, provider: 'scripted', attempts: 0, maxAttempts: 1, repairCycles: 0, maxRepairCycles: 1, timeoutMs: 60000, createdAt: at, updatedAt: at };
}

async function driver() {
  const { startServer } = require('../dist/src/server');
  const { StateStore } = require('../dist/src/core/store');
  const { buildEngineeringFixture } = require('./ui-04-engineering-fixture');
  const evidence = path.resolve(process.argv[2] || 'docs/evidence/ui-04-engineering-center');
  fs.mkdirSync(evidence, { recursive: true });
  const baseDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mdc-ui04-'));
  const projectDir = path.join(baseDir, 'project');
  fs.mkdirSync(path.join(projectDir, 'src'), { recursive: true });
  fs.writeFileSync(path.join(projectDir, 'app.js'), 'module.exports = 1;\n');
  execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: projectDir });
  execFileSync('git', ['config', 'user.name', 'ui04'], { cwd: projectDir });
  execFileSync('git', ['config', 'user.email', 'ui04@local'], { cwd: projectDir });
  execFileSync('git', ['add', '-A'], { cwd: projectDir });
  execFileSync('git', ['commit', '-qm', 'seed'], { cwd: projectDir });
  const dataDir = path.join(baseDir, 'data');
  const store = new StateStore(dataDir); store.load();
  const project = store.createProject({ name: '记忆工程演示项目', rootPath: projectDir, baseBranch: 'main' });
  const fixture = buildEngineeringFixture({ store, project, dataDir });
  const server = await startServer({ port: 0, baseDir, dataDir, dashboardDir: path.join(repo, 'dashboard') });
  try {
    const electronConfig = { url: server.url, evidence, profile: path.join(baseDir, 'profile'), fixture };
    const config = path.join(baseDir, 'electron.json');
    fs.writeFileSync(config, JSON.stringify(electronConfig));
    const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE;
    const child = spawn(path.join(repo, 'node_modules', 'electron', 'dist', 'electron.exe'), [__filename, config], { env, stdio: 'inherit' });
    const [code] = await once(child, 'exit');
    assert.equal(code, 0);
    const restartConfig = path.join(baseDir, 'electron-restart.json');
    fs.writeFileSync(restartConfig, JSON.stringify({ ...electronConfig, restart: true, profile: path.join(baseDir, 'profile-restart') }));
    const restart = spawn(path.join(repo, 'node_modules', 'electron', 'dist', 'electron.exe'), [__filename, restartConfig], { env, stdio: 'inherit' });
    const [restartCode] = await once(restart, 'exit');
    assert.equal(restartCode, 0);
  } finally {
    server.server.closeAllConnections();
    await server.close();
  }
}

async function electron() {
  const { app, BrowserWindow } = require('electron');
  const cfg = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
  fs.mkdirSync(cfg.profile, { recursive: true });
  app.setPath('userData', cfg.profile); app.setPath('sessionData', cfg.profile);
  await app.whenReady();
  if (cfg.restart) {
    const win = new BrowserWindow({ width: 1440, height: 900, webPreferences: { sandbox: true } });
    win.removeMenu();
    try {
      await win.loadURL(cfg.url);
      await win.webContents.executeJavaScript('document.querySelector(\'.nav a[href="#engineeringCenter"]\').click()');
      for (let i = 0; i < 100; i += 1) {
        const ready = await win.webContents.executeJavaScript('document.body.hasAttribute("data-engineering-page")');
        if (ready) break;
        await delay(100);
      }
      await win.webContents.executeJavaScript('document.querySelector(\'[data-ec-view="errors"]\').click()');
      const persisted = await win.webContents.executeJavaScript('[...document.querySelectorAll("#ecErrors .ec-row")].some((row) => row.textContent.includes("新增加载失败经验"))');
      assert.equal(persisted, true);
      await delay(700);
      fs.writeFileSync(path.join(cfg.evidence, 'restart-persisted.png'), (await win.webContents.capturePage()).toPNG());
      fs.writeFileSync(path.join(cfg.evidence, 'restart.json'), JSON.stringify({ ok: true, persisted }, null, 2));
    } finally {
      win.destroy(); app.exit(0);
    }
    return;
  }
  const win = new BrowserWindow({ width: 1440, height: 900, webPreferences: { sandbox: true } });
  win.removeMenu();
  const evidence = { actions: [], images: [], ok: false, stage: 'start' };
  const js = (code) => { evidence.stage = 'js ' + String(code).slice(0, 60); return win.webContents.executeJavaScript(code); };
  const wait = async (check, label) => { for (let i = 0; i < 200; i += 1) { if (await check()) return; await delay(100); } throw new Error('timeout: ' + label); };
  const click = async (selector) => { evidence.stage = 'click ' + selector; await js(`(() => { const el=document.querySelector(${JSON.stringify(selector)}); if(!el) throw new Error('missing ${selector}'); el.click(); })()`); };
  const text = (selector) => js(`document.querySelector(${JSON.stringify(selector)})?.textContent || ''`);
  const shot = async (name, matrix = false) => {
    await delay(250);
    const geometry = await js('({width:innerWidth,scroll:document.documentElement.scrollWidth,main:document.querySelector(".main").clientWidth,mainScroll:document.querySelector(".main").scrollWidth,theme:document.body.dataset.theme,hash:location.hash,ec:getComputedStyle(document.querySelector("#engineeringCenter")).display,mainDisplay:getComputedStyle(document.querySelector(".main")).display})');
    if (matrix) { assert.ok(geometry.width + 1 >= geometry.scroll, JSON.stringify(geometry)); assert.ok(geometry.main + 1 >= geometry.mainScroll, JSON.stringify(geometry)); }
    evidence.images.push({ name, ...geometry });
    if (!win.webContents.debugger.isAttached()) win.webContents.debugger.attach('1.3');
    const frame = await win.webContents.debugger.sendCommand('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
    fs.writeFileSync(path.join(cfg.evidence, name + '.png'), Buffer.from(frame.data, 'base64'));
  };
  try {
    await win.loadURL(cfg.url);
    await click('.nav a[href="#engineeringCenter"]');
    await wait(() => js('document.body.hasAttribute("data-engineering-page") && location.hash === "#engineeringCenter"'), 'engineering route');
    await wait(() => js('document.querySelector("#ecTitle")?.textContent === "工程经验"'), 'engineering page');
    await wait(() => js('document.querySelectorAll("#ecStats .ec-stat").length === 6'), 'stats');
    assert.match(await text('#ecInsight'), /需要关注|没有需要/);
    await shot('overview');
    await click('[data-ec-view="errors"]');
    await wait(() => js('document.querySelectorAll("#ecErrors .ec-row").length >= 3'), 'errors list');
    await js('(() => { const s=document.querySelector("#ecErrorSearch"); s.value="缓存"; s.dispatchEvent(new Event("input",{bubbles:true})); })()');
    await wait(() => js('document.querySelectorAll("#ecErrors .ec-row").length >= 1'), 'error search');
    await click('#ecErrors .ec-row');
    await wait(() => js('document.querySelector("#ecDrawer").classList.contains("open")'), 'error drawer');
    assert.ok((await text('#ecDrawer')).includes('根本原因'));
    await shot('error-detail');
    await click('#ecDrawer [data-ec-drawer-close]');
    await js('(() => { const s=document.querySelector("#ecErrorSearch"); s.value=""; s.dispatchEvent(new Event("input",{bubbles:true})); })()');
    await click('[data-ec-action="add-error"]');
    await wait(() => js('document.querySelector("#ecErrorDialog").open'), 'error dialog');
    await js('(() => { document.querySelector("#ecErrorTitle").value="新增加载失败经验"; document.querySelector("#ecErrorDesc").value="页面加载时丢失缓存"; document.querySelector("#ecErrorCause").value="缓存无效"; document.querySelector("#ecErrorSolution").value="增加缓存校验"; document.querySelector("#ecErrorForm").requestSubmit(); })()');
    await wait(() => js('[...document.querySelectorAll("#ecErrors .ec-row")].some(row => row.textContent.includes("新增加载失败经验"))'), 'new error');
    await click('[data-ec-action="import-errors"]');
    await js('(() => { document.querySelector("#ecImportText").value=JSON.stringify([{title:"导入的历史经验",description:"从历史报告导入",source:"unknown",severity:"Medium"}]); document.querySelector("#ecImportForm").requestSubmit(); })()');
    await wait(() => js('[...document.querySelectorAll("#ecErrors .ec-row")].some(row => row.textContent.includes("导入的历史经验"))'), 'import');
    await click('[data-ec-view="rules"]');
    await wait(() => js('document.querySelectorAll("#ecRules .ec-row").length >= 3'), 'rules');
    assert.ok((await text('#ecRules')).includes('生效中'));
    assert.ok(await js('document.querySelectorAll("#ecConflicts [data-ec-conflict]").length >= 1'));
    const conflictId = await js('document.querySelector("#ecConflicts [data-ec-conflict]")?.getAttribute("data-ec-conflict") || ""');
    if (conflictId) {
      await click(`#ecConflicts [data-ec-conflict="${conflictId}"][data-decision="reject"]`);
      await wait(() => js(`!document.querySelector('#ecConflicts [data-ec-conflict="${conflictId}"]')`), 'conflict resolved');
    }
    await shot('rules');
    await click('[data-ec-action="add-rule"]');
    await wait(() => js('document.querySelector("#ecRuleDialog").open'), 'rule dialog');
    await js('(() => { document.querySelector("#ecRuleName").value="UI04 新建规则"; document.querySelector("#ecRuleContent").value="所有错误都必须有解决方案"; document.querySelector("#ecRuleForm").requestSubmit(); })()');
    await wait(() => js('[...document.querySelectorAll("#ecRules .ec-row")].some(row => row.textContent.includes("UI04 新建规则"))'), 'new rule');
    const approveRuleId = await js('document.querySelector("#ecRules [data-ec-rule-approve]")?.getAttribute("data-ec-rule-approve") || ""');
    if (approveRuleId) {
      await click(`#ecRules [data-ec-rule-approve="${approveRuleId}"]`);
      await wait(() => js(`!document.querySelector('#ecRules [data-ec-rule-approve="${approveRuleId}"]')`), 'rule approved');
    }
    const rejectRuleId = await js('document.querySelector("#ecRules [data-ec-rule-reject]")?.getAttribute("data-ec-rule-reject") || ""');
    if (rejectRuleId) {
      await click(`#ecRules [data-ec-rule-reject="${rejectRuleId}"]`);
      await wait(() => js(`!document.querySelector('#ecRules [data-ec-rule-reject="${rejectRuleId}"]')`), 'rule rejected');
    }
    await click('[data-ec-view="errors"]');
    await js('(() => { const s=document.querySelector("#ecErrorSeverity"); s.value="High"; s.dispatchEvent(new Event("change",{bubbles:true})); })()');
    await wait(() => js('document.querySelectorAll("#ecErrors .ec-row").length >= 1'), 'severity filter');
    await js('(() => { const s=document.querySelector("#ecErrorSeverity"); s.value=""; s.dispatchEvent(new Event("change",{bubbles:true})); })()');
    await click('[data-ec-view="approvals"]');
    await wait(() => js('document.querySelectorAll("#ecApprovals .ec-row").length >= 1'), 'approvals');
    await shot('approvals');
    const approvalButton = await js('Boolean(document.querySelector("#ecApprovals [data-ec-approve]"))');
    if (approvalButton) {
      await click('#ecApprovals [data-ec-approve]');
      await wait(() => js('!document.querySelector("#ecApprovals [data-ec-approve]")'), 'approval decided');
    }
    await click('[data-ec-view="defects"]');
    await wait(() => js('document.querySelectorAll("#ecDefects .ec-row").length >= 4'), 'defects');
    assert.match(await text('#ecDefectGate'), /P0\/P1/);
    await click('#ecDefects .ec-row');
    await wait(() => js('document.querySelector("#ecDrawer").classList.contains("open")'), 'defect drawer');
    await shot('defect-detail');
    const verifyButton = await js('[...document.querySelectorAll("#ecDrawer [data-ec-defect-status]")].some((button) => button.dataset.ecDefectStatus.startsWith("verified:"))');
    if (verifyButton) {
      await js('[...document.querySelectorAll("#ecDrawer [data-ec-defect-status]")].find((button) => button.dataset.ecDefectStatus.startsWith("verified:")).click()');
      await wait(() => js('!document.querySelector("#ecDrawer").classList.contains("open")'), 'defect verified');
    } else {
      await click('#ecDrawer [data-ec-drawer-close]');
    }
    await click('[data-ec-view="trace"]');
    await wait(() => js('document.querySelectorAll("#ecTrace .ec-trace-item").length >= 1'), 'trace');
    await shot('trace');
    await click('#ecRefresh');
    await wait(() => js('document.querySelectorAll("#ecStats .ec-stat").length === 6'), 'refresh');
    for (const [width, height] of [[1280, 800], [1440, 900], [1920, 1080]]) {
      win.setBounds({ x: 0, y: 0, width, height });
      for (const theme of ['light', 'dark']) {
        for (let i = 0; i < 4 && await js('document.body.dataset.theme') !== theme; i += 1) await click('#themeToggle');
        assert.equal(await js('document.body.dataset.theme'), theme);
        await shot(`${theme}-${width}x${height}`, true);
      }
    }
    await win.reload();
    await wait(() => js('document.querySelector("#ecTitle")?.textContent === "工程经验"'), 'reload');
    await click('[data-ec-view="errors"]');
    await wait(() => js('[...document.querySelectorAll("#ecErrors .ec-row")].some(row => row.textContent.includes("新增加载失败经验"))'), 'persisted error after reload');
    await click(`#ecErrors [data-ec-error="${cfg.fixture.errors[0]}"]`);
    await wait(() => js('Boolean(document.querySelector("#ecDrawer [data-ec-link=\\"workspace\\"]"))'), 'task link');
    await click('#ecDrawer [data-ec-link="workspace"]');
    await wait(() => js('location.hash === "#devopsWorkspace"'), 'task jump');
    await click('.nav a[href="#engineeringCenter"]');
    await wait(() => js('document.body.hasAttribute("data-engineering-page")'), 'return engineering');
    evidence.ok = true;
  } catch (error) {
    evidence.error = (evidence.stage || '') + ': ' + error.stack;
    console.error(error);
  } finally {
    win.destroy();
    fs.writeFileSync(path.join(cfg.evidence, 'interaction.json'), JSON.stringify(evidence, null, 2));
    app.exit(evidence.ok ? 0 : 1);
  }
}

(process.versions.electron ? electron() : driver()).catch((error) => { console.error(error); process.exitCode = 1; });
