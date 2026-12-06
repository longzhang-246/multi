import { verifyRunnerEvidence } from './runner-delivery';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { AuditLog } from './audit';
import { Multi3Db, canonicalJson, now, sha256, transaction } from './db';
import { ApprovalCenter } from './approvals';
import { recordObjectState, transitionRow } from './state-machine';

export interface ScannedArtifact {
  path: string;
  size: number;
  sha256: string;
}

export class DeliveryService {
  constructor(private readonly db: Multi3Db, private readonly audit: AuditLog, private readonly approvals: ApprovalCenter) {}

  scan(root: string, expected: Array<{ path: string; required: number; min_size: number; sha256?: string | null }>): { files: ScannedArtifact[]; issues: string[] } {
    const rootResolved = fs.realpathSync(root);
    const files: ScannedArtifact[] = [];
    const issues: string[] = [];
    for (const item of expected) {
      if (path.isAbsolute(item.path) || item.path.includes('..')) {
        issues.push(`UNSAFE_PATH:${item.path}`);
        continue;
      }
      const full = path.resolve(rootResolved, item.path);
      if (!(full === rootResolved || full.startsWith(rootResolved + path.sep))) {
        issues.push(`PATH_ESCAPE:${item.path}`);
        continue;
      }
      let real: string;
      try { real = fs.realpathSync(full); } catch { issues.push(`MISSING:${item.path}`); continue; }
      if (!(real === rootResolved || real.startsWith(rootResolved + path.sep))) {
        issues.push(`REPARSE_ESCAPE:${item.path}`);
        continue;
      }
      const stat = fs.statSync(real);
      if (!stat.isFile()) { issues.push(`NOT_FILE:${item.path}`); continue; }
      if (stat.size < item.min_size) issues.push(`TOO_SMALL:${item.path}`);
      const digest = sha256(fs.readFileSync(real));
      if (item.sha256 && item.sha256 !== digest) issues.push(`HASH_MISMATCH:${item.path}`);
      files.push({ path: item.path, size: stat.size, sha256: digest });
    }
    return { files, issues };
  }

  verify(planVersionId: string, projectId: string, root: string): { deliveryId: string; status: 'PASSED' | 'BLOCKED'; issues: string[] } {
    const project = this.db.prepare(`SELECT p.id,p.root_path FROM plan_versions v JOIN plans a ON a.id=v.plan_id
      JOIN projects p ON p.id=a.project_id WHERE v.id=?`).get(planVersionId);
    if (!project || project.id !== projectId) throw new Error('DELIVERY_PROJECT_MISMATCH');
    if (path.relative(fs.realpathSync(project.root_path), fs.realpathSync(root)) !== '') throw new Error('DELIVERY_ROOT_MISMATCH');
    const expected = this.db.prepare('SELECT path,required,min_size,sha256 FROM expected_artifacts WHERE plan_version_id=? ORDER BY path').all(planVersionId) as any[];
    const deliveryId = crypto.randomUUID();
    if (expected.length === 0) {
      transaction(this.db, () => {
        this.db.prepare('INSERT INTO deliveries (id,project_id,plan_version_id,status,evidence_json) VALUES (?,?,?,?,?)').run(deliveryId, projectId, planVersionId, 'BLOCKED', '[]');
        recordObjectState(this.db, 'Delivery', deliveryId, 'BLOCKED');
        this.audit.append({ projectId, correlationId: crypto.randomUUID(), actorType: 'SYSTEM', action: 'DELIVERY_VERIFIED', targetType: 'DELIVERY', targetId: deliveryId, result: 'DENIED' });
      });
      return { deliveryId, status: 'BLOCKED', issues: ['EMPTY_EXPECTED_ARTIFACTS'] };
    }
    const missingRequired = expected.filter(e => e.required).length === 0;
    const scan = this.scan(project.root_path, expected);
    try { this.assertRunnerDelivery(planVersionId,scan.files); }
    catch(error) { scan.issues.push((error as Error).message); }
    if (missingRequired) scan.issues.push('NO_REQUIRED_EXPECTED_ARTIFACTS');
    const status = scan.issues.length ? 'BLOCKED' : 'PASSED';
    transaction(this.db, () => {
      this.db.prepare('INSERT INTO deliveries (id,project_id,plan_version_id,status,evidence_json) VALUES (?,?,?,?,?)')
        .run(deliveryId, projectId, planVersionId, status, JSON.stringify(scan));
      recordObjectState(this.db, 'Delivery', deliveryId, status);
      for (const file of scan.files) {
        this.db.prepare('INSERT INTO actual_artifacts (id,delivery_id,path,sha256,size,verified_at) VALUES (?,?,?,?,?,?)')
          .run(crypto.randomUUID(), deliveryId, file.path, file.sha256, file.size, now());
      }
      this.audit.append({ projectId, correlationId: crypto.randomUUID(), actorType: 'SYSTEM', action: 'DELIVERY_VERIFIED', targetType: 'DELIVERY', targetId: deliveryId, result: status === 'PASSED' ? 'OK' : 'DENIED' });
    });
    return { deliveryId, status, issues: scan.issues };
  }
  private assertRunnerDelivery(planVersionId:string,files:ScannedArtifact[]): void {
    const runs=this.db.prepare("SELECT r.id FROM task_runs r JOIN plan_tasks t ON t.id=r.task_id WHERE t.plan_version_id=? AND r.status='COMPLETED' AND r.idempotency_key LIKE 'auto:%'").all(planVersionId);
    if (!runs.length) return;
    const approved=new Map<string,string>();
    for (const run of runs) {
      const review=this.db.prepare('SELECT decision,independent FROM reviews WHERE task_run_id=? ORDER BY rowid DESC LIMIT 1').get(run.id);
      if (review?.decision!=='APPROVED'||review.independent!==1) throw new Error('RUNNER_REVIEW_REQUIRED');
      const changed=verifyRunnerEvidence(this.db,this.audit,run.id);
      for (const file of changed??[]) {
        const prior=approved.get(file.path);
        if (prior!==undefined && prior!==file.sha256) throw new Error('RUNNER_ARTIFACT_AMBIGUOUS');
        approved.set(file.path,file.sha256);
      }
    }
    for (const file of files) {
      if (approved.get(file.path)!==file.sha256) throw new Error('RUNNER_DELIVERY_FILE_UNBOUND:'+file.path);
    }
  }

