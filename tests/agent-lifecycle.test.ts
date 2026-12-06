import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { SettingsCenter } from '../src/core/settings-center';

test('new agents stay DRAFT and cannot be enabled or selected before testing', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'm3-agent-lifecycle-'));
  try {
    const center = new SettingsCenter(dir);
    const agent = center.createAgent({
      name: 'Lifecycle Agent', role: 'clerk', providerId: 'provider-deepseek', modelId: 'deepseek-default',
      permissions: ['project.read', 'file.read'], capabilities: ['documentation'], budgetUsd: 1, timeoutMs: 60000, concurrency: 1,
    });
    assert.equal(agent.lifecycle, 'DRAFT');
    assert.equal(center.eligibleAgents().some((item) => item.id === agent.id), false);
    assert.throws(() => center.enableAgent(agent.id), /READY/);
    assert.equal(center.selectAgentExecution('clerk')?.agentId === agent.id, false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
