import type { Multi3Context } from './bootstrap';
import { canonicalJson, sha256, transaction } from './db';

/** Exit telemetry only. Accepting it, including from a revoked node, grants no execution or project access. */
export class WorkerExitReceipts {
  constructor(private readonly context:Pick<Multi3Context,'db'|'audit'|'approvals'>) {
    context.db.exec(`CREATE TABLE IF NOT EXISTS worker_node_exit_receipts (
      receipt_id TEXT PRIMARY KEY,node_id TEXT NOT NULL REFERENCES execution_nodes(id),
      evidence_json TEXT NOT NULL,evidence_sha256 TEXT NOT NULL,received_at INTEGER NOT NULL
    )`);
    context.db.exec('CREATE INDEX IF NOT EXISTS worker_exit_receipts_node_time ON worker_node_exit_receipts(node_id,received_at)');
  }

  record(nodeId:string,evidence:any,fingerprint:string):{receiptSha256:string} {
    return transaction(this.context.db,()=>{
      const row=this.context.db.prepare('SELECT * FROM execution_nodes WHERE id=?').get(nodeId);
      if(!row || !row.approval_id || !['APPROVED','REVOKED'].includes(row.status) ||
         sha256(row.configuration_json)!==row.configuration_hash)throw new Error('WORKER_EXIT_IDENTITY_DENIED');
      const configuration=JSON.parse(row.configuration_json);
      if(configuration.certificateFingerprint!==fingerprint)throw new Error('WORKER_EXIT_IDENTITY_DENIED');
      this.context.approvals.verify(row.approval_id,{targetType:'EXECUTION_NODE',targetId:nodeId,
        targetHash:row.configuration_hash,purpose:'ENABLE_ISOLATED_EXECUTION'});
      const digest=/^[0-9a-f]{64}$/;
      if(!evidence || typeof evidence!=='object' || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(evidence.receiptId) ||
         ![evidence.observerPid,evidence.childPid,evidence.nodePid].every(pid=>Number.isSafeInteger(pid)&&pid>0) ||
         new Set([evidence.observerPid,evidence.childPid,evidence.nodePid]).size!==3 ||
         typeof evidence.childStartFileTime!=='string' || typeof evidence.nodeStartFileTime!=='string' ||
         !/^\d+$/.test(evidence.childStartFileTime) || !/^\d+$/.test(evidence.nodeStartFileTime) ||
         !/^Local\\Multi3Runner-[0-9a-f]{32}$/.test(evidence.jobObjectId) ||
         evidence.processCloseObserved!==true || evidence.jobClosedAndEmpty!==true || evidence.nodeExitVerified!==true ||
         typeof evidence.authorizationDenialObserved!=='boolean' ||
         !Number.isSafeInteger(evidence.exitCode) || evidence.signal!==null ||
         !digest.test(evidence.stdoutSha256) || !digest.test(evidence.stderrSha256) ||
         typeof configuration.workerPackageSha256!=='string' || !digest.test(evidence.packageManifestSha256) ||
         evidence.packageManifestSha256!==configuration.workerPackageSha256 || !/^[0-9a-f]{40}$/.test(evidence.sourceHead) ||
         typeof evidence.startedAt!=='string' || typeof evidence.endedAt!=='string' ||
         !Number.isFinite(Date.parse(evidence.startedAt)) || !Number.isFinite(Date.parse(evidence.endedAt)) ||
         Date.parse(evidence.endedAt)<Date.parse(evidence.startedAt))throw new Error('WORKER_EXIT_EVIDENCE_INVALID');
      // Whitelist fields; an arbitrary path or claimed PASS is never persisted or acted upon.
      const normalized={receiptId:evidence.receiptId,observerPid:evidence.observerPid,childPid:evidence.childPid,
        childStartFileTime:evidence.childStartFileTime,nodePid:evidence.nodePid,nodeStartFileTime:evidence.nodeStartFileTime,
        startedAt:evidence.startedAt,endedAt:evidence.endedAt,exitCode:evidence.exitCode,signal:evidence.signal,
        processCloseObserved:evidence.processCloseObserved,authorizationDenialObserved:evidence.authorizationDenialObserved,
        jobObjectId:evidence.jobObjectId,jobClosedAndEmpty:evidence.jobClosedAndEmpty,nodeExitVerified:evidence.nodeExitVerified,
        stdoutSha256:evidence.stdoutSha256,stderrSha256:evidence.stderrSha256,
        packageManifestSha256:evidence.packageManifestSha256,sourceHead:evidence.sourceHead};
      const serialized=canonicalJson(normalized),receiptSha256=sha256(serialized);
      if(this.context.db.prepare('SELECT 1 FROM worker_node_exit_receipts WHERE receipt_id=?').get(normalized.receiptId)) {
        throw new Error('WORKER_EXIT_RECEIPT_REPLAY');
      }
      if(this.context.db.prepare(`SELECT 1 FROM worker_node_exit_receipts WHERE node_id=?
        AND json_extract(evidence_json,'$.nodePid')=? AND json_extract(evidence_json,'$.nodeStartFileTime')=?`)
        .get(nodeId,normalized.nodePid,normalized.nodeStartFileTime))throw new Error('WORKER_EXIT_RECEIPT_REPLAY');
      const recent=this.context.db.prepare('SELECT COUNT(*) AS n FROM worker_node_exit_receipts WHERE node_id=? AND received_at>?')
        .get(nodeId,Date.now()-3600000).n;
      if(recent>=32)throw new Error('WORKER_EXIT_RECEIPT_RATE_LIMIT');
      this.context.db.prepare('INSERT INTO worker_node_exit_receipts VALUES (?,?,?,?,?)')
        .run(normalized.receiptId,nodeId,serialized,receiptSha256,Date.now());
      this.context.audit.append({correlationId:normalized.receiptId,actorType:'SYSTEM',actorId:nodeId,
        action:'WORKER_NODE_EXIT_REPORTED',targetType:'EXECUTION_NODE',targetId:nodeId,afterHash:receiptSha256,result:'OK'});
      return {receiptSha256};
    });
  }
}
