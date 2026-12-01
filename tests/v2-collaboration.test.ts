import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { CollaborationStore } from '../src/core/collaboration';

test('project conversations and messages are append-only, isolated, and redact secrets', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-v2-chat-'));
  try {
    const store = new CollaborationStore(dir);
    const conversation = store.ensureDefault('project-a');
    const other = store.ensureDefault('project-b');
    assert.notEqual(conversation.id, other.id);
    const user = store.appendMessage('project-a', conversation.id, {
      content: '请检查进度，key=sk-fixture-secret',
    });
    assert.equal(user.messageType, 'user_message');
    assert.match(user.content, /请检查进度/);
    assert.doesNotMatch(user.content, /sk-fixture-secret/);
    const agent = store.appendMessage('project-a', conversation.id, {
      senderAgentId: 'agent-planner', receiverAgentId: 'agent-developer',
      messageType: 'agent_message', content: '任务已分配',
    });
    assert.equal(agent.senderAgentId, 'agent-planner');
    assert.throws(() => store.appendMessage('project-a', conversation.id, { messageType: 'requirement_update', content: '改成时钟' }), /baseline/);
    const update = store.appendMessage('project-a', conversation.id, { messageType: 'requirement_update', senderRole: 'BOSS', baselineId: 'req_x', baselineVersion: 1, content: '批准变更' });
    assert.equal(update.baselineId, 'req_x');
    assert.equal(update.baselineVersion, 1);
    const messages = store.listMessages('project-a', conversation.id);
    assert.equal(messages.length, 3);
    assert.equal(messages[0].conversationId, conversation.id);
    assert.equal(store.listMessages('project-b', other.id).length, 0);
    assert.equal(store.listConversations('project-a')[0].id, conversation.id);
    const reopened = new CollaborationStore(dir);
    assert.equal(reopened.listMessages('project-a', conversation.id).length, 3);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
