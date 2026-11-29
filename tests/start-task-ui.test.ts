import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

test('group chat exposes a real Start Task button wired to a Run, not assign-only', () => {
  const html = fs.readFileSync(path.resolve(__dirname, '..', '..', 'dashboard', 'group-chat.html'), 'utf8');
  const js = fs.readFileSync(path.resolve(__dirname, '..', '..', 'dashboard', 'group-chat.js'), 'utf8');
  assert.match(html, /id="startTask"/);
  assert.match(html, /开始任务/);
  assert.match(js, /startTaskFromChat/);
  assert.match(js, /\/api\/autonomous\/run/);
  assert.match(js, /isConfirmOnly/);
});
