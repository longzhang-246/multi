import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openMulti3Db } from '../../src/core/multi3/db';
import { startServer } from '../../src/server';

async function main() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'm3-preview-'));
  const projectRoot = path.join(root, 'project');
  fs.mkdirSync(path.join(root, 'dashboard'), { recursive: true });
  fs.writeFileSync(path.join(root, 'dashboard', 'index.html'), '<html></html>');
  fs.mkdirSync(projectRoot, { recursive: true });
  fs.writeFileSync(path.join(projectRoot, 'result.txt'), 'real preview content');
  fs.writeFileSync(path.join(root, 'secret.txt'), 'must not leak');
  const token = 't'.repeat(40);
  const dataDir = path.join(root, 'data');
  const server = await startServer({ port: 0, baseDir: root, dataDir, dashboardDir: path.join(root, 'dashboard'), authToken: token });
  try {
    const db = openMulti3Db(path.join(dataDir, 'multi3.db'));
    db.prepare('INSERT INTO projects VALUES (?,?,?,?)').run('p', 'P', projectRoot, Date.now());
    db.close();
    const headers = { authorization: `Bearer ${token}` };
    const ok = await fetch(`${server.url}/api/v3/projects/p/preview/result.txt`, { headers });
    assert.equal(ok.status, 200);
    assert.equal(await ok.text(), 'real preview content');
    const actualSha = ok.headers.get('x-content-sha256');
    if (!actualSha) console.error('HEADERS', JSON.stringify(Object.fromEntries(ok.headers.entries())));
    assert.equal(actualSha, createHash('sha256').update('real preview content').digest('hex'));
    const traversal = await fetch(`${server.url}/api/v3/projects/p/preview/%2e%2e%2fsecret.txt`, { headers });
    assert.notEqual(traversal.status, 200);
    console.log(JSON.stringify({ ok: true, status: ok.status, sha: ok.headers.get('x-content-sha256'), traversal: traversal.status }, null, 2));
  } finally { await server.close(); }
}
main().catch(error => { console.error(error); process.exit(1); });
