import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startServer } from '../../src/server';

async function main() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'm3-http-'));
  fs.mkdirSync(path.join(root, 'dashboard'), { recursive: true });
  fs.writeFileSync(path.join(root, 'dashboard', 'index.html'), '<html></html>');
  const token = 't'.repeat(40);
  const server = await startServer({ port: 0, baseDir: root, dataDir: path.join(root, 'data'), dashboardDir: path.join(root, 'dashboard'), authToken: token });
  try {
    const unauthorized = await fetch(`${server.url}/api/v3/health`);
    assert.equal(unauthorized.status, 401);
    const ok = await fetch(`${server.url}/api/v3/health`, { headers: { authorization: `Bearer ${token}` } });
    assert.equal(ok.status, 200);
    const body = await ok.json() as any;
    assert.equal(body.ok, true);
    assert.ok(body.counts);
    console.log(JSON.stringify({ ok: true, status: ok.status, body }, null, 2));
  } finally {
    await server.close();
  }
}
main().catch(error => { console.error(error); process.exit(1); });
