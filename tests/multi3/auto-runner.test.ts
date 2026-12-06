import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { AutoRunner } from '../../src/core/multi3/auto-runner';
import { createMulti3Context } from '../../src/core/multi3/bootstrap';

async function main() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'm3-auto-runner-safe-'));
  const projectRoot = path.join(root, 'project');
  fs.mkdirSync(projectRoot);
  fs.writeFileSync(path.join(projectRoot, 'user-wip.txt'), 'uncommitted user work');
  const ctx = createMulti3Context(path.join(root, 'db.sqlite'), path.join(root, 'anchor.json'));
  ctx.db.prepare('INSERT INTO projects VALUES (?,?,?,?)').run('p', 'P', projectRoot, Date.now());
  ctx.db.prepare("INSERT INTO project_meta (project_id,description,status,updated_at) VALUES ('p','','ACTIVE',?)").run(Date.now());
  ctx.db.prepare('INSERT INTO requirements VALUES (?,?,?,?)').run('r', 'p', 'goal', Date.now());
  ctx.db.prepare("INSERT INTO requirement_versions VALUES ('rv','r',1,'h','{}','FROZEN',?)").run(Date.now());
  ctx.db.prepare('INSERT INTO plans VALUES (?,?,?,?)').run('plan', 'p', 'rv', Date.now());
  ctx.db.prepare("INSERT INTO plan_versions VALUES ('pv','plan',1,'h','{}','PROPOSED',?)").run(Date.now());
  ctx.db.prepare("INSERT INTO agents VALUES ('dev','Dev','developer','PENDING','[]')").run();
  ctx.db.prepare("INSERT INTO plan_tasks (id,plan_version_id,task_key,title,owner_agent_id,acceptance_json,output_artifacts_json,status) VALUES ('task','pv','T','T','dev','[]','[]','READY')").run();
  const runner = new AutoRunner(ctx.db, ctx.scheduler, ctx.audit, {
    command: [process.execPath, '-e', 'process.exit(0)'], cwd: projectRoot, maxTasks: 1,
  });
  await assert.rejects(() => runner.runOnce(), /EXTERNAL_EXECUTION_REQUIRES_OS_ISOLATION/);
  assert.equal((ctx.db.prepare("SELECT status FROM plan_tasks WHERE id='task'").get() as any).status, 'READY');
  assert.equal(fs.readFileSync(path.join(projectRoot, 'user-wip.txt'), 'utf8'), 'uncommitted user work');
  console.log(JSON.stringify({ ok: true, failClosed: true, task: 'READY', projectUnchanged: true }, null, 2));
  ctx.db.close();
}
main().catch(error => { console.error(error); process.exit(1); });
