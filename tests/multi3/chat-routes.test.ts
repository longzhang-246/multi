import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createMulti3Context } from '../../src/core/multi3/bootstrap';
import { Multi3Api } from '../../src/core/multi3/api';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'm3-chat3-'));
const ctx = createMulti3Context(path.join(root, 'db.sqlite'), path.join(root, 'anchor.json'));
const api = new Multi3Api(ctx);
const boss = { type: 'BOSS', id: 'boss', role: 'BOSS' } as const;
fs.mkdirSync(path.join(root, 'p1')); fs.mkdirSync(path.join(root, 'p2'));
const p1 = ctx.projects.create('p1', path.join(root, 'p1'), 'p1');
const p2 = ctx.projects.create('p2', path.join(root, 'p2'), 'p2');
for (const [pid, aid] of [[p1, 'a'], [p1, 'b'], [p1, 'c'], [p2, 'x']] as const) {
  ctx.db.prepare("INSERT INTO agents VALUES (?,?, 'developer','PENDING','[]')").run(aid, aid);
  ctx.db.prepare('INSERT INTO project_agents VALUES (?,?)').run(pid, aid);
}
const c1 = api.handle({ method: 'POST', pathname: `/api/v3/projects/${p1}/conversations`, body: { name: 'A/B only' }, actor: boss });
assert.equal(c1.status, 201);
dbPrepare(ctx, p1);
const conv = c1.body.conversationId;
const sent = api.handle({ method: 'POST', pathname: `/api/v3/conversations/${conv}/messages`, body: { content: '请 A 和 B 处理', mentionedAgentIds: ['a', 'b'], requestId: 'req-1' }, actor: boss });
assert.equal(sent.status, 201); assert.equal(sent.body.dispatchIds.length, 2);
const cDispatches = ctx.db.prepare("SELECT COUNT(*) AS n FROM chat_dispatches WHERE requested_agent_id='c'").get() as any;
assert.equal(cDispatches.n, 0);
const first = sent.body.dispatchIds[0];
assert.throws(() => ctx.chat.complete(first, 'c', 'scripted', 'test', 'C 擅自接管'), /SILENT_FALLBACK_FORBIDDEN/);
ctx.chat.bindToTask(first, 'cv', 'ct', p1);
const planned = api.handle({ method: 'POST', pathname: `/api/v3/projects/${p1}/plans/cv/dispatch`, body: { conversationId: conv }, actor: boss });
assert.equal(planned.status, 200); assert.equal(planned.body.duplicate, true);
ctx.chat.complete(first, 'a', 'scripted', 'test', 'A 收到');
ctx.chat.complete(sent.body.dispatchIds[1], 'b', 'scripted', 'test', 'B 收到');
const history = api.handle({ method: 'GET', pathname: `/api/v3/conversations/${conv}/messages` });
assert.equal(history.body.messages.length, 3);
const c2 = api.handle({ method: 'POST', pathname: `/api/v3/projects/${p2}/conversations`, body: { name: 'other' }, actor: boss });
const otherMsgs = api.handle({ method: 'GET', pathname: `/api/v3/conversations/${c2.body.conversationId}/messages` });
assert.equal(otherMsgs.body.messages.length, 0);
assert.equal(ctx.db.prepare('SELECT COUNT(*) AS n FROM chat_messages WHERE conversation_id=?').get(conv).n, 3);
console.log(JSON.stringify({ ok: true, plannedDispatch: planned.body.dispatchIds.length, bound: ctx.db.prepare('SELECT plan_task_id FROM chat_dispatches WHERE id=?').get(first).plan_task_id, conversation: conv, dispatches: sent.body.dispatchIds.length, messages: 3, cDispatches: 0, projectIsolation: true }, null, 2));

function dbPrepare(c: any, pid: string) {
  const db = c.db;
  db.prepare('INSERT INTO requirements VALUES (?,?,?,?)').run('cr', pid, 'goal', Date.now());
  db.prepare("INSERT INTO requirement_versions VALUES ('crv','cr',1,'h','{}','FROZEN',?)").run(Date.now());
  db.prepare('INSERT INTO plans VALUES (?,?,?,?)').run('cplan', pid, 'crv', Date.now());
  db.prepare("INSERT INTO plan_versions VALUES ('cv','cplan',1,'h','{}','PROPOSED',?)").run(Date.now());
  db.prepare("INSERT INTO plan_tasks (id,plan_version_id,task_key,title,owner_agent_id,acceptance_json,output_artifacts_json,status) VALUES ('ct','cv','T','T','a','[]','[]','READY')").run();
  db.prepare("INSERT INTO boss_identities VALUES ('cb','pem','ACTIVE',?)").run(Date.now());
  db.prepare("INSERT INTO boss_sessions VALUES ('cs','cb',?,NULL)").run(Date.now()+60000);
  db.prepare("INSERT INTO boss_approvals VALUES ('cap','cb','cs','PLAN','cv','h','PLAN_APPROVAL','APPROVED','cn',?,?, 'sig',NULL)").run(Date.now(), Date.now()+60000);
  db.prepare("INSERT INTO plan_approvals VALUES ('cpa','cv','cap','h',?)").run(Date.now());
  db.prepare("UPDATE plan_versions SET status='ACTIVE' WHERE id='cv'").run();
}
