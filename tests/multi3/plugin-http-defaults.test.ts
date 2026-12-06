import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startServer } from '../../src/server';

test('fresh Multi HTTP exposes default plugins disabled and keeps them across restart', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'm3-plugin-http-'));
  const token = 'plugin-default-http-token-000000';
  const read = async (app: Awaited<ReturnType<typeof startServer>>) => {
    const response = await fetch(app.url + '/api/v3/plugins', {
      headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
    });
    assert.equal(response.status, 200);
    return (await response.json() as any).plugins as any[];
  };
  let first: any[] = [];
  const app1 = await startServer({ port: 0, baseDir: path.resolve('.'), dataDir: dir, authToken: token });
  try {
    first = await read(app1);
    assert.deepEqual(first.map((p) => p.id), ['file-tool', 'git-tool', 'test-runner']);
    assert.ok(first.every((p) => p.enabled === false));
  } finally {
    await app1.close();
  }
  const app2 = await startServer({ port: 0, baseDir: path.resolve('.'), dataDir: dir, authToken: token });
  try {
    const second = await read(app2);
    assert.deepEqual(second.map((p) => p.id), ['file-tool', 'git-tool', 'test-runner']);
    assert.ok(second.every((p) => p.enabled === false));
    assert.equal(second.length, first.length);
    const html = await fetch(app2.url + '/settings3.html');
    assert.equal(html.status, 200);
    assert.match(await html.text(), /pluginInstallId/);
  } finally {
    await app2.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
