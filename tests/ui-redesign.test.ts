import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(__dirname, '..', '..');
const dashboard = path.join(root, 'dashboard');

test('UI redesign has shared light tokens, shell and component primitives', () => {
  const tokens = fs.readFileSync(path.join(dashboard, 'ui', 'tokens.css'), 'utf8');
  const shell = fs.readFileSync(path.join(dashboard, 'ui', 'shell.js'), 'utf8');
  for (const token of ['--ui-accent', '--ui-bg', '--ui-radius', '--ui-shadow']) assert.match(tokens, new RegExp(token));
  assert.ok(!tokens.includes('data-theme="dark"'));
  assert.ok(!shell.includes('mdcTheme'));
  assert.match(tokens, /data-density="compact"/);
  for (const component of ['ui-card', 'ui-btn', 'ui-badge', 'ui-table', 'ui-empty', 'ui-progress', 'ui-metric']) assert.match(tokens, new RegExp(component));
  assert.match(shell, /mdcRail/);
  assert.match(shell, /mdcApi/);
});

test('redesigned centers remain available while primary rail stays minimal', () => {
  const pages = ['team-center.html', 'task-center.html', 'quality-center.html', 'context-center.html', 'experience-center.html', 'provider-center.html'];
  const shell = fs.readFileSync(path.join(dashboard, 'ui', 'shell.js'), 'utf8');
  for (const page of pages) assert.ok(fs.existsSync(path.join(dashboard, page)), page + ' missing');
  assert.match(shell, /label: '工作台'/);
  assert.match(shell, /label: 'Provider'/);
  assert.match(shell, /label: '设置'/);
  assert.doesNotMatch(shell, /label: '任务'/);
  assert.doesNotMatch(shell, /label: '团队'/);
  const files = fs.readdirSync(dashboard).filter((file) => file.endsWith('.html'));
  assert.ok(files.length >= 20, 'expected the existing page inventory to be preserved');
});

test('server injects the shared commercial shell into every HTML page', () => {
  const server = fs.readFileSync(path.join(root, 'src', 'server.ts'), 'utf8');
  assert.match(server, /\/ui\/tokens\.css/);
  assert.match(server, /\/ui\/shell\.js/);
  assert.match(server, /extension === '\.html'/);
});

test('start-task entry remains wired to a real run, not a chat-only confirmation', () => {
  const html = fs.readFileSync(path.join(dashboard, 'group-chat.html'), 'utf8');
  const js = fs.readFileSync(path.join(dashboard, 'group-chat.js'), 'utf8');
  assert.ok(!html.includes('id="startTask"'));
  assert.match(html, /data-start-plan/);
  assert.ok(fs.existsSync(path.join(dashboard, 'task-drawer.js')));
  assert.ok(fs.existsSync(path.join(dashboard, 'team-drawer.js')));
  assert.match(js, /\/api\/autonomous\/run/);
  assert.match(js, /isConfirmOnly/);
});
