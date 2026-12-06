import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startServer } from '../src/server';

test('server starts, serves health, and closes cleanly', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'm3-server-lifecycle-'));
  const server = await startServer({ port: 0, baseDir: dir, dataDir: path.join(dir, 'data') });
  try {
    const health = await fetch(`${server.url}/api/health`);
    assert.equal(health.status, 200);
    const body = await health.json() as any;
    assert.equal(body.supervisorProtocol, 2);
  } finally {
    await server.close();
  }
  await assert.rejects(fetch(`${server.url}/api/health`));
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
});
