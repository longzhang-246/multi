'use strict';
/**
 * Real Electron smoke for the 1.0 product pages. Run with:
 *   node_modules/.bin/electron scripts/ui-1.0-pages-smoke.js
 */
const { app, BrowserWindow } = require('electron');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { startServer } = require('../dist/src/server');

const root = path.resolve(__dirname, '..');
const evidenceDir = path.join(root, 'docs', 'evidence');
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'mdc-ui10-'));
const projectRoot = path.join(profile, 'project');
fs.mkdirSync(projectRoot, { recursive: true });
fs.writeFileSync(path.join(projectRoot, 'index.html'), '<!doctype html><html><body><h1 id="preview-title">Multi 1.0 Preview</h1><p>real artifact</p></body></html>');

let server;
const results = [];
const errors = [];
app.on('window-all-closed', () => { /* keep the smoke process alive between pages */ });
async function loadPage(url, selector, expression) {
  const win = new BrowserWindow({ show: false, width: 1280, height: 900, webPreferences: { sandbox: true } });
  try {
    await win.loadURL(url);
    await new Promise((resolve) => setTimeout(resolve, 500));
    const value = await win.webContents.executeJavaScript(expression);
    results.push({ url, selector, value });
    const image = await win.webContents.capturePage();
    const file = path.join(evidenceDir, 'ui-1.0-' + new URL(url).pathname.replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '') + '.png');
    fs.writeFileSync(file, image.toPNG());
    return value;
  } finally {
    win.destroy();
  }
}

app.whenReady().then(async () => {
  try {
    fs.mkdirSync(evidenceDir, { recursive: true });
    server = await startServer({ port: 0, baseDir: root, dataDir: path.join(profile, 'data') });
    const project = server.store.createProject({ name: 'UI 1.0 Preview', rootPath: projectRoot, baseBranch: 'main' });
    await loadPage(`${server.url}/exam-center.html`, '#rows', '(async()=>{const r=await fetch("/api/exams",{headers:{"x-mdc-token":""}});return {status:r.status,body:document.body.innerText.slice(0,300),rows:document.querySelectorAll("#rows tr").length};})()');
    await loadPage(`${server.url}/preview.html?project=${encodeURIComponent(project.id)}`, '#frame', '(async()=>{const r=await fetch("/api/projects/' + project.id + '/preview");const d=await r.json();return {status:r.status,entry:d.entrypoint,artifacts:d.artifacts?.length||0,title:document.title};})()');
    await loadPage(`${server.url}/release-center.html`, '#current', '({title:document.title,text:document.body.innerText.slice(0,300)})');
    const report = { ok: errors.length === 0 && results.length === 3, profile, results, errors, at: new Date().toISOString() };
    fs.writeFileSync(path.join(evidenceDir, 'ui-1.0-pages-smoke.json'), JSON.stringify(report, null, 2));
    console.log(JSON.stringify(report, null, 2));
    process.exitCode = report.ok ? 0 : 1;
  } catch (error) {
    errors.push(String(error?.stack || error));
    fs.writeFileSync(path.join(evidenceDir, 'ui-1.0-pages-smoke.json'), JSON.stringify({ ok: false, errors, results }, null, 2));
    console.error(error);
    process.exitCode = 1;
  } finally {
    if (server) await server.close().catch(() => undefined);
    app.quit();
  }
});
