'use strict';

/* UI-05 isolated settings/agent/onboarding Electron acceptance. */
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
  const { checkAgentPermission } = require('../dist/src/core/agent-permissions');
  const evidence = path.resolve(process.argv[2] || 'docs/evidence/ui-05-settings-onboarding');
  fs.mkdirSync(evidence, { recursive: true });
  const baseDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mdc-ui05-'));
  const projectDir = path.join(baseDir, 'project'); fs.mkdirSync(projectDir);
  fs.writeFileSync(path.join(projectDir, 'app.js'), 'module.exports = 1;\n');
  const dataDir = path.join(baseDir, 'data');
  const seedStore = new StateStore(dataDir); seedStore.load();
  const seedDecision = checkAgentPermission({ agentId: 'seed-agent', agentProfileId: 'seed-agent', permissions: ['project.read', 'file.read'], lifecycle: 'ENABLED', taskId: 'seed-task', runId: 'seed-run', projectId: 'seed-project', operation: 'file.write', target: 'src/secret.js' });
  seedStore.addPermissionAudit({ id: 'seed-audit', agentId: 'seed-agent', agentProfileId: 'seed-agent', taskId: 'seed-task', runId: 'seed-run', projectId: 'seed-project', operation: seedDecision.operation, target: seedDecision.target, allowed: seedDecision.allowed, reason: seedDecision.reason, rule: seedDecision.rule, legacy: seedDecision.legacy, at: seedDecision.at });
  const server = await startServer({ port: 0, baseDir, dataDir, dashboardDir: path.join(repo, 'dashboard') });
  try {
    const config = path.join(baseDir, 'electron.json');
    const electronConfig = { url: server.url, evidence, profile: path.join(baseDir, 'profile') };
    fs.writeFileSync(config, JSON.stringify(electronConfig));
    const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE;
    const run = async (configPath) => {
      const child = spawn(path.join(repo, 'node_modules', 'electron', 'dist', 'electron.exe'), [__filename, configPath], { env, stdio: 'inherit' });
      const [code] = await once(child, 'exit');
      assert.equal(code, 0);
    };
    await run(config);
    const restartConfig = path.join(baseDir, 'restart.json');
    fs.writeFileSync(restartConfig, JSON.stringify({ ...electronConfig, restart: true, profile: path.join(baseDir, 'profile-restart') }));
    await run(restartConfig);
  } finally {
    server.server.closeAllConnections(); await server.close();
  }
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
      const value = await win.webContents.executeJavaScript('fetch("/api/settings").then((response) => response.json())');
      assert.ok(value.providers.some((provider) => provider.name === 'UI05 DeepSeek'));
      const persistedAgent = value.agents.find((agent) => agent.name === 'PLC 编程智能体');
      assert.ok(persistedAgent);
      assert.ok((persistedAgent.permissions || []).includes('file.read'));
      assert.ok((value.permissionAudits || []).some((audit) => audit.allowed === false));
      await win.webContents.executeJavaScript('document.querySelector(".nav a[href=\\"#settingsCenter\\"]").click()');
      await delay(700);
      fs.writeFileSync(path.join(cfg.evidence, 'restart-settings.png'), (await win.webContents.capturePage()).toPNG());
      fs.writeFileSync(path.join(cfg.evidence, 'restart.json'), JSON.stringify({ ok: true, provider: true, agent: true, permissionConfig: persistedAgent.permissions }, null, 2));
    } finally { win.destroy(); app.exit(0); }
    return;
  }
  const win = new BrowserWindow({ width: 1440, height: 900, webPreferences: { sandbox: true } }); win.removeMenu();
  const evidence = { ok: false, images: [], checks: [] };
  win.webContents.on('console-message', (_event, level, message) => console.log('renderer', level, message));
  const js = (code) => win.webContents.executeJavaScript(code);
  const wait = async (check, label) => { for (let i = 0; i < 240; i += 1) { if (await check()) return; await delay(100); } throw new Error('timeout: ' + label); };
  const click = async (selector) => js(`(() => { const element = document.querySelector(${JSON.stringify(selector)}); if (!element) throw new Error('missing ${selector}'); element.click(); })()`);
  const text = (selector) => js(`document.querySelector(${JSON.stringify(selector)})?.textContent || ''`);
  const clickAgent = (name, action) => js(`[...document.querySelectorAll('#stAgents .st-agent')].find((card) => card.textContent.includes(${JSON.stringify(name)}))?.querySelector('[data-st-agent-${action}]')?.click()`);
  const fill = async (selector, value) => js(`(() => { const element = document.querySelector(${JSON.stringify(selector)}); element.value = ${JSON.stringify(value)}; element.dispatchEvent(new Event('input', { bubbles: true })); element.dispatchEvent(new Event('change', { bubbles: true })); })()`);
  const shot = async (name, matrix = false) => {
    win.webContents.invalidate(); await delay(400);
    await js('new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
    const geometry = await js('({width:innerWidth,scroll:document.documentElement.scrollWidth,main:document.querySelector(".main").clientWidth,mainScroll:document.querySelector(".main").scrollWidth,theme:document.body.dataset.theme,hash:location.hash})');
    if (matrix) assert.ok(geometry.width + 1 >= geometry.scroll, JSON.stringify(geometry));
    evidence.images.push({ name, ...geometry });
    if (!win.webContents.debugger.isAttached()) win.webContents.debugger.attach('1.3');
    const frame = await win.webContents.debugger.sendCommand('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
    fs.writeFileSync(path.join(cfg.evidence, name + '.png'), Buffer.from(frame.data, 'base64'));
  };
  try {
    await win.loadURL(cfg.url);
    await delay(1500);
    console.log('debug', await js('({hasSettings:Boolean(document.querySelector("#settingsCenter")),hasOnboarding:Boolean(document.querySelector("#stOnboarding")),hidden:document.querySelector("#stOnboarding")?.hidden,scripts:[...document.scripts].map((s)=>s.src),notice:document.querySelector("#stNotice")?.textContent})'));
    console.log('api', await js('fetch("/api/settings").then((r)=>r.text()).then((t)=>t.slice(0,300))'));
    await wait(() => js('document.querySelector("#stOnboarding") && !document.querySelector("#stOnboarding").hidden'), 'onboarding visible');
    await seeStep(1);
    await shot('onboarding-step1');
    await click('#stOnboardingNext'); await seeStep(2); await delay(500);
    await click('#stOnboardingNext'); await seeStep(3); await delay(500);
    await click('#stOnboardingNext'); await seeStep(4); await delay(500);
    await click('#stOnboardingExtra [data-st-mode="manual"]');
    await click('#stOnboardingNext'); await seeStep(5); await delay(500);
    await click('#stOnboardingNext'); await seeStep(6); await delay(500);
    await click('#stOnboardingNext'); await seeStep(7); await delay(500);
    await click('#stOnboardingExtra [data-st-demo]');
    await wait(() => js('document.querySelector("#stDemoState")?.textContent.includes("演示完成")'), 'scripted onboarding demo');
    await click('#stOnboardingNext'); await seeStep(8); await delay(500);
    await click('#stOnboardingNext');
    await wait(() => js('document.querySelector("#stOnboarding").hidden'), 'onboarding complete');
    evidence.checks.push('onboarding complete + scripted demo');
    await js('fetch("/api/settings",{method:"PATCH",headers:{"content-type":"application/json"},body:JSON.stringify({onboarding:{status:"in_progress",step:2,completedSteps:[0,1]}})}).then((response)=>response.json())');
    await win.reload();
    await wait(() => js('document.querySelector("#stOnboarding") && !document.querySelector("#stOnboarding").hidden && document.querySelector("#stOnboardingStep").textContent.includes("3 / 8")'), 'onboarding resume');
    evidence.checks.push('onboarding resume at step 3');
    await click('#stOnboardingSkip');
    await wait(() => js('document.querySelector("#stOnboarding").hidden'), 'onboarding skip after resume');
    await click('.nav a[href="#settingsCenter"]');
    await wait(() => js('document.body.hasAttribute("data-settings-page") && location.hash === "#settingsCenter"'), 'settings route');
    await wait(() => js('document.querySelectorAll("#stProviders .st-provider").length >= 4'), 'providers');
    await shot('providers');

    await click('[data-st-action="add-provider"]');
    await fill('#stProviderName', 'UI05 DeepSeek');
    await fill('#stProviderKey', 'sk-ui05-e2e-secret-9999');
    await js('document.querySelector("#stProviderForm").requestSubmit()');
    await wait(() => js('[...document.querySelectorAll("#stProviders .st-provider")].some((item) => item.textContent.includes("UI05 DeepSeek"))'), 'provider added');
    const raw = await js('fetch("/api/settings").then((response) => response.json()).then((value) => JSON.stringify(value))');
    assert.equal(raw.includes('sk-ui05-e2e-secret'), false);
    evidence.checks.push('provider add + key masked');
    await click('[data-st-model-add]');
    await fill('#stModelName', 'UI05 Reasoner');
    await fill('#stModelId', 'ui05-reasoner');
    await js('document.querySelector("#stModelForm").requestSubmit()');
    await wait(() => js('[...document.querySelectorAll("#stModels .st-model-row")].some((item) => item.textContent.includes("UI05 Reasoner"))'), 'model added');
    evidence.checks.push('multi-model');
    await shot('providers-added');

    await click('[data-st-view="agents"]');
    await click('[data-st-action="add-agent"]');
    await fill('#stAgentName', 'PLC 编程智能体');
    await fill('#stAgentDesc', 'PLC 编程、结构化文本与工业自动化');
    await fill('#stAgentCaps', 'plc, structured-text, industrial');
    await js('document.querySelector("#stAgentForm").requestSubmit()');
    await wait(() => js('[...document.querySelectorAll("#stAgents .st-agent")].some((item) => item.textContent.includes("PLC 编程智能体"))'), 'agent added');
    await clickAgent('PLC 编程智能体', 'test');
    await wait(() => js('[...document.querySelectorAll("#stAgents .st-agent")].some((item) => item.textContent.includes("PLC 编程智能体") && item.textContent.includes("测试通过"))'), 'agent tested');
    await clickAgent('PLC 编程智能体', 'enable');
    await wait(() => js('[...document.querySelectorAll("#stAgents .st-agent")].some((item) => item.textContent.includes("PLC 编程智能体") && item.textContent.includes("已启用"))'), 'agent enabled');
    await shot('agents-enabled');
    await clickAgent('PLC 编程智能体', 'disable');
    await wait(() => js('[...document.querySelectorAll("#stAgents .st-agent")].some((item) => item.textContent.includes("PLC 编程智能体") && item.textContent.includes("已停用"))'), 'agent disabled');
    evidence.checks.push('agent create/test/enable/disable');
    await shot('agents');
    await js('document.querySelector("#stPermissionAudits").scrollIntoView({block:"center"})');
    await shot('permission-audit');

    await click('[data-st-view="runtime"]');
    await wait(() => js('document.querySelectorAll("#stBudget .st-metric").length >= 3'), 'budget');
    await click('[data-st-mode="manual"]');
    await wait(() => js('document.querySelector("#stModeState").textContent.includes("人工协作")'), 'manual mode');
    await js('(() => { const select=document.querySelector("#stManualAgent"); select.value="agent-developer"; select.dispatchEvent(new Event("change",{bubbles:true})); })()');
    await wait(() => js('fetch("/api/settings").then((response)=>response.json()).then((value)=>value.settings.manualAgentId === "agent-developer")'), 'manual agent persisted');
    evidence.checks.push('manual collaboration agent selected');
    await shot('runtime');

    await click('[data-st-view="software"]');
    await js('document.querySelector("#stTheme").value="dark"; document.querySelector("#stTheme").dispatchEvent(new Event("change",{bubbles:true}))');
    await js('document.querySelector("#stSoftwareForm").requestSubmit()');
    await wait(() => js('document.body.dataset.theme === "dark"'), 'dark theme');
    await click('#stCheckUpdate');
    await wait(() => js('!document.querySelector("#stUpdateResult").hidden'), 'update check');
    assert.match(await text('#stUpdateResult'), /未配置|最新/);
    await shot('software-dark');
    await click('[data-st-view="onboarding"]');
    await click('[data-st-action="replay-onboarding"]');
    await wait(() => js('!document.querySelector("#stOnboarding").hidden'), 'onboarding replay');
    await click('#stOnboardingSkip');
    await wait(() => js('document.querySelector("#stOnboarding").hidden'), 'onboarding skipped');
    evidence.checks.push('onboarding skip/resume');
    for (const [width, height] of [[1280, 800], [1440, 900], [1920, 1080]]) {
      win.setBounds({ x: 0, y: 0, width, height });
      for (const theme of ['light', 'dark']) {
        for (let i = 0; i < 3 && await js('document.body.dataset.theme') !== theme; i += 1) await click('#themeToggle');
        await shot(`${theme}-${width}x${height}`, true);
      }
    }
    evidence.ok = true;
  } catch (error) {
    evidence.error = error.stack;
    console.error(error);
  } finally {
    win.destroy();
    fs.writeFileSync(path.join(cfg.evidence, 'interaction.json'), JSON.stringify(evidence, null, 2));
    app.exit(evidence.ok ? 0 : 1);
  }

  async function seeStep(step) {
    await wait(() => js(`!document.querySelector("#stOnboarding").hidden && document.querySelector("#stOnboardingStep").textContent.includes("${step} / 8")`), `onboarding step ${step}`);
  }
}

(process.versions.electron ? electron() : driver()).catch((error) => { console.error(error); process.exitCode = 1; });
