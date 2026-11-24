import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { SettingsCenter } from '../src/core/settings-center';

test('team assignments persist an ordered primary and fallback chain', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-v2-role-chain-'));
  try {
    const center = new SettingsCenter(dir);
    const agents = center.listAgents();
    const workers = agents.filter((agent) => agent.role === 'worker').slice(0, 2);
    assert.ok(workers.length >= 1);
    const team = center.createTeam({
      name: 'Role Chain',
      members: [
        { agentId: workers[0].id, projectRole: 'worker', isLead: true, enabled: true, priority: 10 },
        ...(workers[1] ? [{ agentId: workers[1].id, projectRole: 'worker' as const, isLead: false, enabled: true, priority: 9 }] : []),
      ],
      assignments: {
        worker: {
          primaryAgentId: workers[0].id,
          fallbackAgentIds: workers[1] ? [workers[1].id] : [],
        },
      },
    });
    assert.equal(team.assignments?.worker.primaryAgentId, workers[0].id);
    assert.deepEqual(team.assignments?.worker.fallbackAgentIds, workers[1] ? [workers[1].id] : []);
    const reopened = new SettingsCenter(dir);
    assert.deepEqual(reopened.getTeam(team.id)?.assignments, team.assignments);
    const updated = reopened.updateTeam(team.id, { members: workers.map((agent, index) => ({
      agentId: agent.id, projectRole: 'worker', isLead: index === 0, enabled: true, priority: 10 - index,
    })) });
    assert.equal(updated.assignments?.worker.primaryAgentId, workers[0].id);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
