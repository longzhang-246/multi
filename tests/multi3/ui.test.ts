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
    assert.match(html, /\/approve/);
    assert.match(html, /BOSS 审批 ID/);
    const shellResponse = await fetch(`${server.url}/ui/shell.js`, { headers: { authorization: `Bearer ${token}` } });
    const shell = await shellResponse.text();
    for (const label of ['工作台', '我的项目', 'AI 群聊', 'AI 团队', '我的成果', '设置']) assert.ok(shell.includes(label), `missing nav ${label}`);
    console.log(JSON.stringify({ ok: true, status: response.status, hasRoadmap: html.includes('任务 DAG'), length: html.length }, null, 2));
  } finally {
    await server.close();
  }
}
main().catch(error => { console.error(error); process.exit(1); });
