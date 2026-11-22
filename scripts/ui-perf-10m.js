'use strict';
/* 10-minute per-mode real-browser performance sample. */
const fs = require('node:fs');
const net = require('node:net');
const crypto = require('node:crypto');
const { spawn, execFileSync } = require('node:child_process');
const path = require('node:path');

const mode = (process.argv[2] || 'balanced');
const port = Number(process.argv[3] || 9341);
const minutes = Number(process.argv[4] || 10);
const url = process.argv[5] || 'http://127.0.0.1:7802';
const outDir = path.resolve('docs/evidence/v1.1-ui');
const outFile = path.join(outDir, `perf-${mode}.jsonl`);
fs.mkdirSync(outDir, { recursive: true });
const profile = path.join(process.env.TEMP, `edge-perf-${mode}-${crypto.randomBytes(3).toString('hex')}`);
const edge = spawn('C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe', ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows', `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, url], { stdio: 'ignore', windowsHide: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function wsConnect(wsUrl) {
  return new Promise((resolve, reject) => {
    const u = new URL(wsUrl);
    const sock = net.connect(Number(u.port), u.hostname);
    const key = crypto.randomBytes(16).toString('base64');
    let handshook = false, buf = Buffer.alloc(0), listeners = [];
    sock.on('connect', () => sock.write(`GET ${u.pathname} HTTP/1.1\r\nHost: ${u.host}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: ${key}\r\nSec-WebSocket-Version: 13\r\n\r\n`));
    sock.on('data', (chunk) => {
      buf = Buffer.concat([buf, chunk]);
      if (!handshook) {
        const idx = buf.indexOf('\r\n\r\n'); if (idx < 0) return;
        handshook = true; buf = buf.subarray(idx + 4);
        resolve({ on: (fn) => listeners.push(fn), send: (obj) => sendFrame(obj), close: () => sock.destroy() });
      }
      while (buf.length >= 2) {
        const op = buf[0] & 15; let len = buf[1] & 127, off = 2;
        if (len === 126) { if (buf.length < 4) return; len = buf.readUInt16BE(2); off = 4; }
        else if (len === 127) { if (buf.length < 10) return; len = Number(buf.readBigUInt64BE(2)); off = 10; }
        const masked = (buf[1] & 128) !== 0; const need = off + (masked ? 4 : 0) + len;
        if (buf.length < need) return;
        let payload = buf.subarray(off + (masked ? 4 : 0), need);
        if (masked) { const mask = buf.subarray(off, off + 4); payload = Buffer.from(payload.map((b, i) => b ^ mask[i % 4])); }
        buf = buf.subarray(need);
        if (op === 1) { try { const msg = JSON.parse(payload.toString()); listeners.forEach((fn) => fn(msg)); } catch { /* ignore */ } }
      }
    });
    sock.on('error', reject);
    function sendFrame(obj) {
      const payload = Buffer.from(JSON.stringify(obj)); const mask = crypto.randomBytes(4);
      let header;
      if (payload.length < 126) header = Buffer.from([0x81, 0x80 | payload.length]);
      else { header = Buffer.alloc(4); header[0] = 0x81; header[1] = 0x80 | 126; header.writeUInt16BE(payload.length, 2); }
      const masked = Buffer.from(payload.map((b, i) => b ^ mask[i % 4]));
      sock.write(Buffer.concat([header, mask, masked]));
    }
  });
}
async function main() {
  await sleep(3000);
  const pages = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
  const page = pages.find((p) => p.type === 'page' && p.url.startsWith('http'));
  if (!page) throw new Error('no page');
  const ws = await wsConnect(page.webSocketDebuggerUrl);
  let seq = 0; const pending = new Map();
  ws.on((msg) => { if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); } });
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++seq; pending.set(id, resolve); ws.send({ id, method, params });
    setTimeout(() => { if (pending.has(id)) { pending.delete(id); reject(new Error('cdp timeout ' + method)); } }, 8000);
  });
  const evalJs = async (expression) => {
    const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (r.result?.exceptionDetails) throw new Error(r.result.exceptionDetails.text || 'js');
    return r.result?.result?.value;
  };
  await send('Runtime.enable'); await send('Performance.enable');
  await send('Page.bringToFront').catch(() => undefined);
  await send('Emulation.setPageVisibilityOverride', { visibility: 'visible' }).catch(() => undefined);
  await send('Page.setWebLifecycleState', { state: 'active' }).catch(() => undefined);
  await sleep(1500);
  await evalJs(`[...document.querySelectorAll('#performanceSwitch button')].find(b=>b.dataset.performance==='${mode}').click()`);
  await sleep(800);
  fs.writeFileSync(outFile, '');
  const started = Date.now();
  for (let i = 0; i <= minutes; i += 1) {
    const fps = await evalJs(`new Promise(resolve=>{let n=0;const s=performance.now();let done=false;function finish(extra){if(done)return;done=true;clearTimeout(t);resolve(Object.assign({fps:n,frameMs:n?((performance.now()-s)/n):0},extra||{}))}function f(){n++;if(performance.now()-s>=1000)finish();else requestAnimationFrame(f)}const t=setTimeout(()=>finish({throttled:true}),2500);requestAnimationFrame(f)})`);
    const dom = await evalJs(`({mode:document.body.className,animations:document.getAnimations().length,visible:!document.hidden,retryHidden:document.getElementById('commandError')?.hidden,workers:document.querySelector('#telemetryWorkers')?.textContent,apiState:document.body.dataset.apiState})`);
    const metrics = await send('Performance.getMetrics');
    const m = Object.fromEntries((metrics.result?.metrics || []).map((x) => [x.name, x.value]));
    let edgeRssMb = null;
    try {
      const out = execFileSync('powershell', ['-NoProfile', '-Command', `(Get-Process msedge -ErrorAction SilentlyContinue | Measure-Object WorkingSet64 -Sum).Sum`], { encoding: 'utf8', windowsHide: true }).trim();
      edgeRssMb = Math.round(Number(out || 0) / 1048576);
    } catch { /* optional */ }
    const row = { at: new Date().toISOString(), elapsedSec: Math.floor((Date.now() - started) / 1000), mode, fps: fps?.fps, frameMs: Number(fps?.frameMs?.toFixed(2)), animations: dom.animations, visible: dom.visible, apiState: dom.apiState, workers: dom.workers, jsHeapMb: Math.round((m.JSHeapUsedSize || 0) / 1048576), cpuTaskSec: Number((m.TaskDuration || 0).toFixed(2)), edgeRssMb };
    fs.appendFileSync(outFile, JSON.stringify(row) + '\n');
    console.log(JSON.stringify(row));
    if (i < minutes) await sleep(60000);
  }
  await send('Browser.close').catch(() => undefined);
  ws.close(); edge.kill();
}
main().catch((e) => { console.error(e); edge.kill(); process.exit(1); });
