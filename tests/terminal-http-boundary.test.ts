import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startServer } from '../src/server';

test('HTTP terminal denial is a permission error and creates no session or process', async () => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'm3-terminal-http-'));
  const service = await startServer({port: 0, baseDir: folder, dataDir: path.join(folder, 'data')});
  try {
    const response = await fetch(service.url + '/api/visual/sessions', {
      method: 'POST', headers: {'content-type': 'application/json'},
      body: JSON.stringify({agentId: 'test', agentName: 'test', provider: 'scripted', cwd: folder}),
    });
    assert.equal(response.status, 403);
    assert.equal((await response.json() as {error:string}).error, 'EXTERNAL_EXECUTION_REQUIRES_OS_ISOLATION');
    const listed = await fetch(service.url + '/api/visual/sessions');
    const body = await listed.json() as {sessions: unknown[]};
    assert.deepEqual(body.sessions, []);
  } finally {
    await service.close();
    fs.rmSync(folder, {recursive:true});
  }
});
