import crypto from 'node:crypto';
import { ApprovalCenter } from './approvals';
import { AuditLog } from './audit';
import { canonicalJson, Multi3Db, sha256, transaction } from './db';

export interface ExecutionNodeRegistration {
  id: string;
  endpoint: string;
  certificateFingerprint: string;
  isolationEvidenceSha256: string;
  capabilities: string[];
  projectId?: string;
  workerPackageSha256?: string;
  inspectionToolSha256?: string;
}

export class ExecutionNodeRegistry {
  constructor(
    private readonly db: Multi3Db,
    private readonly approvals: ApprovalCenter,
    private readonly audit: AuditLog,
  ) {
    db.exec(`CREATE TABLE IF NOT EXISTS execution_nodes (
      id TEXT PRIMARY KEY, configuration_json TEXT NOT NULL, configuration_hash TEXT NOT NULL,
      status TEXT NOT NULL CHECK(status IN ('PENDING','APPROVED','REVOKED')),
      last_seen_at INTEGER, created_at INTEGER NOT NULL
    )`);
    const columns = db.prepare('PRAGMA table_info(execution_nodes)').all() as Array<{ name: string }>;
    if (!columns.some(column => column.name === 'approval_id')) {
      db.exec('ALTER TABLE execution_nodes ADD COLUMN approval_id TEXT');
    }
    if (!columns.some(column => column.name === 'node_pid')) {
      db.exec('ALTER TABLE execution_nodes ADD COLUMN node_pid INTEGER');
      db.exec('ALTER TABLE execution_nodes ADD COLUMN process_start_file_time TEXT');
      db.exec('ALTER TABLE execution_nodes ADD COLUMN crash_count INTEGER NOT NULL DEFAULT 0');
    }
  }

  register(input: ExecutionNodeRegistration): string {
    const endpoint = new URL(input.endpoint);
    if (!input.id || endpoint.protocol !== 'https:' || endpoint.username || endpoint.password ||
        !/^([A-F0-9]{2}:){31}[A-F0-9]{2}$/.test(input.certificateFingerprint) ||
        !/^[0-9a-f]{64}$/.test(input.isolationEvidenceSha256) ||
        !Array.isArray(input.capabilities) || !input.capabilities.length ||
        (input.workerPackageSha256 !== undefined && !/^[0-9a-f]{64}$/.test(input.workerPackageSha256)) ||
        (input.inspectionToolSha256 !== undefined && !/^[0-9a-f]{64}$/.test(input.inspectionToolSha256)) ||
        !input.capabilities.every(value => typeof value === 'string' && value.length > 0)) {
      throw new Error('EXECUTION_NODE_CONFIGURATION_INVALID');
    }
    if (input.capabilities.some(capability=>['execution.windows-vm','snapshot.receive'].includes(capability)) &&
        (typeof input.projectId !== 'string' || !input.projectId)) {
      throw new Error('EXECUTION_NODE_PROJECT_REQUIRED');
    }
    const configuration = canonicalJson(input);
    const hash = sha256(configuration);
    transaction(this.db, () => {
      this.db.prepare('INSERT INTO execution_nodes (id,configuration_json,configuration_hash,status,last_seen_at,created_at) VALUES (?,?,?, ?,NULL,?)')
        .run(input.id, configuration, hash, 'PENDING', Date.now());
      this.record(input.id, 'EXECUTION_NODE_REGISTERED', hash);
    });
    return hash;
  }

  approve(id: string, approvalId: string): void {
    transaction(this.db, () => {
      const row = this.db.prepare('SELECT * FROM execution_nodes WHERE id=?').get(id);
      if (!row || row.status !== 'PENDING') throw new Error('EXECUTION_NODE_NOT_PENDING');
      if (sha256(row.configuration_json) !== row.configuration_hash) throw new Error('EXECUTION_NODE_CONFIGURATION_CHANGED');
      this.approvals.consume(approvalId, {
        targetType: 'EXECUTION_NODE', targetId: id,
        targetHash: row.configuration_hash, purpose: 'ENABLE_ISOLATED_EXECUTION',
      }, () => {
        this.db.prepare("UPDATE execution_nodes SET status='APPROVED',approval_id=? WHERE id=?").run(approvalId, id);
        this.record(id, 'EXECUTION_NODE_APPROVED', row.configuration_hash);
      });
    });
  }

