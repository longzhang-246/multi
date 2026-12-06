import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { AuditLog } from '../../src/core/multi3/audit';
import { openMulti3Db } from '../../src/core/multi3/db';
import { ChatService } from '../../src/core/multi3/chat';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'm3-chat-'));
const db = openMulti3Db(path.join(root, 'db.sqlite'));
const audit = new AuditLog(db, path.join(root, 'anchor.json'));
const chat = new ChatService(db, audit);
db.prepare('INSERT INTO projects VALUES (?,?,?,?)').run('p', 'P', root, Date.now());
for (const id of ['a', 'b', 'c']) {
  db.prepare("INSERT INTO agents VALUES (?,?, 'developer','PASSED','[]')").run(id, id);
  db.prepare("INSERT INTO project_agents VALUES ('p',?)").run(id);
}
const conversationId = chat.createConversation('p', 'Main');
const sent = chat.send({ conversationId, senderType: 'USER', senderId: 'boss', content: '@a @b', mentionedAgentIds: ['a', 'b'], requestId: 'req-1' });
assert.equal(sent.dispatchIds.length, 2); assert.equal(sent.duplicate, false);
assert.equal((db.prepare("SELECT COUNT(*) AS n FROM chat_dispatches WHERE requested_agent_id='c'").get() as any).n, 0);
const duplicate = chat.send({ conversationId, senderType: 'USER', content: '@a @b', mentionedAgentIds: ['a', 'b'], requestId: 'req-1' });
assert.equal(duplicate.duplicate, true); assert.equal(duplicate.messageId, sent.messageId);
const [d1, d2] = sent.dispatchIds;
chat.complete(d1, 'a', 'deepseek', 'm', 'reply a');
assert.equal((db.prepare("SELECT status FROM chat_dispatches WHERE id=?").get(d2) as any).status, 'PENDING');
assert.throws(() => chat.complete(d2, 'c', 'deepseek', 'm', 'fallback'), /SILENT_FALLBACK_FORBIDDEN/);
chat.complete(d2, 'b', 'deepseek', 'm', 'reply b');
assert.equal(chat.messages(conversationId).length, 3);
assert.throws(() => db.prepare("UPDATE chat_messages SET content='hacked' WHERE id=?").run(sent.messageId), /CHAT_MESSAGE_IMMUTABLE/);
assert.throws(() => db.prepare("DELETE FROM chat_messages WHERE id=?").run(sent.messageId), /CHAT_MESSAGE_IMMUTABLE/);
console.log(JSON.stringify({ ok: true, dispatchIds: sent.dispatchIds, duplicate: duplicate.duplicate, messages: chat.messages(conversationId).length, audit: audit.verify().ok }, null, 2));
