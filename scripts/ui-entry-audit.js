'use strict';
/**
 * UI-REDESIGN-001 page/entry audit. Starts the real HTTP server, fetches every
 * dashboard HTML page, verifies shared shell injection and navigation targets.
 * It does not assert visual pixels; Electron screenshots cover that separately.
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { startServer } = require('../dist/src/server');

const root = path.resolve(__dirname, '..');
const dashboard = path.join(root, 'dashboard');
const evidence = path.join(root, 'docs', 'evidence', 'ui-redesign');
fs.mkdirSync(evidence, { recursive: true });

async function main() {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'mdc-ui-audit-'));
  const server = await startServer({
    port: 0,
    baseDir: temp,
    dataDir: path.join(temp, 'data'),
    logDir: path.join(temp, 'logs'),
    dashboardDir: dashboard,
    authToken: 'ui-redesign-audit-token',
  });
  const report = { ok: false, startedAt: new Date().toISOString(), pages: [], navigation: [], errors: [] };
  try {
    const htmlFiles = fs.readdirSync(dashboard).filter((file) => file.endsWith('.html')).sort();
    for (const file of htmlFiles) {
      const response = await fetch(`${server.url}/${file}`);
      const body = await response.text();
      const title = /<title>([^<]*)<\/title>/i.exec(body)?.[1] || '';
      const injected = body.includes('/ui/tokens.css') && body.includes('/ui/shell.js');
      const shellInDom = body.includes('ui-page') || file === 'group-chat.html';
      const entry = { file, status: response.status, title, injected, shellInDom, bytes: Buffer.byteLength(body) };
      if (response.status !== 200 || !injected) report.errors.push(`${file}: status=${response.status} injected=${injected}`);
      report.pages.push(entry);
    }
    const shell = fs.readFileSync(path.join(dashboard, 'ui', 'shell.js'), 'utf8');
    for (const match of shell.matchAll(/href:\s*'([^']+)'/g)) {
      const href = match[1];
      const target = href.split('?')[0].replace(/^\//, '');
      const exists = fs.existsSync(path.join(dashboard, target));
      const entry = { href, target, exists };
      if (!exists) report.errors.push(`navigation target missing: ${href}`);
      report.navigation.push(entry);
    }
    const tokens = fs.readFileSync(path.join(dashboard, 'ui', 'tokens.css'), 'utf8');
    const groupChat = fs.readFileSync(path.join(dashboard, 'group-chat.html'), 'utf8');
    const settings = fs.readFileSync(path.join(dashboard, 'settings.html'), 'utf8');
    const checks = {
      darkTheme: tokens.includes('data-theme="dark"'),
      density: tokens.includes('data-density="compact"'),
      navRail: shell.includes('mdcRail'),
      startTaskButton: groupChat.includes('id="startTask"'),
      settingsNewPages: ['exam-center.html', 'preview.html', 'release-center.html'].every((page) => settings.includes(page)),
      newCenters: ['team-center.html', 'task-center.html', 'quality-center.html', 'context-center.html', 'experience-center.html'].every((page) => fs.existsSync(path.join(dashboard, page))),
    };
    for (const [key, value] of Object.entries(checks)) if (!value) report.errors.push(`check failed: ${key}`);
    report.checks = checks;
    report.pageCount = report.pages.length;
    report.navigationCount = report.navigation.length;
    report.ok = report.errors.length === 0;
  } finally {
    await server.close();
    fs.rmSync(temp, { recursive: true, force: true });
    report.finishedAt = new Date().toISOString();
    fs.writeFileSync(path.join(evidence, 'ui-entry-audit.json'), JSON.stringify(report, null, 2));
    console.log(JSON.stringify(report, null, 2));
    process.exitCode = report.ok ? 0 : 1;
  }
}
main().catch((error) => {
  fs.mkdirSync(evidence, { recursive: true });
  fs.writeFileSync(path.join(evidence, 'ui-entry-audit.json'), JSON.stringify({ ok: false, error: String(error?.stack || error) }, null, 2));
  console.error(error);
  process.exitCode = 1;
});