  private reverify(projectId: string, delivery: any): any[] {
    const project = this.db.prepare('SELECT p.id,p.root_path FROM projects p JOIN plans pl ON pl.project_id=p.id JOIN plan_versions v ON v.plan_id=pl.id WHERE v.id=?').get(delivery.plan_version_id) as any;
    if (!project || project.id !== projectId || project.id !== delivery.project_id) throw new Error('DELIVERY_PROJECT_MISMATCH');
    const expected = this.db.prepare('SELECT path,required,min_size,sha256 FROM expected_artifacts WHERE plan_version_id=? ORDER BY path').all(delivery.plan_version_id) as any[];
    if (!expected.length) throw new Error('DELIVERY_NO_EXPECTED_ARTIFACTS');
    const scan = this.scan(project.root_path, expected);
    this.assertRunnerDelivery(delivery.plan_version_id,scan.files);
    if (scan.issues.length) throw new Error('DELIVERY_REVERIFY_FAILED:' + scan.issues.join(','));
    const stored = this.db.prepare('SELECT path,size,sha256 FROM actual_artifacts WHERE delivery_id=? ORDER BY path').all(delivery.id) as any[];
    if (!stored.length) throw new Error('DELIVERY_NO_ARTIFACTS');
    if (canonicalJson(scan.files) !== canonicalJson(stored)) throw new Error('DELIVERY_REVERIFY_MISMATCH');
    return stored;
  }

  accept(deliveryId: string, approvalId: string): void {
    transaction(this.db, () => {
      const delivery = this.db.prepare('SELECT * FROM deliveries WHERE id=?').get(deliveryId) as any;
      if (!delivery) throw new Error('DELIVERY_NOT_FOUND');
      if (delivery.status !== 'PASSED') throw new Error('DELIVERY_NOT_PASSED');
      const withoutEvidence = this.db.prepare(`SELECT t.id FROM plan_tasks t
        WHERE t.plan_version_id=(SELECT plan_version_id FROM deliveries WHERE id=?) AND t.status='COMPLETED'
          AND NOT EXISTS (SELECT 1 FROM task_evidence e JOIN task_runs r ON r.id=e.task_run_id WHERE r.task_id=t.id)`).all(deliveryId) as any[];
      if (withoutEvidence.length) throw new Error('DELIVERY_EVIDENCE_REQUIRED:' + withoutEvidence.map((row) => row.id).join(','));
      const artifacts = this.reverify(delivery.project_id, delivery);
      const manifestHash = sha256(canonicalJson(artifacts));
      this.approvals.consume(approvalId, { targetType: 'DELIVERY', targetId: deliveryId, targetHash: manifestHash, purpose: 'DELIVERY_ACCEPTANCE' }, (boss) => {
        transitionRow(this.db, 'Delivery', 'deliveries', deliveryId, 'PASSED', 'DELIVERED', 'accepted_by=?,accepted_at=?,accepted_approval_id=?', [boss.boss_id, now(), approvalId]);
        this.audit.append({ projectId: delivery.project_id, correlationId: crypto.randomUUID(), actorType: 'BOSS', actorId: boss.boss_id, action: 'DELIVERY_ACCEPTED', targetType: 'DELIVERY', targetId: deliveryId, afterHash: manifestHash, result: 'OK' });
      });
    });
  }
}
