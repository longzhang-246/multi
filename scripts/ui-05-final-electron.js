'use strict';

const { app, BrowserWindow } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');

const config = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
assert.match(config.url, /^http:\/\/127\.0\.0\.1:\d+$/);
app.setPath('userData', config.profile);
app.setPath('sessionData', config.profile);

app.whenReady().then(async () => {
  const window = new BrowserWindow({ width: 1280, height: 800, useContentSize: true, webPreferences: { sandbox: true } });
  window.removeMenu();
  const wc = window.webContents;
  const js = (source) => wc.executeJavaScript(source);
  const records = { electron: process.versions.electron, pid: process.pid, requests: [], images: [], ok: false };
  const recordFile = path.join(config.evidence, 'electron.json');
  async function wait(label, get, timeout = 20000) {
    const deadline = Date.now() + timeout;
    while (Date.now() < deadline) {
      const value = await get();
      if (value) return value;
      await delay(100);
    }
    throw Error('Electron timed out: ' + label);
  }
  async function click(selector) {
    const point = await js(`(() => {
      const element = document.querySelector(${JSON.stringify(selector)});
      if (!element) throw Error('Missing click target');
      element.scrollIntoView({ block: 'center' });
      const bounds = element.getBoundingClientRect();
      const x = bounds.left + bounds.width / 2, y = bounds.top + bounds.height / 2;
      const hit = document.elementFromPoint(x, y);
      return { x, y, matched: hit === element || element.contains(hit), hit: hit?.outerHTML.slice(0, 180), width: innerWidth, height: innerHeight };
    })()`);
    assert.ok(point.matched, selector + ' ' + JSON.stringify(point));
    for (const type of ['mousePressed', 'mouseReleased']) {
      await wc.debugger.sendCommand('Input.dispatchMouseEvent', { x: point.x, y: point.y, type, button: 'left', clickCount: 1 });
    }
  }
  const see = (selector, text, timeout) => wait(text, () => js(`document.querySelector(${JSON.stringify(selector)})?.textContent.includes(${JSON.stringify(text)})`), timeout);
  async function shot(name, width, height, theme) {
    await delay(250);
    const geometry = await js('({ width: innerWidth, height: innerHeight, scroll: document.documentElement.scrollWidth, theme: document.body.dataset.theme })');
    assert.equal(geometry.width, width);
    assert.equal(geometry.height, height);
    assert.equal(geometry.theme, theme);
    assert.ok(geometry.scroll <= geometry.width, JSON.stringify(geometry));
    const screenshot = await wc.debugger.sendCommand('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
    fs.writeFileSync(path.join(config.evidence, name + '.png'), Buffer.from(screenshot.data, 'base64'));
    records.images.push({ name, ...geometry });
  }
  try {
    await window.loadURL(config.url);
    wc.debugger.attach('1.3');
    await wc.debugger.sendCommand('Network.enable');
    const requests = new Map();
    wc.debugger.on('message', (_, method, params) => {
      if (method === 'Network.requestWillBeSent' && params.request.method === 'POST') {
        const entry = { path: new URL(params.request.url).pathname };
        records.requests.push(entry);
        requests.set(params.requestId, entry);
      }
      if (method === 'Network.responseReceived' && requests.has(params.requestId)) requests.get(params.requestId).status = params.response.status;
    });
    await wait('onboarding', () => js('!document.querySelector("#stOnboarding").hidden'));
    await click('#stOnboardingSkip');
    await wait('onboarding dismissed', () => js('document.querySelector("#stOnboarding").hidden'));
    await click('.nav a[href="#manualCenter"]');
    await wait('manual route', () => js('document.body.hasAttribute("data-manual-page")'));
    await see('#mcPlanSelect', 'Electron UI-05 acceptance');
    await click('[data-mc-action="approve"]');
    await see('#mcApprovalState', '已批准');
    for (const [index, key] of ['Frontend UI', 'Backend API', 'Review changes', 'Test project'].entries()) {
      await click(`[data-task-key="${key}"] [data-mc-task="approve"]`);
      await see('#mcApprovalState', `${index + 1}/4`);
    }
    await click('[data-mc-action="execute"]');
    await see('#mcRunDetail', '正在执行');
    await click('[data-mc-action="pause-run"]');
    await see('#mcRunState', '已暂停');
    await see('#mcRunDetail', '已暂停');
    const theme = await js('document.body.dataset.theme');
    await shot('electron-paused', 1280, 800, theme);
    await click('[data-mc-action="resume-run"]');
    await see('#mcRunState', '运行中');
    await see('#mcRunState', '已完成', 45000);
    await see('#mcRunDetail', '5 / 5');
    await click('#mcRunDetail summary');
    await see('#mcRunDetail details', 'WorkerId');
    assert.equal(await js('document.querySelector("#mcRunDetail details").open'), true);
    await click('[data-run-inspect="diff"]');
    await see('#mcDiagnostic', 'diff --git');
    await click('[data-run-inspect="logs"]');
    await see('#mcDiagnostic', 'scripted');
    for (const mode of ['light', 'dark']) {
      for (let i = 0; i < 3 && await js('document.body.dataset.theme') !== mode; i++) await click('#mcTheme');
      await wait(mode, () => js(`document.body.dataset.theme === "${mode}"`));
      for (const [width, height] of [[1280, 800], [1440, 900], [1920, 1080]]) {
        window.setContentSize(width, height);
        await wc.debugger.sendCommand('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
        await js('document.querySelector("#mcRunDetail").scrollIntoView({ block: "start" })');
        await shot(`electron-${mode}-${width}x${height}`, width, height, mode);
      }
    }
    assert.ok(records.requests.some((entry) => entry.path.endsWith('/execute') && entry.status === 202));
    assert.ok(records.requests.some((entry) => entry.path.endsWith('/pause') && entry.status === 200));
    assert.ok(records.requests.some((entry) => entry.path.endsWith('/resume') && entry.status === 200));
    records.ok = true;
  } catch (error) {
    records.error = error.stack;
    console.error(error);
    try { fs.writeFileSync(path.join(config.evidence, 'electron-failure.png'), (await wc.capturePage()).toPNG()); } catch { /* process may have already closed */ }
  } finally {
    fs.writeFileSync(recordFile, JSON.stringify(records, null, 2));
    window.destroy();
    app.exit(records.ok ? 0 : 1);
  }
});
