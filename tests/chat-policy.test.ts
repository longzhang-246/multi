import test from 'node:test';
import assert from 'node:assert/strict';
import { taskResponders, canRespondToTask } from '../src/core/multi3/chat-policy';

test('task-scoped chat only allows lead, owner and assigned reviewer', () => {
  const allowed = taskResponders({ leadAgentId: 'lead', ownerAgentId: 'dev', reviewerAgentId: 'rev' });
  assert.deepEqual([...allowed].sort(), ['dev', 'lead', 'rev']);
  for (const id of ['lead', 'dev', 'rev']) assert.equal(canRespondToTask(id, allowed), true);
  for (const id of ['outsider', '', 'unassigned']) assert.equal(canRespondToTask(id, allowed), false);
  const noReviewer = taskResponders({ leadAgentId: 'lead', ownerAgentId: 'dev' });
  assert.equal(canRespondToTask('rev', noReviewer), false);
});
