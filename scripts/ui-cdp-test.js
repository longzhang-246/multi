'use strict';
/* Minimal Edge CDP client: real browser clicks for V1.1 acceptance. */
const fs = require('node:fs');
const net = require('node:net');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');
const path = require('node:path');

const edge = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const url = process.argv[2] || 'http://127.0.0.1:7802';
const outDir = path.resolve(process.argv[3] || 'docs/evidence/v1.1-ui');
const profile = path.join(process.env.TEMP, 'edge-cdp-' + crypto.randomBytes(4).toString('hex'));
fs.mkdirSync(outDir, { recursive: true });
const port = 9333;
const browser = spawn(edge, ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, url], { stdio: 'ignore', windowsHide: true });

function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }
async function getJson(p) { const r = await fetch(`http://127.0.0.1:${port}${p}`); return r.json(); }
function connectWs(wsUrl) {
  return new Promise((resolve, reject) => {
    const u = new URL(wsUrl);
    const key = crypto.randomBytes(16).toString('base64');
    const sock = net.connect(Number(u.port), u.hostname, () => {
      sock.write(`GET ${u.pathname}${u.search} HTTP/1.1\r\nHost: ${u.host}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: ${key}\r\nSec-WebSocket-Version: 13\r\n\r\n`);
    });
    let handshook = false;
    let buffer = Buffer.alloc(0);
    const listeners = [];
    sock.on('data', (chunk) => {
      buffer = Buffer.concat([buffer, chunk]);
      if (!handshook) {
        const idx = buffer.indexOf('\r\n\r\n');
        if (idx < 0) return;
        handshook = true; buffer = buffer.subarray(idx + 4);
        resolve({
          send(obj) {
            const payload = Buffer.from(JSON.stringify(obj));
            const mask = crypto.randomBytes(4);
            let header;
            if (payload.length < 126) header = Buffer.from([0x81, 0x80 | payload.length]);
            else { header = Buffer.alloc(4); header[0] = 0x81; header[1] = 0x80 | 126; header.writeUInt16BE(payload.length, 2); }
            const masked = Buffer.alloc(payload.length);
            for (let i = 0; i < payload.length; i += 1) masked[i] = payload[i] ^ mask[i % 4];
            sock.write(Buffer.concat([header, mask, masked]));
          },
          on(fn) { listeners.push(fn); },
          close() { sock.destroy(); },
        });
      }
      while (buffer.length >= 2) {
        const op = buffer[0] & 0x0f;
        let len = buffer[1] & 0x7f; let offset = 2;
        if (len === 126) { if (buffer.length < 4) return; len = buffer.readUInt16BE(2); offset = 4; }
        else if (len === 127) { if (buffer.length < 10) return; len = Number(buffer.readBigUInt64BE(2)); offset = 10; }
        const masked = (buffer[1] & 0x80) !== 0;
        const need = offset + (masked ? 4 : 0) + len;
        if (buffer.length < need) return;
        let payload = buffer.subarray(offset + (masked ? 4 : 0), need);
        if (masked) { const mask = buffer.subarray(offset, offset + 4); payload = Buffer.from(payload.map((b, i) => b ^ mask[i % 4])); }
        buffer = buffer.subarray(need);
        if (op === 1) { try { for (const fn of listeners) fn(JSON.parse(payload.toString('utf8'))); } catch { /* ignore */ } }
        if (op === 9) { /* ping ignored */ }
      }
    });
    sock.on('error', reject);
  });
}
async function main() {
  await sleep(2500);
  const pages = await getJson('/json/list');
  const wantPort = new URL(url).port;
  const page = pages.find((p) => p.type === 'page' && (() => { try { return new URL(p.url).port === wantPort; } catch { return false; } })()) || pages.find((p) => p.type === 'page' && p.url.startsWith('http'));
  if (!page) throw new Error('no page');
  const ws = await connectWs(page.webSocketDebuggerUrl);
  let seq = 0;
  const pending = new Map();
  ws.on((msg) => { if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); } });
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++seq; pending.set(id, resolve); ws.send({ id, method, params }); setTimeout(() => { if (pending.has(id)) { pending.delete(id); reject(new Error('cdp timeout ' + method)); } }, 10000);
  });
  const evaluate = async (expression) => {
    const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (r.result?.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description || r.result.exceptionDetails.text || 'js error');
    return r.result?.result?.value;
  };
  await send('Page.enable'); await send('Runtime.enable');
  await sleep(2500);
  const before = await evaluate(`({models:document.querySelectorAll('.model-card').length, deck:!!document.getElementById('commandDeck'), mode:document.body.className, api:document.getElementById('commandHealth')?.textContent})`);
  await evaluate(`[...document.querySelectorAll('#performanceSwitch button')].find(b=>b.dataset.performance==='high').click()`);
  await sleep(500);
  const high = await evaluate(`({mode:document.body.className, saved:localStorage.getItem('mdc.v11.performance'), active:document.querySelector('#performanceSwitch .active')?.dataset.performance})`);
  await evaluate(`[...document.querySelectorAll('#performanceSwitch button')].find(b=>b.dataset.performance==='low').click()`);
  await sleep(500);
  const low = await evaluate(`({mode:document.body.className, saved:localStorage.getItem('mdc.v11.performance'), active:document.querySelector('#performanceSwitch .active')?.dataset.performance})`);
  const fault = [];
  if (url.includes('7804')) {
    for (const mode of ['500', 'timeout', 'offline', 'normal']) {
      await fetch(`http://127.0.0.1:7804/__fault?mode=${mode}`);
      await evaluate(`document.getElementById('commandRetry')?.click()`);
      await sleep(mode === 'timeout' ? 14000 : 5500);
      if (mode === 'normal') { await evaluate('location.reload()'); await sleep(3000); }
      const state = await evaluate(`({ apiState:document.body.dataset.apiState, hidden:document.getElementById('commandError')?.hidden, text:document.getElementById('commandErrorText')?.textContent, health:document.getElementById('commandHealth')?.textContent })`);
      fault.push({ mode, state });
      if (mode === 'timeout' || mode === 'normal') {
        const shotState = await send('Page.captureScreenshot', { format: 'png' });
        fs.writeFileSync(path.join(outDir, mode === 'timeout' ? 'timeout-error.png' : 'recovered.png'), Buffer.from(shotState.result.data, 'base64'));
      }
    }
  }
  const shot = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true });
  fs.writeFileSync(path.join(outDir, 'command-center-cdp.png'), Buffer.from(shot.result.data, 'base64'));

  // Real Worker buttons: caller prepares a running fixture worker; find action button and click.
  const action = process.argv[4];
  let actionResult = null;
  if (action) {
    actionResult = [];
    for (const act of action.split(',')) {
      const clicked = await evaluate(`(() => { const b=document.querySelector('[data-worker-action="${act}"]'); if(!b) return {clicked:false, text:'no button'}; b.click(); return {clicked:true, text:b.textContent}; })()`);
      await sleep(2600);
      const status = await evaluate(`fetch('/api/workers').then(r=>r.json()).then(j=>(j.workers||[]).map(w=>({id:w.workerId,status:w.status})))`);
      actionResult.push({ requested: act, clicked, status });
    }
  }
  fs.writeFileSync(path.join(outDir, 'cdp-result.json'), JSON.stringify({ before, high, low, fault, action: actionResult }, null, 2));
  console.log(JSON.stringify({ before, high, low, fault, action: actionResult }, null, 2));
  ws.close(); browser.kill();
}
main().catch((e) => { console.error(e); browser.kill(); process.exit(1); });
