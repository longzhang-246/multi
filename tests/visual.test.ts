import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { VisualActionLog } from '../src/core/visual/action-log';
import { InputBroker, InputLeaseError } from '../src/core/visual/input-broker';
import { VisualSessionManager } from '../src/core/visual/session-manager';
import { VisualWindowManager } from '../src/core/visual/window-manager';
import { tempDir } from './helpers';

function waitFor(predicate: () => boolean, timeoutMs = 5000): Promise<void> {
  return new Promise((resolve, reject) => {
    const started = Date.now();
    const timer = setInterval(() => {
      if (predicate()) {
        clearInterval(timer);
        resolve();
      } else if (Date.now() - started > timeoutMs) {
        clearInterval(timer);
        reject(new Error('waitFor timeout'));
      }
    }, 40);
  });
}

function identity(agentId: string) {
  return {
    agentId,
    agentName: agentId,
    provider: 'scripted',
    model: 'unit-test',
    taskId: `task-${agentId}`,
    taskTitle: 'visual test',
    cwd: process.cwd(),
  };
}

test('ActionLog 序列号/链式哈希/敏感信息脱敏', () => {
  const dir = tempDir();
  const file = path.join(dir, 'actions.jsonl');
  const log = new VisualActionLog(file, 'vs_1', 'agent_1');
  log.record('session.start', { shell: 'cmd.exe' });
  log.record('input.terminal', { data: 'password=SuperSecret123', apiKey: 'sk-abcdefghijklmnop' });
  log.record('session.stop', { reason: 'test' });

  const actions = log.read();
  assert.equal(actions.length, 3);
  assert.deepEqual(actions.map((action) => action.seq), [1, 2, 3]);
  assert.equal(actions[0].prevHash, 'genesis');
  assert.equal(actions[1].prevHash, actions[0].hash);
  assert.equal(log.verify(), true);

  const text = fs.readFileSync(file, 'utf8');
  assert.equal(text.includes('SuperSecret123'), false);
  assert.equal(text.includes('sk-abcdefghijklmnop'), false);
  assert.equal(text.includes('REDACTED'), true);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('InputBroker 原子租约：第二个 Agent 不能抢输入', () => {
  const broker = new InputBroker(5000);
  const first = broker.acquire('vs_a', 'agent_a');
  assert.deepEqual(first.devices, ['keyboard', 'mouse', 'clipboard']);
  assert.throws(() => broker.acquire('vs_b', 'agent_b'), InputLeaseError);
  assert.equal(broker.current()?.ownerAgentId, 'agent_a');

  const forced = broker.forceTakeover('vs_b', 'agent_b');
  assert.equal(forced.ownerAgentId, 'agent_b');
  assert.equal(broker.current()?.ownerSessionId, 'vs_b');

  broker.release(forced.id);
  assert.equal(broker.current(), null);
  broker.releaseAll();
});

test('两个 Agent 独立 ConPTY，输出不串流；detach 不停止；attach 恢复历史', async () => {
  const dir = tempDir();
  const manager = new VisualSessionManager({ runsDir: path.join(dir, 'visual') });
  const alpha = await manager.create({ identity: identity('agent_alpha') });
  const beta = await manager.create({ identity: identity('agent_beta') });
  assert.notEqual(alpha.id, beta.id);
  assert.notEqual(alpha.pid, beta.pid);

  manager.writeInput(alpha.id, 'echo ALPHA_ONLY\r\n', 'agent');
  manager.writeInput(beta.id, 'echo BETA_ONLY\r\n', 'agent');
  await waitFor(
    () =>
      manager.attach(alpha.id).history?.includes('ALPHA_ONLY') === true &&
      manager.attach(beta.id).history?.includes('BETA_ONLY') === true,
  );

  const alphaHistory = manager.attach(alpha.id).history || '';
  const betaHistory = manager.attach(beta.id).history || '';
  assert.equal(alphaHistory.includes('ALPHA_ONLY'), true);
  assert.equal(alphaHistory.includes('BETA_ONLY'), false);
  assert.equal(betaHistory.includes('BETA_ONLY'), true);
  assert.equal(betaHistory.includes('ALPHA_ONLY'), false);

  // 关闭第一个窗口：只 detach，终端仍运行
  manager.detach(alpha.id, 'win-1');
  assert.equal(manager.get(alpha.id)?.state, 'detached');
  manager.writeInput(alpha.id, 'echo AFTER_DETACH\r\n', 'agent');
  await waitFor(() => manager.attach(alpha.id).history?.includes('AFTER_DETACH') === true);
  assert.equal(manager.get(alpha.id)?.state, 'running');

  // 重新附着，仍然能拿到原终端历史
  const reattached = manager.attach(alpha.id);
  assert.equal(reattached.history?.includes('ALPHA_ONLY'), true);
  assert.equal(reattached.history?.includes('AFTER_DETACH'), true);

  manager.stop(alpha.id, 'test-end');
  manager.stop(beta.id, 'test-end');
  await new Promise((resolve) => setTimeout(resolve, 300));
  assert.throws(() => manager.attach(alpha.id), /会话已停止/);
  manager.stopAll();
  assert.equal(manager.get(alpha.id)?.state, 'stopped');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('人工接管暂停 Agent 输入，释放后恢复', async () => {
  const dir = tempDir();
  const manager = new VisualSessionManager({ runsDir: path.join(dir, 'visual') });
  const session = await manager.create({ identity: identity('agent_takeover') });
  await waitFor(() => manager.get(session.id)?.state === 'running');

  const takeover = manager.takeover(session.id, 'task-1');
  assert.equal(takeover.agentId, 'agent_takeover');
  assert.equal(takeover.lease, null); // ConPTY 不占物理输入
  assert.equal(manager.isAgentPaused('agent_takeover'), true);
  assert.throws(
    () => manager.writeInput(session.id, 'echo AGENT_SHOULD_NOT_RUN\r\n', 'agent'),
    /人工接管期间禁止/,
  );
  manager.writeInput(session.id, 'echo HUMAN_ALLOWED\r\n', 'human');
  await waitFor(() => manager.attach(session.id).history?.includes('HUMAN_ALLOWED') === true);
  const history = manager.attach(session.id).history || '';
  assert.equal(history.includes('AGENT_SHOULD_NOT_RUN'), false);

  manager.releaseTakeover(session.id);
  assert.equal(manager.isAgentPaused('agent_takeover'), false);
  manager.writeInput(session.id, 'echo AGENT_RESUMED\r\n', 'agent');
  await waitFor(() => manager.attach(session.id).history?.includes('AGENT_RESUMED') === true);
  manager.stop(session.id, 'test-end');
  await new Promise((resolve) => setTimeout(resolve, 200));
  fs.rmSync(dir, { recursive: true, force: true });
});

test('VisualWindowManager 关闭窗口只 detach，不 stop 会话；可重新打开', async () => {
  const dir = tempDir();
  const manager = new VisualSessionManager({ runsDir: path.join(dir, 'visual') });
  const session = await manager.create({ identity: identity('agent_window') });
  const opened: string[] = [];
  const host = {
    open: async () => {
      const id = `win_${opened.length + 1}`;
      opened.push(id);
      return id;
    },
    close: async () => {},
    focus: async () => {},
  };
  const windows = new VisualWindowManager(host, manager, (id) => `/visual.html?session=${id}`);
  const win1 = await windows.attach(session.id);
  assert.equal(windows.list().length, 1);
  await windows.closeWindow(win1);
  assert.equal(windows.list().length, 0);
  assert.equal(manager.get(session.id)?.state, 'detached');
  assert.notEqual(manager.get(session.id)?.state, 'stopped');

  manager.writeInput(session.id, 'echo WINDOW_DETACHED\r\n', 'agent');
  await waitFor(() => manager.attach(session.id).history?.includes('WINDOW_DETACHED') === true);

  const win2 = await windows.attach(session.id);
  assert.equal(win2, 'win_2');
  assert.equal(manager.get(session.id)?.state, 'running');
  await windows.closeWindow(win2);
  manager.stop(session.id, 'test-end');
  await new Promise((resolve) => setTimeout(resolve, 200));
  fs.rmSync(dir, { recursive: true, force: true });
});
