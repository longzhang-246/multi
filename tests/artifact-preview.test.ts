import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { startServer } from '../src/server';
import { tempDir } from './helpers';

test('preview serves real project artifacts with an isolated session cookie', async () => {
  const dir = tempDir();
  const projectRoot = path.join(dir, 'project');
  const dataDir = path.join(dir, 'data');
  fs.mkdirSync(path.join(projectRoot, 'assets'), { recursive: true });
  fs.writeFileSync(path.join(projectRoot, 'index.html'), '<!doctype html><html><body><h1>preview-ok</h1><script>window.previewRan=true</script></body></html>');
  fs.writeFileSync(path.join(projectRoot, 'assets', 'style.css'), 'body{color:red}');
  fs.writeFileSync(path.join(projectRoot, 'secret.txt'), 'not for outside');
  const server = await startServer({ port: 0, baseDir: dir, dataDir });
  const project = server.store.createProject({ name: 'preview-e2e', rootPath: projectRoot, baseBranch: 'main' });
  try {
    const snapshotResponse = await fetch(`${server.url}/api/projects/${project.id}/preview`);
    assert.equal(snapshotResponse.status, 200);
    const snapshot = await snapshotResponse.json() as any;
    assert.equal(snapshot.entrypoint, 'index.html');
    assert.ok(snapshot.artifacts.some((artifact: any) => artifact.path === 'assets/style.css'));
    assert.match(snapshot.url, /\/preview\//);
    const cookie = snapshotResponse.headers.get('set-cookie');
    assert.ok(cookie && cookie.includes('mdc-preview='));
    const tokenCookie = cookie.split(';')[0];

    const page = await fetch(`${server.url}${snapshot.url}`, { headers: { cookie: tokenCookie } });
    assert.equal(page.status, 200);
    assert.match(await page.text(), /preview-ok/);

    const css = await fetch(`${server.url}/preview/${encodeURIComponent(project.id)}/assets/style.css`, { headers: { cookie: tokenCookie } });
    assert.equal(css.status, 200);
    assert.match(css.headers.get('content-type') || '', /text\/css/);

    const traversal = await fetch(`${server.url}/preview/${encodeURIComponent(project.id)}/../secret.txt`, { headers: { cookie: tokenCookie } });
    assert.equal(traversal.status, 404);

    const noToken = await fetch(`${server.url}/preview/${encodeURIComponent(project.id)}/index.html`);
    assert.equal(noToken.status, 403);
  } finally {
    await server.close().catch(() => undefined);
    try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); } catch { /* Windows handle */ }
  }
});
