import {changes,snapshot} from '../../src/core/multi3/runner-delivery';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ApprovalCenter } from '../../src/core/multi3/approvals';
import { AuditLog } from '../../src/core/multi3/audit';
import { canonicalJson, openMulti3Db } from '../../src/core/multi3/db';
import { projectModificationHash, ProjectModeService } from '../../src/core/multi3/project-modes';

async function main() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'm3-mode-'));
  const projectRoot = path.join(root, 'project'); fs.mkdirSync(projectRoot);
  fs.mkdirSync(path.join(projectRoot, 'src')); fs.writeFileSync(path.join(projectRoot, 'src', 'a.ts'), 'original');
  fs.writeFileSync(path.join(projectRoot, 'keep.txt'), 'outside');
  execFileSync('git', ['init'], { cwd: projectRoot, stdio: 'ignore' });
  execFileSync('git', ['add', '-A'], { cwd: projectRoot, stdio: 'ignore' });
  execFileSync('git', ['-c', 'user.name=test', '-c', 'user.email=test@local', 'commit', '-m', 'baseline'], { cwd: projectRoot, stdio: 'ignore' });
  const db = openMulti3Db(path.join(root, 'db.sqlite'));
  const audit = new AuditLog(db, path.join(root, 'audit.anchor.jsonl'));
  const approvals = new ApprovalCenter(db, audit);
  db.prepare('INSERT INTO projects VALUES (?,?,?,?)').run('p', 'P', projectRoot, Date.now());
  db.prepare("INSERT INTO project_meta (project_id,description,status,updated_at) VALUES ('p','', 'ACTIVE', ?)").run(Date.now());
  const keys = crypto.generateKeyPairSync('ed25519');
  db.prepare("INSERT INTO boss_identities VALUES ('boss',?,'ACTIVE',?)").run(keys.publicKey.export({ type: 'spki', format: 'pem' }).toString(), Date.now());
  db.prepare("INSERT INTO boss_sessions VALUES ('session','boss',?,NULL)").run(Date.now() + 600000);
  const modes = new ProjectModeService(db, approvals);

  assert.equal(modes.get('p').mode, 'analyze');
  assert.throws(() => modes.assertWritable('p'), /PROJECT_READ_ONLY/);
  const analyzed = modes.set('p', 'analyze');
  assert.equal(modes.executionRoot('p'), projectRoot);
  assert.equal(analyzed.baseline.fileCount, 2);
  assert.throws(() => modes.set('p', 'modify'), /PROJECT_MODIFY_APPROVAL_REQUIRED/);
  assert.throws(() => modes.set('p', 'new'), /PROJECT_NEW_MODE_FORBIDDEN/);
  assert.throws(() => modes.set('p', 'bad' as any), /PROJECT_MODE_INVALID/);

  const approve = (allowedPaths: string[], options: { approvalId?: string; expiresAt?: number; targetHash?: string } = {}) => {
    const approvalId = options.approvalId || crypto.randomUUID();
    const targetHash = options.targetHash || projectModificationHash('p', fs.realpathSync(projectRoot), analyzed.baseline.hash, allowedPaths);
    const payload = {
      approvalId, bossId: 'boss', sessionId: 'session', targetType: 'PROJECT_MODIFY', targetId: 'p',
      targetHash, purpose: 'PROJECT_MODIFICATION', decision: 'APPROVED' as const, nonce: crypto.randomUUID(),
      issuedAt: Date.now(), expiresAt: options.expiresAt ?? Date.now() + 60000
    };
    approvals.create({ ...payload, signature: crypto.sign(null, Buffer.from(canonicalJson(payload)), keys.privateKey).toString('base64') });
    return { approvalId, targetHash };
  };

  const forged = approve(['src']);
  db.prepare('UPDATE boss_approvals SET signature=? WHERE approval_id=?').run('00'.repeat(64), forged.approvalId);
  assert.throws(() => modes.set('p', 'modify', { approvalId: forged.approvalId, allowedPaths: ['src'] }), /SIGNATURE_INVALID/);

  const expired = approve(['src'], { expiresAt: Date.now() - 1 });
  assert.throws(() => modes.set('p', 'modify', { approvalId: expired.approvalId, allowedPaths: ['src'] }), /APPROVAL_EXPIRED/);

  const wrongTarget = approve(['src'], { targetHash: '00'.repeat(32) });
  assert.throws(() => modes.set('p', 'modify', { approvalId: wrongTarget.approvalId, allowedPaths: ['src'] }), /APPROVAL_BINDING_MISMATCH/);

  const approved = approve(['src']);
  const modified = modes.set('p', 'modify', { approvalId: approved.approvalId, allowedPaths: ['src'] });
  assert.equal(modified.approvalId, approved.approvalId);
  assert.throws(()=>modes.assertExternalCommandAllowed('p'),/REQUIRES_ISOLATED_WRITER/);
  const worktree = modes.executionRoot('p');
  assert.notEqual(worktree, projectRoot);
  assert.equal(fs.readFileSync(path.join(worktree, 'src', 'a.ts'), 'utf8'), 'original');
  modes.assertWritable('p', 'src/a.ts', worktree);
  assert.throws(()=>modes.assertWritable('p'),/PROJECT_PATH_REQUIRED/);
  for (const outside of ['README.md','package.json','../secret.txt']) {
    assert.throws(()=>modes.assertWritable('p',outside,worktree),/PROJECT_PATH_INVALID|PROJECT_PATH_OUT_OF_SCOPE/);
  }

  const before=snapshot(worktree);
  fs.writeFileSync(path.join(worktree,'src','a.ts'),'approved edit');
  for (const item of changes(before,snapshot(worktree))) modes.assertWritable('p',item.path,worktree);
  for(let i=0;i<8;i++) fs.writeFileSync(path.join(worktree,'src','batch-'+i+'.ts'),'ok');
  fs.renameSync(path.join(worktree,'src','a.ts'),path.join(worktree,'README.md'));
  const batch=changes(before,snapshot(worktree));
  assert.equal(batch.length,10);
  assert.throws(()=>batch.forEach(item=>modes.assertWritable('p',item.path,worktree)),/PROJECT_PATH_OUT_OF_SCOPE/);
  assert.equal(fs.readFileSync(path.join(projectRoot,'src','a.ts'),'utf8'),'original');
  console.log(JSON.stringify({mixedBatch:batch.map(item=>item.path),denied:true}));
  if(process.platform==='win32') {
    fs.symlinkSync(projectRoot,path.join(worktree,'src','external'),'junction');
    assert.throws(()=>modes.assertWritable('p','src/external/new.ts',worktree),/PROJECT_REALPATH_ESCAPE/);
    assert.throws(()=>snapshot(worktree),/PROJECT_REALPATH_ESCAPE/);
  }
  assert.throws(() => modes.assertWritable('p', 'docs/a.md'), /PROJECT_PATH_OUT_OF_SCOPE/);
  assert.throws(() => modes.assertWritable('p', '../outside'), /PROJECT_PATH_INVALID|PROJECT_PATH_OUT_OF_SCOPE/);
  assert.throws(() => modes.set('p', 'modify', { approvalId: approved.approvalId, allowedPaths: ['src'] }), /APPROVAL_CONSUMED/);

  for (let index = 0; index < 10; index += 1) {
    const relative = 'src/generated-' + index + '.ts';
    modes.assertWritable('p', relative);
    fs.writeFileSync(path.join(projectRoot, relative), 'generated ' + index);
    modes.markWritten('p');
  }
  for (let index = 0; index < 10; index += 1) assert.equal(fs.readFileSync(path.join(projectRoot, 'src/generated-' + index + '.ts'), 'utf8'), 'generated ' + index);
  fs.writeFileSync(path.join(projectRoot, 'src', 'a.ts'), 'changed by agent');
  fs.writeFileSync(path.join(projectRoot, 'keep.txt'), 'outside changed');
  assert.throws(() => modes.assertWritable('p', 'src/a.ts'), /PROJECT_BASELINE_DRIFT/);
  const rollback = modes.rollback('p');
  assert.deepEqual(rollback.restored, ['src']);
  assert.equal(fs.readFileSync(path.join(projectRoot, 'src', 'a.ts'), 'utf8'), 'original');
  assert.equal(fs.readFileSync(path.join(projectRoot, 'keep.txt'), 'utf8'), 'outside changed');

  console.log(JSON.stringify({ ok: true, defaultMode: 'analyze', forgedRejected: true, expiredRejected: true, replayRejected: true, scopeRejected: true, driftRejected: true, rollbackScoped: true }, null, 2));
}
main().catch(error => { console.error(error); process.exit(1); });
