import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fixture } from './plugin-fixture';

async function main() {
  const f = fixture('existing-gate', ['file-tool']);
  const existingRoot = path.join(f.base, 'existing-project');
  fs.mkdirSync(existingRoot);
  fs.writeFileSync(path.join(existingRoot, 'a.txt'), 'existing content');
  f.db.prepare('INSERT INTO projects VALUES (?,?,?,?)').run('existing', 'Existing', existingRoot, Date.now());
  f.db.prepare("INSERT INTO project_meta (project_id,description,status,updated_at) VALUES ('existing','','ACTIVE',?)").run(Date.now());
  f.db.prepare("INSERT INTO project_agents VALUES ('existing','dev')").run();
  const token = f.gate.issueSession('existing', 'dev');
  const read = await f.gate.execute(token, 'existing', 'file-tool', { op: 'read', path: 'a.txt' });
  assert.equal(read.output.content, 'existing content');
  await assert.rejects(
    () => f.gate.execute(token, 'existing', 'file-tool', { op: 'write', path: 'a.txt', expectedSha256: null, content: 'mutated' }),
    /PROJECT_READ_ONLY/
  );
  assert.equal(fs.readFileSync(path.join(existingRoot, 'a.txt'), 'utf8'), 'existing content');

  const created = await f.run('file-tool', { op: 'create', path: 'new.txt', content: 'new project write' });
  assert.ok(created.after);
  console.log(JSON.stringify({ ok: true, existingRead: true, existingWriteRejected: true, newProjectWrite: true }, null, 2));
  f.db.close();
}
main().catch(error => { console.error(error); process.exit(1); });
