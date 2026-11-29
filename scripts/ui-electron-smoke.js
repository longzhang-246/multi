'use strict';
/**
 * Electron UI acceptance for MULTI-UI-REDESIGN-001.
 * Starts the real desktop app (dev shell + supervisor), visits every redesigned
 * page, toggles light/dark, checks four viewport widths, and captures screenshots.
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');
const WebSocket = require('ws');

const root = path.resolve(__dirname, '..');
const evidence = path.join(root, 'docs', 'evidence', 'ui-redesign');
fs.mkdirSync(evidence, { recursive: true });
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'mdc-ui-electron-'));
const dataDir = path.join(temp, 'data');
const chromium = path.join(temp, 'chromium');
fs.mkdirSync(dataDir, { recursive: true });
const env = { ...process.env, MDC_DATA_DIR: dataDir, MDC_SUPERVISOR_STATE_PATH: path.join(dataDir, 'supervisor.json'), MDC_NO_SPLASH: '1', MDC_WINDOW_WIDTH: '1440', MDC_WINDOW_HEIGHT: '900' };
delete env.ELECTRON_RUN_AS_NODE;
const launcher = spawn(process.execPath, [path.join(root, 'scripts', 'run-desktop.js'), '--remote-debugging-port=0', '--remote-debugging-address=127.0.0.1', `--user-data-dir=${chromium}`], { cwd: root, env, stdio: 'ignore', windowsHide: true });
const report = { ok: false, startedAt: new Date().toISOString(), temp, pages: [], screenshots: [], consoleErrors: [], overflow: [], checks: [] };
let ws; let sequence = 0; const pending = new Map();
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
function findPort() {
  const stack = [temp];
  while (stack.length) {
    const dir = stack.pop();
    let entries = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { continue; }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) stack.push(full);
      else if (entry.name === 'DevToolsActivePort') return full;
    }
  }
  return null;
}
async function waitFor(label, fn, timeout = 45000) {
  const end = Date.now() + timeout; let last;
  while (Date.now() < end) {
    try { const value = await fn(); if (value) return value; } catch (error) { last = error; }
    await delay(250);
  }
  throw new Error('Timed out: ' + label + (last ? ' / ' + last.message : ''));
}
async function main() {
  const portFile = await waitFor('devtools port', () => findPort());
  const port = Number(fs.readFileSync(portFile, 'utf8').split(/\r?\n/)[0]);
  const tab = await waitFor('dashboard tab', async () => {
    const tabs = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
    return tabs.find((item) => item.type === 'page' && item.url.startsWith('http://127.0.0.1'));
  });
  ws = new WebSocket(tab.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { ws.once('open', resolve); ws.once('error', reject); });
  ws.on('message', (data) => {
    const message = JSON.parse(String(data));
    if (message.method === 'Runtime.exceptionThrown') report.consoleErrors.push({ type: 'exception', text: message.params.exceptionDetails.exception?.description || message.params.exceptionDetails.text, url: message.params.exceptionDetails.url });
    if (message.method === 'Log.entryAdded' && message.params.entry.level === 'error') report.consoleErrors.push({ type: 'log', text: message.params.entry.text, url: message.params.entry.url });
    if (message.id && pending.has(message.id)) {
      const item = pending.get(message.id); pending.delete(message.id);
      message.error ? item.reject(new Error(JSON.stringify(message.error))) : item.resolve(message.result);
    }
  });
  const send = (method, params = {}) => new Promise((resolve, reject) => { const id = ++sequence; pending.set(id, { resolve, reject }); ws.send(JSON.stringify({ id, method, params })); });
  const evaluate = async (expression) => {
    const result = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
    return result.result.value;
  };
  await send('Runtime.enable'); await send('Log.enable'); await send('Page.enable'); await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  await waitFor('app ready', () => evaluate('document.body.innerText.includes("我的项目") && !!document.querySelector("#mdcRail")'));
  report.checks.push({ name: 'global navigation rail', ok: true });
  report.checks.push({ name: 'start-task button', ok: await evaluate('!!document.querySelector("#startTask")') });
  await evaluate('document.querySelector("#livePreviewToggle")?.click()');
  await delay(450);
  const previewOpen = await evaluate('!!document.querySelector("#liveProjectPreview")?.open');
  const previewBg = await evaluate('document.querySelector("#liveProjectPreview") ? getComputedStyle(document.querySelector("#liveProjectPreview")).backgroundColor : ""');
  report.checks.push({ name: 'live preview dialog', ok: previewOpen, background: previewBg });
  await screenshot('live-preview-modal');
  await evaluate('document.querySelector("#liveProjectPreview")?.close()');
  const pages = [
    ['group-chat.html', '工作台'], ['team-center.html', 'AI 团队中心'], ['exam-center.html', 'AI 能力考试中心'],
    ['task-center.html', '任务中心'], ['quality-center.html', '质量与审查中心'], ['context-center.html', '上下文与记忆中心'],
    ['experience-center.html', '成本与项目经验'], ['provider-center.html', 'Provider 中心'], ['settings.html', '设置'], ['preview.html', '成品预览'], ['release-center.html', '发布中心'],
    ['agents.html', 'Agent 主页'], ['api.html', 'API 连接'], ['ideas.html', '公共好点子'], ['liveware.html', '小工具'],
    ['memory.html', 'Agent 记忆'], ['moments.html', 'Agent Moments'], ['providers.html', '服务商优势'], ['skills.html', '公共技能'],
    ['usage.html', '消费记录'], ['remote.html', '配对登录'], ['remote-access.html', '局域网访问'], ['help.html', '帮助文档'], ['help-print.html', '帮助打印版']
  ];  async function screenshot(name) {
    const image = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
    const file = path.join(evidence, name + '.png');
    fs.writeFileSync(file, Buffer.from(image.data, 'base64'));
    report.screenshots.push(file);
  }
  for (const [file, title] of pages) {
    await send('Page.navigate', { url: new URL('/' + file, tab.url).href });
    await waitFor(file, () => evaluate('document.readyState === "complete" && document.body.innerText.length > 20'));
    await delay(350);
    const info = await evaluate(`({ title: document.title, width: document.documentElement.scrollWidth, inner: innerWidth, rail: !!document.querySelector('#mdcRail'), text: document.body.innerText.slice(0,120) })`);
    const bad = info.width > info.inner + 2;
    report.pages.push({ file, title, documentTitle: info.title, rail: info.rail, overflow: bad, width: info.width, innerWidth: info.inner });
    if (bad) report.overflow.push(file);
    if (file === 'team-center.html') {
      await evaluate('document.querySelector("[data-agent]")?.click()');
      await delay(650);
      const drawerOpen = await evaluate('!!document.querySelector("#teamDrawer")?.open');
      report.checks.push({ name: 'team member detail drawer', ok: drawerOpen });
      await screenshot('team-member-drawer');
      await evaluate('document.querySelector("#teamDrawer")?.close()');
    }
    await screenshot('light-' + file.replace('.html', ''));
    await evaluate('window.mdcTheme?.apply ? window.mdcTheme.apply("dark") : document.documentElement.setAttribute("data-theme","dark")');
    await delay(220);
    await screenshot('dark-' + file.replace('.html', ''));
    await evaluate('window.mdcTheme?.apply ? window.mdcTheme.apply("light") : document.documentElement.setAttribute("data-theme","light")');
  }
  await send('Page.navigate', { url: new URL('/group-chat.html', tab.url).href });
  await waitFor('group chat', () => evaluate('document.body.innerText.includes("我的项目")'));
  await evaluate('window.mdcTheme.apply("dark")');
  await delay(350);
  await screenshot('dark-group-chat');
  const darkBg = await evaluate('getComputedStyle(document.body).backgroundColor');
  report.checks.push({ name: 'dark theme applied', ok: darkBg !== 'rgb(244, 246, 251)', value: darkBg });
  await evaluate('window.mdcTheme.apply("light")');
  for (const [width, height] of [[1280, 720], [1366, 768], [1440, 900], [1920, 1080]]) {
    await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
    await delay(250);
    const info = await evaluate('({ scroll: document.documentElement.scrollWidth, inner: innerWidth })');
    const bad = info.scroll > info.inner + 2;
    report.widths = report.widths || [];
    report.widths.push({ width, height, scrollWidth: info.scroll, innerWidth: info.inner, overflow: bad });
    if (bad) report.overflow.push(`${width}x${height}`);
    await screenshot(`viewport-${width}x${height}`);
  }
  report.pages = report.pages;
  report.checks.push({ name: 'no console errors', ok: report.consoleErrors.length === 0, count: report.consoleErrors.length });
  report.checks.push({ name: 'no horizontal overflow', ok: report.overflow.length === 0 });
  report.ok = report.consoleErrors.length === 0 && report.overflow.length === 0 && report.pages.every((p) => p.rail);
  report.finishedAt = new Date().toISOString();
  fs.writeFileSync(path.join(evidence, 'ui-electron-smoke.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
  process.exitCode = report.ok ? 0 : 1;
}
main().catch((error) => {
  report.ok = false; report.error = String(error?.stack || error); report.finishedAt = new Date().toISOString();
  fs.writeFileSync(path.join(evidence, 'ui-electron-smoke.json'), JSON.stringify(report, null, 2));
  console.error(JSON.stringify(report, null, 2)); process.exitCode = 1;
}).finally(() => {
  try { ws?.close(); } catch {}
  try { launcher.kill(); } catch {}
  try {
    const state = JSON.parse(fs.readFileSync(path.join(dataDir, 'supervisor.json'), 'utf8'));
    if (state.pid) spawnSync('taskkill', ['/PID', String(state.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
  } catch { /* no supervisor */ }
  spawnSync('taskkill', ['/PID', String(launcher.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
});
