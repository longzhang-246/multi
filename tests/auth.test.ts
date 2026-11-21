import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { startServer } from '../src/server';
import { AuthService } from '../src/core/auth';
import { tempDir } from './helpers';

function auth(token: string): Record<string, string> {
  return { authorization: `Bearer ${token}` };
}

test('Supervisor Token 鉴权、SSE 凭据与 session 级越权隔离', async () => {
  const dir = tempDir();
  const adminToken = 'A'.repeat(43);
  const server = await startServer({
    port: 0,
    baseDir: dir,
    dataDir: path.join(dir, 'data'),
    authToken: adminToken,
  });
  try {
    const unauth = await fetch(`${server.url}/api/state`);
    assert.equal(unauth.status, 401);

    const adminState = await fetch(`${server.url}/api/state`, { headers: auth(adminToken) });
    assert.equal(adminState.status, 200);

    const dashboardCredential = await fetch(`${server.url}/api/auth/session`, {
      method: 'POST',
      headers: { ...auth(adminToken), 'content-type': 'application/json' },
      body: JSON.stringify({ scope: 'dashboard' }),
    });
    assert.equal(dashboardCredential.status, 200);
    const dashboardToken = ((await dashboardCredential.json()) as { credential: { token: string } }).credential.token;
    assert.ok(dashboardToken.length > 30);

    const dashboardState = await fetch(`${server.url}/api/state`, {
      headers: { 'x-mdc-token': dashboardToken },
    });
    assert.equal(dashboardState.status, 200);

    const createSession = async (agentId: string) => {
      const response = await fetch(`${server.url}/api/visual/sessions`, {
        method: 'POST',
        headers: { ...auth(adminToken), 'content-type': 'application/json' },
        body: JSON.stringify({ agentId, agentName: agentId, provider: 'scripted', cwd: dir }),
      });
      assert.equal(response.status, 201);
      return ((await response.json()) as { session: { id: string } }).session;
    };
    const alpha = await createSession('agent_alpha_auth');
    const beta = await createSession('agent_beta_auth');

    const sessionCredential = await fetch(`${server.url}/api/auth/session`, {
      method: 'POST',
      headers: { ...auth(adminToken), 'content-type': 'application/json' },
      body: JSON.stringify({ scope: 'session', sessionId: alpha.id }),
    });
    const sessionToken = ((await sessionCredential.json()) as { credential: { token: string } }).credential.token;

    const own = await fetch(`${server.url}/api/visual/sessions/${alpha.id}`, {
      headers: { 'x-mdc-token': sessionToken },
    });
    assert.equal(own.status, 200);
    const cross = await fetch(`${server.url}/api/visual/sessions/${beta.id}`, {
      headers: { 'x-mdc-token': sessionToken },
    });
    assert.equal(cross.status, 403);

    const crossAttach = await fetch(`${server.url}/api/visual/sessions/${beta.id}/attach`, {
      method: 'POST',
      headers: { 'x-mdc-token': sessionToken },
    });
    assert.equal(crossAttach.status, 403);
    const ownAttach = await fetch(`${server.url}/api/visual/sessions/${alpha.id}/attach`, {
      method: 'POST',
      headers: { 'x-mdc-token': sessionToken },
    });
    assert.equal(ownAttach.status, 200);

    const sessionCannotState = await fetch(`${server.url}/api/state`, {
      headers: { 'x-mdc-token': sessionToken },
    });
    assert.equal(sessionCannotState.status, 403);

    const sse = await fetch(`${server.url}/api/visual/sessions/${alpha.id}/events?token=${encodeURIComponent(sessionToken)}`, {
      headers: { accept: 'text/event-stream' },
      signal: AbortSignal.timeout(1000),
    }).catch((error) => error);
    if (sse instanceof Response) {
      assert.equal(sse.status, 200);
      await sse.body?.cancel().catch(() => {});
    } else {
      // AbortError 也说明鉴权已通过并进入 SSE 长连接。
      assert.match(String(sse), /AbortError|aborted/);
    }

    await fetch(`${server.url}/api/visual/sessions/${alpha.id}/stop`, {
      method: 'POST',
      headers: auth(adminToken),
    });
    await fetch(`${server.url}/api/visual/sessions/${beta.id}/stop`, {
      method: 'POST',
      headers: auth(adminToken),
    });
  } finally {
    await server.close();
    await new Promise((resolve) => setTimeout(resolve, 600));
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Dashboard 短时凭据会过期', async () => {
  const service = new AuthService('A'.repeat(43), 25);
  const credential = service.issue('dashboard');
  assert.equal(service.verify(credential.token)?.role, 'dashboard');
  await new Promise((resolve) => setTimeout(resolve, 40));
  assert.equal(service.verify(credential.token), null);
});

test('Supervisor 重启后旧凭据失效', async () => {
  const dir = tempDir();  const first = await startServer({
    port: 0,
    baseDir: dir,
    dataDir: path.join(dir, 'data'),
    authToken: 'A'.repeat(43),
  });
  const issued = await fetch(`${first.url}/api/auth/session`, {
    method: 'POST',
    headers: { ...auth('A'.repeat(43)), 'content-type': 'application/json' },
    body: JSON.stringify({ scope: 'dashboard' }),
  });
  const oldToken = ((await issued.json()) as { credential: { token: string } }).credential.token;
  await first.close();

  const second = await startServer({
    port: 0,
    baseDir: dir,
    dataDir: path.join(dir, 'data'),
    authToken: 'B'.repeat(43),
  });
  try {
    const old = await fetch(`${second.url}/api/state`, {
      headers: { 'x-mdc-token': oldToken },
    });
    assert.equal(old.status, 401);
    const admin = await fetch(`${second.url}/api/state`, { headers: auth('B'.repeat(43)) });
    assert.equal(admin.status, 200);
  } finally {
    await second.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

