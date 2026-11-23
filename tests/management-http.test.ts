import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { startServer } from '../src/server';
import { tempDir } from './helpers';

test('Management API persists projects and paginates tasks beyond dashboard snapshot limits', async () => {
  const dir = tempDir();
  const authToken = randomBytes(32).toString('base64url');
  const server = await startServer({ port: 0, baseDir: dir, authToken, scriptedOnly: { payloads: {} } });
  try {
    const session = await fetch(server.url + '/api/auth/session', {
      method: 'POST', headers: { authorization: 'Bearer ' + authToken, 'content-type': 'application/json' },
      body: JSON.stringify({ scope: 'dashboard' }),
    });
    assert.equal(session.status, 200);
    const { credential } = await session.json() as any;
    const headers = { authorization: 'Bearer ' + credential.token, 'content-type': 'application/json' };
    const get = async (route: string) => {
      const response = await fetch(server.url + route, { headers });
      assert.equal(response.status, 200, route);
      return response.json() as Promise<any>;
    };
    assert.equal((await fetch(server.url + '/api/projects')).status, 401);
    assert.deepEqual((await get('/api/projects')).items, []);
    const create = (body: unknown) => fetch(server.url + '/api/projects', { method: 'POST', headers, body: JSON.stringify(body) });
    assert.equal((await create({ name: ' ' })).status, 400);
    const created = await create({ name: 'Zeta', description: 'Management fixture', rootPath: dir });
    assert.equal(created.status, 201);
    const { project } = await created.json() as any;
    assert.equal(project.description, 'Management fixture');
    assert.ok(project.rootPath.startsWith(path.join(dir, 'data', 'managed-projects') + path.sep));
    assert.equal(execFileSync('git', ['-C', project.rootPath, 'branch', '--show-current'], { encoding: 'utf8' }).trim(), 'main');
    server.store.createProject({ name: 'Alpha', rootPath: dir, baseBranch: 'main' });
    assert.equal((await get('/api/projects?sort=name')).items[0].name, 'Alpha');
    assert.equal((await get('/api/projects?q=fixture')).total, 1);
    for (let index = 0; index < 125; index += 1) {
      server.store.createTask({
        id: 'managed-' + index, projectId: project.id, taskKey: String(index), inputHash: String(index),
        title: 'Task ' + index, description: '', role: 'worker', status: index === 0 ? 'Failed' : 'Ready',
        priority: 0, dependsOn: [], fileClaims: [], provider: 'scripted',
        acceptance: { file: process.execPath, args: [], display: 'fixture' },
        attempts: 0, maxAttempts: 1, repairCycles: 0, maxRepairCycles: 0, timeoutMs: 1000,
        createdAt: new Date(index * 1000).toISOString(), updatedAt: new Date(index * 1000).toISOString(),
      });
    }
    const list = await get('/api/tasks?size=50&page=3&projectId=' + project.id);
    assert.equal(list.total, 125);
    assert.equal(list.items.length, 25);
    assert.equal((await get('/api/tasks?group=failed')).items[0].id, 'managed-0');
    assert.equal((await get('/api/tasks/managed-0')).task.status, 'Failed');
    assert.equal((await get('/api/projects/' + project.id)).project.latestTask.id, 'managed-124');
    assert.equal((await fetch(server.url + '/api/tasks/missing', { headers })).status, 404);
  } finally {
    await server.close();
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
  }
});
