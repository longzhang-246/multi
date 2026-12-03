import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startServer } from '../../src/server';

async function main() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'm3-batch2-ui-'));
  const repo = path.resolve(__dirname, '../../..');
  const token = 'b'.repeat(40);
  const server = await startServer({ port: 0, baseDir: repo, dataDir: path.join(root, 'data'), dashboardDir: path.join(repo, 'dashboard'), authToken: token });
  try {
    for (const [page, marker] of [['/workbench.html', '/api/v3/projects'], ['/projects.html', '/api/v3/projects'], ['/requirements.html', '/api/v3/projects'], ['/team.html', '/api/v3/projects'], ['/results.html', '/api/v3/projects'], ['/chat.html', '/api/v3/projects'], ['/settings3.html', '/api/v3/settings']] as const) {
      const res = await fetch(`${server.url}${page}`, { headers: { authorization: `Bearer ${token}` } });
      assert.equal(res.status, 200);
      const html = await res.text();
      assert.ok(html.includes(marker), `${page} missing ${marker}`);
      if (page === '/settings3.html') { assert.ok(html.includes('/api/settings')); assert.ok(html.includes('Provider / Model')); assert.ok(html.includes('api/settings/providers')); assert.ok(html.includes('addProvider')); assert.ok(html.includes('api/settings/providers')); assert.ok(html.includes('data-test-provider')); assert.ok(html.includes('/api/v3/plugins')); assert.ok(html.includes('插件中心')); assert.ok(html.includes('/api/v3/plugins')); assert.ok(html.includes('data-plugin-runs')); assert.ok(html.includes('pluginRuns')); assert.ok(html.includes('data-plugin-uninstall')); assert.ok(html.includes('installPlugin')); assert.ok(html.includes('data-plugin-perms')); assert.ok(html.includes('data-plugin-revoke')); assert.ok(html.includes('费用')); assert.ok(html.includes('admin/revoke')); assert.ok(html.includes('/permissions')); assert.ok(html.includes('plugins/admin/')); }
    }
    const shellRes = await fetch(`${server.url}/ui/shell.js`, { headers: { authorization: `Bearer ${token}` } });
    const shell = await shellRes.text();
    for (const pair of [['工作台', '/workbench.html'], ['我的项目', '/projects.html']] as const) {
      assert.ok(shell.includes(pair[0]) && shell.includes(pair[1]), `nav missing ${pair[0]}`);
    }
    console.log(JSON.stringify({ ok: true, pages: ['workbench','projects','requirements','team','results','chat','settings3'], nav: 'six' }, null, 2));
  } finally { await server.close(); }
}
main().catch(error => { console.error(error); process.exit(1); });
