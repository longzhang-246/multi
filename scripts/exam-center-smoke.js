'use strict';
const { app, BrowserWindow } = require('electron');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mdc-exam-smoke-'));
const evidence = process.env.MULTI_EXAM_SMOKE_REPORT || path.join(root, 'docs', 'evidence', 'qual-002-exam-center-smoke.json');
app.setPath('userData', dataDir);

app.disableHardwareAcceleration();
app.whenReady().then(async () => {
  const report = { startedAt: new Date().toISOString(), ok: false, errors: [] };
  let server;
  let win;
  try {
    const { startServer } = require(path.join(root, 'dist', 'src', 'server.js'));
    server = await startServer({ port: 0, baseDir: root, dataDir, dashboardDir: path.join(root, 'dashboard') });
    win = new BrowserWindow({ show: false, width: 1280, height: 800, webPreferences: { contextIsolation: true, nodeIntegration: false } });
    win.webContents.on('render-process-gone', (_event, details) => report.errors.push(`render-process-gone:${details.reason}`));
    win.webContents.on('did-fail-load', (_event, code, description) => report.errors.push(`did-fail-load:${code}:${description}`));
    await win.loadURL(`${server.url}/exam-center.html`);
    await new Promise((resolve) => setTimeout(resolve, 1200));
    report.title = await win.webContents.executeJavaScript('document.title');
    report.url = win.webContents.getURL();
    report.bodyLength = await win.webContents.executeJavaScript('document.body.innerText.length');
    report.cards = await win.webContents.executeJavaScript("document.querySelectorAll('#cards .card').length");
    report.rows = await win.webContents.executeJavaScript("document.querySelectorAll('#rows tr').length");
    report.history = await win.webContents.executeJavaScript(`
      (() => {
        const entries = [...document.querySelectorAll('#rows details')];
        const first = entries[0];
        if (first) first.querySelector('summary').click();
        const charts = [...document.querySelectorAll('#rows .ability-chart')];
        const paintedCharts = charts.filter(canvas =>
          canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data.some((value, i) => i % 4 === 3 && value > 0)
        ).length;
        return {
          units: entries.length,
          opens: Boolean(first?.open),
          attempts: document.querySelectorAll('#rows details > ol > li').length,
          paintedCharts,
        };
      })()
    `);
    report.ok = report.history.units === 27 && report.history.opens && report.history.attempts >= 27 && report.history.paintedCharts > 0 && report.cards >= 5 && report.rows >= 27 && report.bodyLength > 100 && report.errors.length === 0;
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
