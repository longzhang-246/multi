import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startServer } from '../../src/server';

async function main() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'm3-ui-'));
  const repo = path.resolve(__dirname, '../../..');
  const token = 'u'.repeat(40);
  const server = await startServer({ port: 0, baseDir: repo, dataDir: path.join(root, 'data'), dashboardDir: path.join(repo, 'dashboard'), authToken: token });
  try {
    const response = await fetch(`${server.url}/multi3.html`, { headers: { authorization: `Bearer ${token}` } });
    assert.equal(response.status, 200);
    const html = await response.text();
    assert.match(html, /Multi 3\.0 项目路线图/);
    assert.match(html, /\/api\/v3\/health/);
    assert.match(html, /\/api\/v3\/plans\//);
    console.log(JSON.stringify({ ok: true, status: response.status, hasRoadmap: html.includes('任务 DAG'), length: html.length }, null, 2));
  } finally {
    await server.close();
  }
}
main().catch(error => { console.error(error); process.exit(1); });
