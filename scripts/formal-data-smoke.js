'use strict';
/**
 * Validate an installed/backup Multi app against a COPY of the formal profile.
 * This never points MDC_DESKTOP_PROFILE at the real user data.
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const WebSocket = require('ws');

const exe = process.argv[2];
const sourceData = process.argv[3];
const output = process.argv[4];
const label = process.argv[5] || 'installed';
if (!exe || !sourceData || !output) throw new Error('Usage: node formal-data-smoke.js <exe> <studio-data-copy-source> <output.json> [label]');
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'mdc-formal-data-'));
const studio = path.join(profile, 'studio');
fs.mkdirSync(studio, { recursive: true });
fs.cpSync(sourceData, path.join(studio, 'data'), { recursive: true });
for (const name of ['config', 'logs', 'tools']) {
  const source = path.join(path.dirname(sourceData), name);
  if (fs.existsSync(source)) fs.cpSync(source, path.join(studio, name), { recursive: true });
}
const env = {};
for (const [key, value] of Object.entries(process.env)) {
  if (['electron_run_as_node', 'no_proxy'].includes(key.toLowerCase())) continue;
  env[key] = value;
}
env.MDC_DESKTOP_PROFILE = profile;
env.MDC_NO_SPLASH = '1';
const app = spawn(exe, ['--remote-debugging-port=0', '--remote-debugging-address=127.0.0.1'], { cwd: path.dirname(exe), env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
const errors = [];
app.stderr.on('data', (data) => { const text = String(data).trim(); if (text) errors.push(text.slice(0, 500)); });
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function waitFor(label, fn, timeout = 30000) {
  const end = Date.now() + timeout;
  let last;
  while (Date.now() < end) {
    try { const outcome = await fn(); if (outcome) return outcome; } catch (error) { last = error; }
    await delay(200);
  }
  throw new Error('Timed out: ' + label + (last ? ' / ' + last.message : ''));
}
async function main() {
  const portFile = path.join(profile, 'DevToolsActivePort');
  const port = await waitFor('debug port', () => fs.existsSync(portFile) && Number(fs.readFileSync(portFile, 'utf8').split(/\r?\n/)[0]));
  const tab = await waitFor('renderer', async () => {
    try { return (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find((item) => item.type === 'page' && item.url.startsWith('http://127.0.0.1')); }
    catch { return false; }
  });
  const ws = new WebSocket(tab.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { ws.once('open', resolve); ws.once('error', reject); });
  let sequence = 0; const pending = new Map();
  ws.on('message', (data) => { const message = JSON.parse(String(data)); if (message.id && pending.has(message.id)) { const item = pending.get(message.id); pending.delete(message.id); message.error ? item.reject(new Error(JSON.stringify(message.error))) : item.resolve(message.result); } });
  const send = (method, params = {}) => new Promise((resolve, reject) => { const id = ++sequence; pending.set(id, { resolve, reject }); ws.send(JSON.stringify({ id, method, params })); });
  const evaluate = async (expression) => { const result = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }); if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text); return result.result.value; };
  await send('Runtime.enable'); await send('Page.enable');
  await waitFor('group chat', () => evaluate('document.body.innerText.includes("我的项目")'));
  const token = await waitFor('token', () => evaluate('window.mdcAuth?.getToken?.()'));
  const api = async (route) => evaluate(`(async()=>{const r=await fetch(${JSON.stringify('/api/' + route)},{headers:{'x-mdc-token':${JSON.stringify(token)}}});return {status:r.status,data:await r.json()};})()`);
  const legacy = label.startsWith('legacy');
  const projects = await api('projects');
  const settings = await api('settings');
  const exams = legacy ? { status: 0, data: { units: [] } } : await api('exams');
  const release = legacy ? { status: 0, data: {} } : await api('releases');
  const image = await send('Page.captureScreenshot', { format: 'png' });
  const shot = output.replace(/\.json$/, '') + '-' + label + '.png';
  fs.writeFileSync(shot, Buffer.from(image.data, 'base64'));
  const report = {
    ok: projects.status === 200 && settings.status === 200 && (legacy || (exams.status === 200 && release.status === 200)),
    label, exe, profile, tab: { url: tab.url, title: tab.title },
    counts: { projects: projects.data?.items?.length ?? -1, providers: settings.data?.providers?.length ?? -1, examUnits: exams.data?.units?.length ?? -1 },
    statuses: { projects: projects.status, settings: settings.status, exams: exams.status, releases: release.status },
    screenshot: shot, errors, at: new Date().toISOString(),
  };
  fs.writeFileSync(output, JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
  process.exitCode = report.ok ? 0 : 1;
  app.kill();
}
main().catch((error) => { const report = { ok: false, label, exe, error: String(error?.stack || error), errors }; fs.writeFileSync(output, JSON.stringify(report, null, 2)); console.error(JSON.stringify(report, null, 2)); process.exitCode = 1; app.kill(); });
