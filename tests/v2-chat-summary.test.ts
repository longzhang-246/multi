import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { CollaborationStore } from '../src/core/collaboration';

test('conversation summary is deterministic and reports real participants', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-v2-summary-'));
  try {
    const store = new CollaborationStore(dir);
    const conversation = store.ensureDefault('project-summary');
    store.appendMessage('project-summary', conversation.id, { content: 'What is the status?' });
    store.appendMessage('project-summary', conversation.id, {
      senderAgentId: 'agent-planner', content: 'Development is running.',
    });
    const summary = store.summarize('project-summary', conversation.id);
    assert.equal(summary.messageCount, 2);
    assert.deepEqual(summary.participants.sort(), ['agent-planner', 'user']);
    assert.match(summary.lastUserMessage || '', /status/);
    assert.match(summary.lastAgentMessage || '', /Development/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
