'use strict';
/**
 * Packaged Multi-AI Studio smoke. Validates the real Electron window, the
 * existing PROJECT ROOMS page, desktop auth injection, API access, and the
 * new preview/release/exam pages without replacing the product's home page.
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const WebSocket = require('ws');

const exe = process.argv[2];
const evidence = path.resolve(process.argv[3] || path.join(__dirname, '..', 'docs', 'evidence', 'release-1.0'));
if (!exe || !fs.existsSync(exe)) throw new Error('Packaged executable required');
fs.mkdirSync(evidence, { recursive: true });
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'mdc-packaged-smoke-'));
const env = {};
for (const [key, value] of Object.entries(process.env)) {
  if (['electron_run_as_node', 'no_proxy'].includes(key.toLowerCase())) continue;
  env[key] = value;
}
env.MDC_DESKTOP_PROFILE = profile;
env.MDC_NO_SPLASH = '1';
const app = spawn(exe, ['--remote-debugging-port=0', '--remote-debugging-address=127.0.0.1'], {
  cwd: path.dirname(exe), env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
});
const report = { ok: false, startedAt: new Date().toISOString(), profile, pages: [], checks: [], errors: [], images: [] };
app.stderr.on('data', (data) => { const text = String(data).trim(); if (text) report.errors.push(text.slice(0, 1000)); });
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function waitFor(label, fn, timeout = 30000) {
  const end = Date.now() + timeout;
  let last;
  while (Date.now() < end) {
    try { const value = await fn(); if (value) return value; } catch (error) { last = error; }
    await delay(200);
  }
  throw new Error('Timed out: ' + label + (last ? ' / ' + last.message : ''));
}
async function main() {
  const portFile = path.join(profile, 'DevToolsActivePort');
  const port = await waitFor('debug port', () => fs.existsSync(portFile) && Number(fs.readFileSync(portFile, 'utf8').split(/\r?\n/)[0]));
  const tab = await waitFor('dashboard renderer', async () => {
    try {
      return (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json())
        .find((item) => item.type === 'page' && item.url.startsWith('http://127.0.0.1'));
    } catch { return false; }
  });
  report.tab = { url: tab.url, title: tab.title };
  const ws = new WebSocket(tab.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { ws.once('open', resolve); ws.once('error', reject); });
  let sequence = 0;
  const pending = new Map();
  ws.on('message', (data) => {
    const message = JSON.parse(String(data));
    if (message.id && pending.has(message.id)) {
      const item = pending.get(message.id); pending.delete(message.id);
      message.error ? item.reject(new Error(JSON.stringify(message.error))) : item.resolve(message.result);
    }
  });
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++sequence;
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
  });
  const evaluate = async (expression) => {
    const result = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
    return result.result.value;
  };
  await send('Runtime.enable');
  await send('Page.enable');
  const body = await waitFor('group chat DOM', () => evaluate('document.body.innerText.includes("我的项目") && document.body.innerText.length > 100'));
  const token = await waitFor('desktop auth token', () => evaluate('window.mdcAuth?.getToken?.()'));
  report.checks.push({ name: 'desktop group-chat page', ok: Boolean(body), url: tab.url });
  report.checks.push({ name: 'desktop auth injection', ok: Boolean(token), tokenLength: token.length });
  const startTaskVisible = await evaluate('!!document.querySelector("#startTask") && !document.querySelector("#startTask").hidden');
  report.checks.push({ name: 'start-task button', ok: startTaskVisible });
  const api = async (route) => evaluate(`(async()=>{const r=await fetch(${JSON.stringify('/api/' + route)},{headers:{'x-mdc-token':${JSON.stringify(token)}}});return {status:r.status,data:await r.json()};})()`);
  for (const [name, route] of [['health', 'health'], ['projects', 'projects'], ['exams', 'exams'], ['releases', 'releases']]) {
    const result = await api(route);
    report.checks.push({ name: 'api ' + name, ok: result.status === 200, status: result.status, error: result.data?.error });
  }
  const image = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
  const homeShot = path.join(evidence, 'packaged-home.png');
  fs.writeFileSync(homeShot, Buffer.from(image.data, 'base64')); report.images.push(homeShot);
  for (const page of ['preview.html', 'release-center.html', 'exam-center.html']) {
    await send('Page.navigate', { url: new URL('/' + page, tab.url).href });
    await waitFor(page, () => evaluate('document.readyState === "complete" && document.title.length > 0'));
    const title = await evaluate('document.title');
    report.pages.push({ page, title, url: await evaluate('location.href') });
    const shot = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
    const file = path.join(evidence, 'packaged-' + page.replace('.html', '') + '.png');
    fs.writeFileSync(file, Buffer.from(shot.data, 'base64')); report.images.push(file);
  }
  report.ok = report.checks.every((check) => check.ok) && report.pages.length === 3;
  report.finishedAt = new Date().toISOString();
  fs.writeFileSync(path.join(evidence, 'packaged-smoke.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
  process.exitCode = report.ok ? 0 : 1;
}
main().catch((error) => {
  report.errors.push(String(error?.stack || error));
  fs.writeFileSync(path.join(evidence, 'packaged-smoke.json'), JSON.stringify(report, null, 2));
  console.error(JSON.stringify(report, null, 2));
  process.exitCode = 1;
}).finally(() => {
  try { app.kill(); } catch {}
  wsCleanup: try { for (const p of [profile]) { /* keep profile for evidence; no formal data */ } } catch {}
});
