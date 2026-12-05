import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { runInNewContext } from 'node:vm';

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


test('task center binds each rendered run action and restores its label after failure', async () => {
  const html = fs.readFileSync(path.join(dashboard, 'task-center.html'), 'utf8');
  const script = html.match(/<script>([\s\S]*?)<\/script>/)?.[1];
  assert.ok(script);
  const elements = new Map<string, object>();
  const requests: string[] = [];
  interface RunButton {
    textContent: string;
    disabled: boolean;
    dataset: { runId: string; runAction: string };
    addEventListener(type: string, listener: () => Promise<void>): void;
    click?: () => Promise<void>;
  }
  let button: RunButton | undefined;
  function select(id: string) {
    const existing = elements.get(id);
    if (existing) return existing;
    const element = {
      textContent: '', value: '', querySelector: select,
      addEventListener() {},
      querySelectorAll: () => id === '#runs' && button ? [button] : [],
    };
    if (id === '#runs') Object.defineProperty(element, 'innerHTML', {
      set(markup: string) {
        assert.match(markup, /data-run-action="pause"/);
        button = {
          textContent: '暂停', disabled: false,
          dataset: { runId: 'run/1', runAction: 'pause' },
          addEventListener(type, listener) {
            if (type === 'click') this.click = listener;
          },
        };
      },
    });
    elements.set(id, element);
    return element;
  }
  runInNewContext(script, {
    document: { querySelector: select },
    window: { mdcEscape: String, mdcTime: String, async mdcApi(url: string) {
      if (url === '/api/state') return { orchestrationRuns: [{ id: 'run/1', status: 'running' }] };
      requests.push(url);
      if (requests.length === 1) throw new Error('fixture failure');
      return {};
    } },
  });
  await new Promise<void>(resolve => setImmediate(resolve));
  assert.ok(button?.click, 'new run buttons must have a click handler');
  await button.click();
  assert.equal(button.disabled, false);
  assert.equal(button.textContent, '暂停');
  await button.click();
  assert.deepEqual(requests, Array(2).fill('/api/orchestrator/runs/run%2F1/pause'));
  assert.ok(button?.click, 'refreshed run buttons must have a click handler');
});
