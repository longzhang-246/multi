import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openMulti3Db } from '../../src/core/multi3/db';
import { ProjectModeService } from '../../src/core/multi3/project-modes';

async function main() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'm3-mode-'));
  const projectRoot = path.join(root, 'project'); fs.mkdirSync(projectRoot);
  fs.writeFileSync(path.join(projectRoot, 'a.txt'), 'existing');
  const db = openMulti3Db(path.join(root, 'db.sqlite'));
  db.prepare('INSERT INTO projects VALUES (?,?,?,?)').run('p', 'P', projectRoot, Date.now());
  const modes = new ProjectModeService(db);
  assert.equal(modes.get('p').mode, 'new');
  const analyzed = modes.set('p', 'analyze');
  assert.equal(analyzed.baseline.fileCount, 1); assert.equal(analyzed.baseline.hash.length, 64);
  assert.throws(() => modes.assertWritable('p'), /PROJECT_READ_ONLY/);
  assert.throws(() => modes.set('p', 'modify'), /PROJECT_MODIFY_APPROVAL_REQUIRED/);
  assert.equal(modes.verifyBaseline('p').ok, true);
  fs.writeFileSync(path.join(projectRoot, 'a.txt'), 'drifted');
  assert.throws(() => modes.verifyBaseline('p'), /PROJECT_BASELINE_DRIFT/);
  fs.writeFileSync(path.join(projectRoot, 'a.txt'), 'existing');
  const modified = modes.set('p', 'modify', { approvalId: 'ap-1', allowedPaths: ['src'] });
  assert.equal(modified.approvalId, 'ap-1');
  modes.assertWritable('p');
  modes.assertWritable('p', 'src/a.ts');
  assert.throws(() => modes.assertWritable('p', 'docs/a.md'), /PROJECT_PATH_OUT_OF_SCOPE/);
  assert.throws(() => modes.set('p', 'bad' as any), /PROJECT_MODE_INVALID/);
  console.log(JSON.stringify({ ok: true, defaultMode: 'new', analyzedFiles: analyzed.baseline.fileCount, modifyRequiresApproval: true }, null, 2));
  db.close();
}
main().catch(error => { console.error(error); process.exit(1); });
