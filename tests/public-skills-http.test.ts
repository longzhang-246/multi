import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startServer } from '../src/server';

test('settings HTTP and skills page expose and persist Apple Design public skill', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'multi-skills-http-'));
  const token = 'public-skills-http-token-000000';
  const app = await startServer({ port: 0, baseDir: path.resolve('.'), dataDir: dir, authToken: token });
  try {
    const headers = { authorization: 'Bearer ' + token, 'content-type': 'application/json' };
    const settings = await fetch(app.url + '/api/settings', { headers });
    assert.equal(settings.status, 200);
    const body = await settings.json() as any;
    const apple = body.settings.publicSkills.find((skill: any) => skill.id === 'skill_apple_design');
    assert.ok(apple);
    assert.equal(apple.enabled, true);
    assert.match(apple.content, /setPointerCapture/);

    const page = await fetch(app.url + '/skills.html');
    assert.equal(page.status, 200);
    assert.match(await page.text(), /公共技能/);

    const custom = { ...apple, id: 'skill_custom_http', name: '自定义 HTTP 技能', content: '先读后写。', enabled: true };
    const patch = await fetch(app.url + '/api/settings', { method: 'PATCH', headers, body: JSON.stringify({ publicSkills: [custom] }) });
    assert.equal(patch.status, 200);
    const after = await patch.json() as any;
    assert.deepEqual(after.settings.publicSkills.map((skill: any) => skill.id), ['skill_custom_http']);
    const reopened = await fetch(app.url + '/api/settings', { headers });
    const reopenedBody = await reopened.json() as any;
    assert.deepEqual(reopenedBody.settings.publicSkills.map((skill: any) => skill.id), ['skill_custom_http']);
  } finally {
    await app.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
