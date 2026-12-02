import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { AuditLog } from './audit';
import { Multi3Db, now, sha256, transaction } from './db';

export interface ScannedArtifact {
  path: string;
  size: number;
  sha256: string;
}

export class DeliveryService {
  constructor(private readonly db: Multi3Db, private readonly audit: AuditLog) {}

  scan(root: string, expected: Array<{ path: string; required: number; min_size: number }>): { files: ScannedArtifact[]; issues: string[] } {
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
      files.push({ path: item.path, size: stat.size, sha256: sha256(fs.readFileSync(real)) });
    }
    return { files, issues };
  }

  verify(planVersionId: string, projectId: string, root: string): { deliveryId: string; status: 'PASSED' | 'BLOCKED'; issues: string[] } {
    const expected = this.db.prepare('SELECT path,required,min_size FROM expected_artifacts WHERE plan_version_id=? ORDER BY path').all(planVersionId) as any[];
    const deliveryId = crypto.randomUUID();
    if (expected.length === 0) {
      transaction(this.db, () => {
        this.db.prepare('INSERT INTO deliveries (id,project_id,plan_version_id,status,evidence_json) VALUES (?,?,?,?,?)').run(deliveryId, projectId, planVersionId, 'BLOCKED', '[]');
        this.audit.append({ projectId, correlationId: crypto.randomUUID(), actorType: 'SYSTEM', action: 'DELIVERY_VERIFIED', targetType: 'DELIVERY', targetId: deliveryId, result: 'DENIED' });
      });
      return { deliveryId, status: 'BLOCKED', issues: ['EMPTY_EXPECTED_ARTIFACTS'] };
    }
    const missingRequired = expected.filter(e => e.required).length === 0;
    const scan = this.scan(root, expected);
    if (missingRequired) scan.issues.push('NO_REQUIRED_EXPECTED_ARTIFACTS');
    const status = scan.issues.length ? 'BLOCKED' : 'PASSED';
    transaction(this.db, () => {
      this.db.prepare('INSERT INTO deliveries (id,project_id,plan_version_id,status,evidence_json) VALUES (?,?,?,?,?)')
        .run(deliveryId, projectId, planVersionId, status, JSON.stringify(scan));
      for (const file of scan.files) {
        this.db.prepare('INSERT INTO actual_artifacts (id,delivery_id,path,sha256,size,verified_at) VALUES (?,?,?,?,?,?)')
          .run(crypto.randomUUID(), deliveryId, file.path, file.sha256, file.size, now());
      }
      this.audit.append({ projectId, correlationId: crypto.randomUUID(), actorType: 'SYSTEM', action: 'DELIVERY_VERIFIED', targetType: 'DELIVERY', targetId: deliveryId, result: status === 'PASSED' ? 'OK' : 'DENIED' });
    });
    return { deliveryId, status, issues: scan.issues };
  }
}
