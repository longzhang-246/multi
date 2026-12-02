import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createMulti3Context } from '../../src/core/multi3/bootstrap';
import { Multi3Api } from '../../src/core/multi3/api';
import { ChatService } from '../../src/core/multi3/chat';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'm3-isolation-'));
const ctx = createMulti3Context(path.join(root, 'db.sqlite'));
const api = new Multi3Api(ctx);
const aRoot = path.join(root, 'a'); const bRoot = path.join(root, 'b'); fs.mkdirSync(aRoot); fs.mkdirSync(bRoot);
const a = ctx.projects.create('A', aRoot, 'A'); const b = ctx.projects.create('B', bRoot, 'B');
for (const [pid, plan, task] of [[a, 'pa', 'ta'], [b, 'pb', 'tb']] as const) {
  ctx.db.prepare('INSERT INTO requirements VALUES (?,?,?,?)').run('r' + pid, pid, 'goal', Date.now());
  ctx.db.prepare("INSERT INTO requirement_versions VALUES (?,?,1,'h','{}','FROZEN',?)").run('rv' + pid, 'r' + pid, Date.now());
  ctx.db.prepare('INSERT INTO plans VALUES (?,?,?,?)').run(plan, pid, 'rv' + pid, Date.now());
  ctx.db.prepare("INSERT INTO plan_versions VALUES (?,?,1,'h','{}','PROPOSED',?)").run('pv' + pid, plan, Date.now());
  ctx.db.prepare("INSERT INTO agents VALUES (?,?, 'developer','PASSED','[]')").run('agent' + pid, 'Agent' + pid);
  ctx.db.prepare('INSERT INTO project_agents VALUES (?,?)').run(pid, 'agent' + pid);
  ctx.db.prepare("INSERT INTO plan_tasks (id,plan_version_id,task_key,title,owner_agent_id,acceptance_json,output_artifacts_json,status) VALUES (?,?,?,?,?,?,?,?)").run(task, 'pv' + pid, task, task, 'agent' + pid, '[]', '[]', 'READY');
}
const wbA = api.handle({ method: 'GET', pathname: `/api/v3/projects/${a}/workbench` }).body;
const wbB = api.handle({ method: 'GET', pathname: `/api/v3/projects/${b}/workbench` }).body;
assert.equal(wbA.project.id, a); assert.equal(wbB.project.id, b);
assert.equal(wbA.plan.id, 'pv' + a); assert.equal(wbB.plan.id, 'pv' + b);
assert.deepEqual(wbA.roadmap.nodes.map((n: any) => n.key), ['ta']);
assert.deepEqual(wbB.roadmap.nodes.map((n: any) => n.key), ['tb']);
const chat = new ChatService(ctx.db, ctx.audit);
const ca = chat.createConversation(a, 'A'); const cb = chat.createConversation(b, 'B');
chat.send({ conversationId: ca, senderType: 'USER', content: 'A only', mentionedAgentIds: ['agent' + a], requestId: 'ra' });
chat.send({ conversationId: cb, senderType: 'USER', content: 'B only', mentionedAgentIds: ['agent' + b], requestId: 'rb' });
assert.equal(chat.messages(ca).length, 1); assert.equal(chat.messages(ca)[0].content, 'A only');
assert.equal(chat.messages(cb).length, 1); assert.equal(chat.messages(cb)[0].content, 'B only');
console.log(JSON.stringify({ ok: true, aPlan: wbA.plan.id, bPlan: wbB.plan.id, aTasks: 1, bTasks: 1, chatSeparated: true }, null, 2));
