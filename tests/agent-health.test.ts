import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { StateStore, newId, nowIso } from '../src/core/store';
import { AgentHealthMonitor } from '../src/core/agent-health';
import { Run } from '../src/core/types';

function baseRun(id: string, taskId: string, status: Run['status'], heartbeatAt?: string, pid?: number): Run {
  return {
    id, taskId, agentId: 'ag', provider: 'deepseek', status,
    runToken: 't', workspacePath: 'w', pid, startedAt: nowIso(), heartbeatAt,
  };
}

test('AgentHealthMonitor 区分 Idle/Running/Stalled/Failed，不把无 heartbeat 的长任务误判死机', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mdc-health-'));
  try {
    const store = new StateStore(path.join(dir, 'data'));
    store.load();
    const project = store.createProject({ name: 'h', rootPath: dir, baseBranch: 'main' });
    const idle = store.upsertAgent({ id: 'idle', name: 'idle', role: 'worker', provider: 'deepseek', status: 'idle' });
    const running = store.upsertAgent({ id: 'running', name: 'running', role: 'worker', provider: 'qwen', status: 'running', currentTaskId: 't_running', currentRunId: 'r_running' });
    const stale = store.upsertAgent({ id: 'stale', name: 'stale', role: 'worker', provider: 'deepseek', status: 'running', currentTaskId: 't_stale', currentRunId: 'r_stale' });
    const failed = store.upsertAgent({ id: 'failed', name: 'failed', role: 'worker', provider: 'deepseek', status: 'running', currentTaskId: 't_failed', currentRunId: 'r_failed' });
    const noHeartbeat = store.upsertAgent({ id: 'noheart', name: 'noheart', role: 'worker', provider: 'deepseek', status: 'running', currentTaskId: 't_noheart', currentRunId: 'r_noheart' });
    const crashed = store.upsertAgent({ id: 'crashed', name: 'crashed', role: 'worker', provider: 'deepseek', status: 'running', currentTaskId: 't_crashed', currentRunId: 'r_crashed' });
    const providerFailed = store.upsertAgent({ id: 'pfailed', name: 'pfailed', role: 'worker', provider: 'qwen', status: 'running', currentTaskId: 't_pfailed', currentRunId: 'r_pfailed' });
    store.state.runs.push(
      baseRun('r_running', 't_running', 'running', new Date().toISOString()),
      baseRun('r_stale', 't_stale', 'running', new Date(Date.now() - 120000).toISOString()),
      { ...baseRun('r_failed', 't_failed', 'failed'), errorMessage: 'boom' },
      baseRun('r_noheart', 't_noheart', 'running'),
      baseRun('r_crashed', 't_crashed', 'running', new Date().toISOString(), 999999),
      { ...baseRun('r_pfailed', 't_pfailed', 'failed'), errorCode: 'quota', errorMessage: 'quota exceeded' },
    );
    const monitor = new AgentHealthMonitor(store, { heartbeatTimeoutMs: 30000 });
    const byId = Object.fromEntries(monitor.snapshot().map((item) => [item.agentId, item]));
    assert.equal(byId.idle.status, 'Idle');
    assert.equal(byId.running.status, 'Running');
    assert.equal(byId.stale.status, 'Stalled');
    assert.equal(byId.failed.status, 'Failed');
    assert.equal(byId.noheart.status, 'Running');
    assert.equal(byId.crashed.status, 'ProcessCrashed');
    assert.equal(byId.pfailed.status, 'ProviderFailed');
    assert.match(byId.noheart.reason, /无 heartbeat/);
    assert.equal(monitor.summary().Running >= 2, true);
    assert.ok(project.id);
    assert.ok(idle.id && running.id && stale.id && failed.id && noHeartbeat.id && crashed.id && providerFailed.id);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
