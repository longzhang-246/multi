import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { AuditLog } from '../../src/core/multi3/audit';
import { DeterministicPlanPlanner } from '../../src/core/multi3/brain-planner';
import { openMulti3Db } from '../../src/core/multi3/db';
import { PlanService } from '../../src/core/multi3/plans';

async function main() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'm3-brain-'));
  const db = openMulti3Db(path.join(root, 'db.sqlite'));
  const audit = new AuditLog(db, path.join(root, 'anchor.json'));
  db.prepare('INSERT INTO projects VALUES (?,?,?,?)').run('p', 'P', root, Date.now());
  db.prepare('INSERT INTO requirements VALUES (?,?,?,?)').run('r', 'p', '原始需求', Date.now());
  db.prepare("INSERT INTO requirement_versions VALUES ('rv','r',1,'h',?,'FROZEN',?)").run(JSON.stringify({ goal: '做一个可运行的小工具' }), Date.now());
  db.prepare('INSERT INTO plans VALUES (?,?,?,?)').run('plan', 'p', 'rv', Date.now());
  for (const [id, role] of [['dev', 'developer'], ['qa', 'tester'], ['rev', 'reviewer']]) {
    db.prepare("INSERT INTO agents VALUES (?,?,?,'PASSED','[]')").run(id, id, role);
    db.prepare('INSERT INTO project_agents VALUES (?,?)').run('p', id);
  }
  const plans = new PlanService(db, audit);
  const proposed = new DeterministicPlanPlanner(db, plans).plan('plan', 'rv', [
    { agentId: 'dev', role: 'developer' }, { agentId: 'qa', role: 'tester' }, { agentId: 'rev', role: 'reviewer' },
  ]);
  assert.equal(proposed.version, 1);
  assert.equal(proposed.snapshot.tasks.length, 3);
  assert.equal((db.prepare('SELECT COUNT(*) AS n FROM plan_tasks').get() as any).n, 3);
  assert.equal((db.prepare('SELECT COUNT(*) AS n FROM task_dependencies').get() as any).n, 2);
  assert.equal((db.prepare("SELECT COUNT(*) AS n FROM brain_proposals WHERE engine='DETERMINISTIC_RULE_ENGINE'").get() as any).n, 1);
  assert.equal((db.prepare("SELECT COUNT(*) AS n FROM plan_approvals").get() as any).n, 0);
  assert.equal((db.prepare("SELECT status FROM plan_versions WHERE id=?").get(proposed.planVersionId) as any).status, 'PROPOSED');
  console.log(JSON.stringify({ ok: true, engine: 'DETERMINISTIC_RULE_ENGINE', tasks: 3, deps: 2, approvalRequired: true }, null, 2));
  db.close();
}
main().catch(error => { console.error(error); process.exit(1); });
