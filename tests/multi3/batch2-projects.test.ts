import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createMulti3Context } from '../../src/core/multi3/bootstrap';
import { Multi3Api } from '../../src/core/multi3/api';
import { openMulti3Db } from '../../src/core/multi3/db';
import { ProgressService } from '../../src/core/multi3/governance';
import { DeliveryService } from '../../src/core/multi3/delivery';
import { ApprovalCenter } from '../../src/core/multi3/approvals';
import { AuditLog } from '../../src/core/multi3/audit';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'm3-batch2-'));
const ctx = createMulti3Context(path.join(root, 'db.sqlite'));
const api = new Multi3Api(ctx);
const projectRoot = path.join(root, 'project'); fs.mkdirSync(projectRoot);
const created = api.handle({ method: 'POST', pathname: '/api/v3/projects', body: { name: 'Demo', rootPath: projectRoot, description: 'd' }, actor: { type: 'BOSS', id: 'boss', role: 'BOSS' } });
assert.equal(created.status, 201); const projectId = created.body.projectId;
assert.equal(api.handle({ method: 'GET', pathname: '/api/v3/projects' }).body.projects.length, 1);
const wb = api.handle({ method: 'GET', pathname: `/api/v3/projects/${projectId}/workbench` });
assert.equal(wb.status, 200); assert.equal(wb.body.project.name, 'Demo'); assert.equal(wb.body.progress, null);
const team = api.handle({ method: 'GET', pathname: `/api/v3/projects/${projectId}/team` });
assert.equal(team.status, 200); assert.deepEqual(team.body.agents, []);
const results = api.handle({ method: 'GET', pathname: `/api/v3/projects/${projectId}/results` });
assert.equal(results.status, 200); assert.deepEqual(results.body.results, []);
assert.equal(api.handle({ method: 'POST', pathname: `/api/v3/projects/${projectId}/actions/pause`, actor: { type: 'BOSS', id: 'boss', role: 'BOSS' } }).body.status, 'PAUSED');
assert.equal(api.handle({ method: 'POST', pathname: `/api/v3/projects/${projectId}/actions/resume`, actor: { type: 'BOSS', id: 'boss', role: 'BOSS' } }).body.status, 'ACTIVE');
assert.equal(api.handle({ method: 'PATCH', pathname: `/api/v3/projects/${projectId}`, body: { name: 'Renamed' }, actor: { type: 'BOSS', id: 'boss', role: 'BOSS' } }).status, 200);
assert.equal(api.handle({ method: 'PATCH', pathname: `/api/v3/projects/${projectId}`, body: { name: 'X' }, actor: { type: 'AI', id: 'x', role: 'AGENT' } }).status, 403);
const saved = api.handle({ method: 'PATCH', pathname: '/api/v3/settings', body: { timeoutMs: 5000, maxConcurrency: 3, globalBudgetUsd: 100 }, actor: { type: 'BOSS', id: 'boss', role: 'BOSS' } });
assert.equal(saved.status, 200);
assert.equal(saved.body.settings.timeoutMs, 5000);
assert.equal(api.handle({ method: 'GET', pathname: '/api/v3/settings' }).body.maxConcurrency, 3);
const budget = api.handle({ method: 'GET', pathname: `/api/v3/projects/${projectId}/budget` });
assert.equal(budget.status, 200); assert.equal(budget.body.usage.reservedUsd, 0); assert.equal(budget.body.remainingUsd, 100);

// CORE-05: critical blocked must set atRisk and hold progress at 0.
dbPrepare(ctx, projectId);
console.log(JSON.stringify({ ok: true, projectId, workbench: wb.status, audit: ctx.audit.verify().ok }, null, 2));

function dbPrepare(c: any, pid: string) {
  const db = c.db;
  db.prepare('INSERT INTO requirements VALUES (?,?,?,?)').run('r', pid, 'goal', Date.now());
  db.prepare("INSERT INTO requirement_versions VALUES ('rv','r',1,'h','{}','FROZEN',?)").run(Date.now());
  db.prepare('INSERT INTO plans VALUES (?,?,?,?)').run('plan', pid, 'rv', Date.now());
  db.prepare("INSERT INTO plan_versions VALUES ('pv','plan',1,'h','{}','PROPOSED',?)").run(Date.now());
  db.prepare("INSERT INTO agents VALUES ('dev','Dev','developer','PASSED','[]')").run();
  db.prepare("INSERT INTO project_agents VALUES (?,?)").run(pid, 'dev');
  for (const id of ['t1', 't2', 't3']) db.prepare("INSERT INTO plan_tasks (id,plan_version_id,task_key,title,owner_agent_id,acceptance_json,output_artifacts_json,status) VALUES (?,?,?,?,?,?,?,?)").run(id, 'pv', id, id, 'dev', '[]', '[]', id === 't2' ? 'BLOCKED' : 'PENDING');
  db.prepare("INSERT INTO task_dependencies VALUES ('t2','t1')").run();
  db.prepare("INSERT INTO task_dependencies VALUES ('t3','t2')").run();
  const progress = new ProgressService(db).compute('pv');
  assert.equal(progress.atRisk, true);
  assert.equal(progress.deliveryReady, false);
  assert.equal(progress.percent, 0);
}
