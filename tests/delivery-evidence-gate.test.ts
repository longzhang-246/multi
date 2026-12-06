import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createMulti3Context } from '../src/core/multi3/bootstrap';
import { Multi3Api } from '../src/core/multi3/api';

test('delivery acceptance is blocked when a completed task has no evidence', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'm3-evidence-gate-'));
  const ctx = createMulti3Context(path.join(dir, 'db.sqlite'));
  try {
    ctx.db.prepare('INSERT INTO projects VALUES (?,?,?,?)').run('p', 'P', dir, Date.now());
    ctx.db.prepare("INSERT INTO requirements VALUES ('r','p','goal',?)").run(Date.now());
    ctx.db.prepare("INSERT INTO requirement_versions VALUES ('rv','r',1,'h','{}','FROZEN',?)").run(Date.now());
    ctx.db.prepare('INSERT INTO plans VALUES (?,?,?,?)').run('plan', 'p', 'rv', Date.now());
    ctx.db.prepare("INSERT INTO plan_versions VALUES ('pv','plan',1,'h','{}','PROPOSED',?)").run(Date.now());
    ctx.db.prepare("INSERT INTO agents VALUES ('dev','Dev','developer','PASSED','[]')").run();
    ctx.db.prepare("INSERT INTO plan_tasks (id,plan_version_id,task_key,title,owner_agent_id,acceptance_json,output_artifacts_json,status) VALUES ('task','pv','T','T','dev','[]','[]','COMPLETED')").run();
    ctx.db.prepare("INSERT INTO deliveries (id,project_id,plan_version_id,status,evidence_json) VALUES ('d','p','pv','PASSED','{}')").run();
    const response = new Multi3Api(ctx).handle({
      method: 'POST', pathname: '/api/v3/deliveries/d/accept', body: { approvalId: 'any' },
      actor: { type: 'BOSS', id: 'boss', role: 'BOSS' },
    });
    assert.equal(response.status, 409);
    assert.match((response.body as any).error, /DELIVERY_EVIDENCE_REQUIRED/);
  } finally {
    ctx.db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
