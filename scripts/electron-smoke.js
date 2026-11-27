'use strict';
const { app, BrowserWindow } = require('electron');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'mdc-electron-smoke-'));
const dataDir = path.join(temp, 'data');
const evidence = path.join(root, 'docs', 'evidence', 'q002-r-electron-smoke.json');

app.disableHardwareAcceleration();
app.whenReady().then(async () => {
  const report = { startedAt: new Date().toISOString(), ok: false, errors: [] };
  let server;
  let win;
  try {
    const { startServer } = require(path.join(root, 'dist', 'src', 'server.js'));
    server = await startServer({
      port: 0,
      baseDir: root,
      dataDir,
      dashboardDir: path.join(root, 'dashboard'),
    });
    win = new BrowserWindow({
      show: false,
      width: 1280,
      height: 800,
      webPreferences: { contextIsolation: true, nodeIntegration: false },
    });
    win.webContents.on('render-process-gone', (_event, details) => report.errors.push(`render-process-gone:${details.reason}`));
    win.webContents.on('did-fail-load', (_event, code, description) => report.errors.push(`did-fail-load:${code}:${description}`));
    await win.loadURL(`${server.url}/group-chat.html`);
    await new Promise((resolve) => setTimeout(resolve, 1500));
    report.title = await win.webContents.executeJavaScript('document.title');
    report.url = win.webContents.getURL();
    report.bodyLength = await win.webContents.executeJavaScript('document.body.innerText.length');
    report.hasGroupList = await win.webContents.executeJavaScript("Boolean(document.querySelector('#groups'))");
    report.hasApiEntry = await win.webContents.executeJavaScript("Boolean(document.querySelector('#apiEntry'))");
    report.ok = report.hasGroupList && report.hasApiEntry && report.bodyLength > 0 && report.errors.length === 0;
  } catch (error) {
    report.errors.push(String(error && error.stack || error));
  } finally {
    try { if (win) win.destroy(); } catch { /* ignore */ }
    try { if (server) await server.close(); } catch (error) { report.errors.push(`close:${String(error)}`); }
    fs.mkdirSync(path.dirname(evidence), { recursive: true });
    fs.writeFileSync(evidence, JSON.stringify(report, null, 2));
    console.log(JSON.stringify(report, null, 2));
    app.exit(report.ok ? 0 : 1);
  }
});