  heartbeat(id: string, authenticatedFingerprint: string, nodePid?: number, processStartFileTime?: string): void {
    const row = this.db.prepare('SELECT * FROM execution_nodes WHERE id=?').get(id);
    if (!row || row.status !== 'APPROVED') throw new Error('EXECUTION_NODE_AUTHENTICATION_DENIED');
    if (Number(row.crash_count || 0) >= 5) throw new Error('EXECUTION_NODE_CRASH_LIMIT');
    const configuration = this.verifyApproved(row);
    if (configuration.certificateFingerprint !== authenticatedFingerprint) {
      throw new Error('EXECUTION_NODE_AUTHENTICATION_DENIED');
    }
    if (typeof nodePid === 'number' && processStartFileTime) {
      const previous = this.db.prepare('SELECT node_pid,process_start_file_time,last_seen_at FROM execution_nodes WHERE id=?').get(id) as any;
      if (previous.process_start_file_time && previous.process_start_file_time !== processStartFileTime) {
        const stale = Number(previous.last_seen_at || 0) < Date.now() - 300_000;
        let previousAlive = false;
        if (Number(previous.node_pid) > 0) { try { process.kill(Number(previous.node_pid), 0); previousAlive = true; } catch { previousAlive = false; } }
        if (!stale && previousAlive) throw new Error('EXECUTION_NODE_PROCESS_IDENTITY_CHANGED');
        if (!previousAlive) this.db.prepare('UPDATE execution_nodes SET crash_count=crash_count+1 WHERE id=?').run(id);
      }
      this.db.prepare('UPDATE execution_nodes SET node_pid=?,process_start_file_time=? WHERE id=?').run(nodePid, processStartFileTime, id);
    }
    this.db.prepare("UPDATE execution_nodes SET last_seen_at=? WHERE id=? AND status='APPROVED'")
      .run(Date.now(), id);
  }

  requireOnline(id: string): ExecutionNodeRegistration {
    const row = this.db.prepare('SELECT * FROM execution_nodes WHERE id=?').get(id);
    const configuration = this.verifyApproved(row);
    if (!row || row.status !== 'APPROVED' || Number(row.crash_count || 0) >= 5 || !row.last_seen_at ||
        row.last_seen_at > Date.now() || Date.now() - row.last_seen_at > 30000) {
      throw new Error('EXECUTION_NODE_UNAVAILABLE');
    }
    return configuration;
  }

  resetCrashes(id: string): void {
    const result = this.db.prepare('UPDATE execution_nodes SET crash_count=0 WHERE id=?').run(id);
    if (!result.changes) throw new Error('EXECUTION_NODE_NOT_FOUND');
  }

  revoke(id: string): void {
    transaction(this.db, () => {
      const result = this.db.prepare("UPDATE execution_nodes SET status='REVOKED',last_seen_at=NULL WHERE id=?").run(id);
      if (!result.changes) throw new Error('EXECUTION_NODE_NOT_FOUND');
      this.record(id, 'EXECUTION_NODE_REVOKED');
    });
  }

  private record(id: string, action: string, afterHash?: string): void {
    this.audit.append({
      correlationId: crypto.randomUUID(), actorType: 'SYSTEM', action,
      targetType: 'EXECUTION_NODE', targetId: id, afterHash, result: 'OK',
    });
  }

  private verifyApproved(row: any): ExecutionNodeRegistration {
    if (!row || row.status !== 'APPROVED' || !row.approval_id) throw new Error('EXECUTION_NODE_UNAVAILABLE');
    if (sha256(row.configuration_json) !== row.configuration_hash) throw new Error('EXECUTION_NODE_CONFIGURATION_CHANGED');
    this.approvals.verify(row.approval_id, {
      targetType: 'EXECUTION_NODE', targetId: row.id,
      targetHash: row.configuration_hash, purpose: 'ENABLE_ISOLATED_EXECUTION',
    });
    return JSON.parse(row.configuration_json);
  }
}
