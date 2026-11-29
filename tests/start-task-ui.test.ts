import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

test('group chat exposes a real Start Task action at the latest plan, not a permanent button', () => {
  const html = fs.readFileSync(path.resolve(__dirname, '..', '..', 'dashboard', 'group-chat.html'), 'utf8');
  const js = fs.readFileSync(path.resolve(__dirname, '..', '..', 'dashboard', 'group-chat.js'), 'utf8');
  assert.ok(!html.includes('id="startTask"'));
  assert.match(html, /data-start-plan/);
  assert.match(js, /startTaskFromChat/);
  assert.match(js, /\/api\/autonomous\/run/);
  assert.match(js, /isConfirmOnly/);
});
