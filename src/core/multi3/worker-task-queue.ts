import type { Multi3Context } from './bootstrap';
import type { AuthorizedExecution } from '../isolated-executor';
import { type WorkerSnapshotFile, validateWorkerSnapshotPaths } from '../../worker/snapshot-transfer';
import { canonicalJson, sha256, transaction } from './db';
import { BudgetService } from './budget';
import { WorkerDispatchAuthorization } from './worker-dispatch-authorization';

export const WORKER_TRANSFER_CHUNK_BYTES = 8192;
export interface WorkerTaskOffer {
  grant: AuthorizedExecution;
  grantHash: string;
  transferSha256: string;
  totalBytes: number;
  totalChunks: number;
}
export interface WorkerTransferChunk {
  runId: string;
  index: number;
  totalChunks: number;
  transferSha256: string;
  sha256: string;
  base64: string;
}

export interface WorkerExecutionResult {
  nodeId: string;
  runId: string;
  attemptId: string;
  grantHash: string;
  exitCode: number;
  artifactSha256: string | null;
}

/** Durable, project-bound outbound copies. This service never writes a user's project files. */
export class WorkerTaskQueue {
  private readonly authorization: WorkerDispatchAuthorization;
  constructor(private readonly context: Pick<Multi3Context,'db'|'audit'|'approvals'|'executionNodes'>) {
    this.authorization = new WorkerDispatchAuthorization(context);
    context.db.exec(`CREATE TABLE IF NOT EXISTS worker_task_queue (
      run_id TEXT PRIMARY KEY REFERENCES task_runs(id), node_id TEXT NOT NULL REFERENCES execution_nodes(id),
      grant_json TEXT NOT NULL, grant_hash TEXT NOT NULL, transfer_sha256 TEXT NOT NULL,
      payload BLOB NOT NULL, total_bytes INTEGER NOT NULL, total_chunks INTEGER NOT NULL,
      status TEXT NOT NULL CHECK(status IN ('QUEUED','DISPATCHED','CANCELLED')),
      created_at INTEGER NOT NULL, dispatched_at INTEGER
    )`);
    context.db.exec(`CREATE TABLE IF NOT EXISTS worker_execution_starts (
      run_id TEXT PRIMARY KEY REFERENCES worker_task_queue(run_id),
      attempt_id TEXT NOT NULL UNIQUE, node_id TEXT NOT NULL, grant_hash TEXT NOT NULL,
      started_at INTEGER NOT NULL
    )`);
    context.db.exec(`CREATE TABLE IF NOT EXISTS worker_artifact_chunks (
      run_id TEXT NOT NULL, chunk_index INTEGER NOT NULL, total_chunks INTEGER NOT NULL,
      sha256 TEXT NOT NULL, bytes BLOB NOT NULL, created_at INTEGER NOT NULL, PRIMARY KEY(run_id,chunk_index)
    )`);
    context.db.exec(`CREATE TABLE IF NOT EXISTS worker_recovery_reviews (
      run_id TEXT PRIMARY KEY REFERENCES worker_task_queue(run_id),
      node_id TEXT NOT NULL, reason TEXT NOT NULL, created_at INTEGER NOT NULL, resolved_at INTEGER, resolved_by TEXT, note TEXT
    )`);
    context.db.exec(`CREATE TABLE IF NOT EXISTS worker_job_progress (
      run_id TEXT PRIMARY KEY REFERENCES worker_task_queue(run_id),
      node_id TEXT NOT NULL, stage TEXT NOT NULL, detail_json TEXT, updated_at INTEGER NOT NULL
    )`);
    context.db.exec(`CREATE TABLE IF NOT EXISTS worker_execution_results (
      run_id TEXT PRIMARY KEY REFERENCES worker_execution_starts(run_id),
      receipt_json TEXT NOT NULL, receipt_sha256 TEXT NOT NULL, received_at INTEGER NOT NULL
    )`);
    context.db.exec(`CREATE TABLE IF NOT EXISTS worker_execution_artifacts (
      run_id TEXT PRIMARY KEY REFERENCES worker_execution_results(run_id),
      bytes BLOB NOT NULL, sha256 TEXT NOT NULL, received_at INTEGER NOT NULL
    )`);
    context.db.exec(`CREATE TABLE IF NOT EXISTS worker_snapshot_receipts (
      run_id TEXT PRIMARY KEY REFERENCES worker_task_queue(run_id),node_id TEXT NOT NULL,
      receipt_json TEXT NOT NULL,receipt_sha256 TEXT NOT NULL,received_at INTEGER NOT NULL
    )`);
  }

  /** Trusted controller-only entry. There is deliberately no worker HTTP endpoint for enqueue. */
  enqueue(grant: AuthorizedExecution, files: WorkerSnapshotFile[]): void {
    transaction(this.context.db, () => {
      const node = this.context.executionNodes.requireOnline(grant.nodeId);
      this.authorization.verifyPending(grant, node.certificateFingerprint);
      if (!Array.isArray(files) || files.length > 10000) throw new Error('WORKER_SNAPSHOT_INVALID');
      validateWorkerSnapshotPaths(files);
      let total = 0;
      for (const file of files) {
        if (!Number.isSafeInteger(file.size) || file.size < 0 || typeof file.base64 !== 'string' ||
            !/^[0-9a-f]{64}$/.test(file.sha256)) {
          throw new Error('WORKER_SNAPSHOT_INVALID');
        }
        total += file.size;
        if (total > 64 * 1024 * 1024 || file.base64.length > 90 * 1024 * 1024) throw new Error('WORKER_SNAPSHOT_SIZE_LIMIT');
        const bytes = Buffer.from(file.base64, 'base64');
        if (bytes.length !== file.size || bytes.toString('base64') !== file.base64 || sha256(bytes) !== file.sha256) {
          throw new Error('WORKER_SNAPSHOT_FILE_HASH_MISMATCH');
        }
      }
      const manifest = files.map(({path,size,sha256}) => ({path,size,sha256}))
        .sort((a,b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
      if (sha256(canonicalJson(manifest)) !== grant.snapshotSha256) throw new Error('WORKER_SNAPSHOT_MANIFEST_MISMATCH');
      const payload = Buffer.from(canonicalJson(files));
      if (payload.length > 96 * 1024 * 1024) throw new Error('WORKER_SNAPSHOT_SIZE_LIMIT');
      const serializedGrant = canonicalJson(grant);
      if (Buffer.byteLength(serializedGrant) > 8 * 1024) throw new Error('WORKER_GRANT_TOO_LARGE');
      this.context.db.prepare('INSERT INTO worker_task_queue VALUES (?,?,?,?,?,?,?,?,?,?,NULL)')
        .run(grant.runId,grant.nodeId,serializedGrant,sha256(serializedGrant),sha256(payload),payload,
          payload.length,Math.ceil(payload.length/WORKER_TRANSFER_CHUNK_BYTES),'QUEUED',Date.now());
      this.context.audit.append({projectId:grant.projectId,correlationId:grant.runId,actorType:'SYSTEM',
        action:'WORKER_TASK_QUEUED',targetType:'TASK_RUN',targetId:grant.runId,afterHash:sha256(serializedGrant),result:'OK'});
    });
  }

  claim(nodeId: string, fingerprint: string): WorkerTaskOffer | null {
    return transaction(this.context.db, () => {
      this.requireNode(nodeId, fingerprint);
      const row = this.context.db.prepare(`SELECT run_id,grant_json,grant_hash,transfer_sha256,total_bytes,total_chunks,status
        FROM worker_task_queue WHERE node_id=? AND status IN ('QUEUED','DISPATCHED')
        AND NOT EXISTS (
          SELECT 1 FROM worker_snapshot_receipts receipt
          WHERE receipt.run_id=worker_task_queue.run_id AND json_extract(worker_task_queue.grant_json,'$.operation')='receive-only'
        )
        AND NOT EXISTS (
          SELECT 1 FROM worker_execution_results result WHERE result.run_id=worker_task_queue.run_id
          AND (json_type(result.receipt_json,'$.artifactSha256')='null' OR EXISTS (
            SELECT 1 FROM worker_execution_artifacts artifact
            WHERE artifact.run_id=result.run_id AND artifact.sha256=json_extract(result.receipt_json,'$.artifactSha256')
          ))
        )
        ORDER BY CASE status WHEN 'DISPATCHED' THEN 0 ELSE 1 END,created_at,run_id LIMIT 1`).get(nodeId);
      if (!row) return null;
      const grant = JSON.parse(row.grant_json) as AuthorizedExecution;
      if (row.grant_hash !== sha256(canonicalJson(grant))) throw new Error('WORKER_QUEUED_GRANT_CHANGED');
      if (row.status === 'QUEUED') {
        this.authorization.authorize(grant, fingerprint);
        this.context.db.prepare("UPDATE worker_task_queue SET status='DISPATCHED',dispatched_at=? WHERE run_id=? AND status='QUEUED'")
          .run(Date.now(),row.run_id);
      } else this.authorization.verifyAuthorized(grant, fingerprint);
      return {grant,grantHash:row.grant_hash,transferSha256:row.transfer_sha256,
        totalBytes:row.total_bytes,totalChunks:row.total_chunks};
    });
  }

  chunk(nodeId: string, runId: string, index: number, fingerprint: string): WorkerTransferChunk {
    return transaction(this.context.db, () => {
      this.requireNode(nodeId, fingerprint);
      const row = this.context.db.prepare(`SELECT grant_json,grant_hash,transfer_sha256,total_chunks,status
        FROM worker_task_queue WHERE run_id=? AND node_id=?`).get(runId,nodeId);
      if (!row || row.status !== 'DISPATCHED') throw new Error('WORKER_TRANSFER_NOT_AUTHORIZED');
      const grant = JSON.parse(row.grant_json) as AuthorizedExecution;
      if (row.grant_hash !== sha256(canonicalJson(grant))) throw new Error('WORKER_QUEUED_GRANT_CHANGED');
      this.authorization.verifyAuthorized(grant,fingerprint);
      if (!Number.isSafeInteger(index) || index < 0 || index >= row.total_chunks) throw new Error('WORKER_CHUNK_INDEX_INVALID');
      const bytes = this.context.db.prepare('SELECT substr(payload,?,?) AS bytes FROM worker_task_queue WHERE run_id=?')
        .get(index*WORKER_TRANSFER_CHUNK_BYTES+1,WORKER_TRANSFER_CHUNK_BYTES,runId).bytes as Buffer;
      return {runId,index,totalChunks:row.total_chunks,transferSha256:row.transfer_sha256,
        sha256:sha256(bytes),base64:bytes.toString('base64')};
    });
  }

  status(runId: string): {
    runId: string;
    dispatchStatus: 'QUEUED' | 'DISPATCHED' | 'CANCELLED';
    snapshotReceived: boolean;
    startIssued: boolean;
    progress?: {stage:string;updatedAt:number;detail:unknown};
    result?: {exitCode:number; artifactSha256:string|null; receiptSha256:string};
  } {
    const row=this.context.db.prepare(`SELECT q.status,
      EXISTS(SELECT 1 FROM worker_snapshot_receipts r WHERE r.run_id=q.run_id) AS snapshot_received,
      EXISTS(SELECT 1 FROM worker_execution_starts s WHERE s.run_id=q.run_id) AS start_issued,
      progress.stage AS progress_stage,progress.detail_json AS progress_detail,progress.updated_at AS progress_updated_at,
      result.receipt_json,result.receipt_sha256
      FROM worker_task_queue q LEFT JOIN worker_execution_results result ON result.run_id=q.run_id
      LEFT JOIN worker_job_progress progress ON progress.run_id=q.run_id
      WHERE q.run_id=?`).get(runId);
    if (!row) throw new Error('WORKER_QUEUED_TASK_NOT_FOUND');
    const base:any={runId,dispatchStatus:row.status,snapshotReceived:row.snapshot_received===1,startIssued:row.start_issued===1};
    if(row.progress_stage){let detail:unknown={};try{detail=JSON.parse(row.progress_detail||'{}');}catch{}base.progress={stage:row.progress_stage,updatedAt:row.progress_updated_at,detail};}
    if (!row.receipt_json) return base;
    if (sha256(row.receipt_json)!==row.receipt_sha256) throw new Error('WORKER_RESULT_RECEIPT_INVALID');
    const {exitCode,artifactSha256}=JSON.parse(row.receipt_json) as WorkerExecutionResult;
    return {...base,result:{exitCode,artifactSha256,receiptSha256:row.receipt_sha256}};
  }

  reportRecovery(runId: string, nodeId: string, reason: string, fingerprint: string): void {
    this.requireNode(nodeId, fingerprint);
    const row = this.context.db.prepare('SELECT node_id FROM worker_task_queue WHERE run_id=?').get(runId) as any;
    if (!row || row.node_id !== nodeId) throw new Error('WORKER_RECOVERY_RUN_NOT_FOUND');
    this.context.db.prepare(`INSERT INTO worker_recovery_reviews (run_id,node_id,reason,created_at,resolved_at,resolved_by,note)
      VALUES (?,?,?,?,NULL,NULL,NULL) ON CONFLICT(run_id) DO UPDATE SET reason=excluded.reason`)
      .run(runId, nodeId, String(reason || '').slice(0, 2000), Date.now());
  }

  recoveryReviews(): any[] {
    return this.context.db.prepare(`SELECT run_id AS runId,node_id AS nodeId,reason,created_at AS createdAt,resolved_at AS resolvedAt,resolved_by AS resolvedBy,note
      FROM worker_recovery_reviews ORDER BY created_at DESC LIMIT 200`).all();
  }

  resolveRecovery(runId: string, bossId: string, note: string): void {
    const result = this.context.db.prepare('UPDATE worker_recovery_reviews SET resolved_at=?,resolved_by=?,note=? WHERE run_id=? AND resolved_at IS NULL')
      .run(Date.now(), bossId, String(note || '').slice(0, 1000), runId);
    if (result.changes !== 1) throw new Error('WORKER_RECOVERY_NOT_OPEN');
  }

  storeArtifactChunk(input: {nodeId:string;runId:string;index:number;total:number;sha256:string;base64:string;artifactSha256:string}, fingerprint: string): {complete:boolean;received:number;total:number} {
    const {db}=this.context;
    this.requireNode(input.nodeId,fingerprint);
    if(!Number.isInteger(input.index)||!Number.isInteger(input.total)||input.total<1||input.total>4096||input.index<0||input.index>=input.total) throw new Error('WORKER_ARTIFACT_CHUNK_RANGE');
    if(!/^[0-9a-f]{64}$/.test(input.sha256)||!/^[0-9a-f]{64}$/.test(input.artifactSha256)) throw new Error('WORKER_ARTIFACT_HASH_INVALID');
    const bytes=Buffer.from(input.base64,'base64');
    if(!bytes.length||bytes.length>64*1024||sha256(bytes)!==input.sha256) throw new Error('WORKER_ARTIFACT_CHUNK_INVALID');
    const row=db.prepare('SELECT node_id FROM worker_task_queue WHERE run_id=?').get(input.runId) as any;
    if(!row||row.node_id!==input.nodeId) throw new Error('WORKER_ARTIFACT_RUN_NOT_FOUND');
    const existingArtifact=db.prepare('SELECT sha256 FROM worker_execution_artifacts WHERE run_id=?').get(input.runId) as any;
    if(existingArtifact) {
      if(existingArtifact.sha256!==input.artifactSha256) throw new Error('WORKER_ARTIFACT_ALREADY_DIFFERENT');
      return {complete:true,received:input.total,total:input.total};
    }
    const existingChunk=db.prepare('SELECT sha256,total_chunks FROM worker_artifact_chunks WHERE run_id=? AND chunk_index=?').get(input.runId,input.index) as any;
    if(existingChunk) {
      if(existingChunk.sha256!==input.sha256||existingChunk.total_chunks!==input.total) throw new Error('WORKER_ARTIFACT_CHUNK_CONFLICT');
      const count=Number((db.prepare('SELECT COUNT(*) AS n FROM worker_artifact_chunks WHERE run_id=?').get(input.runId) as any).n);
      return {complete:false,received:count,total:input.total};
    }
    db.prepare('INSERT OR REPLACE INTO worker_artifact_chunks (run_id,chunk_index,total_chunks,sha256,bytes,created_at) VALUES (?,?,?,?,?,?)').run(input.runId,input.index,input.total,input.sha256,bytes,Date.now());
    const count=Number((db.prepare('SELECT COUNT(*) AS n FROM worker_artifact_chunks WHERE run_id=?').get(input.runId) as any).n);
    if(count!==input.total) return {complete:false,received:count,total:input.total};
    const chunks=db.prepare('SELECT bytes FROM worker_artifact_chunks WHERE run_id=? ORDER BY chunk_index').all(input.runId) as any[];
    const artifact=Buffer.concat(chunks.map((chunk)=>chunk.bytes));
    if(artifact.length>64*1024*1024||sha256(artifact)!==input.artifactSha256) throw new Error('WORKER_ARTIFACT_ASSEMBLY_INVALID');
    const result=db.prepare('SELECT receipt_json,receipt_sha256 FROM worker_execution_results WHERE run_id=?').get(input.runId) as any;
    if(!result||sha256(result.receipt_json)!==result.receipt_sha256||JSON.parse(result.receipt_json).artifactSha256!==input.artifactSha256) throw new Error('WORKER_ARTIFACT_RESULT_MISMATCH');
    db.prepare('INSERT OR REPLACE INTO worker_execution_artifacts (run_id,bytes,sha256,received_at) VALUES (?,?,?,?)').run(input.runId,artifact,input.artifactSha256,Date.now());
    db.prepare('DELETE FROM worker_artifact_chunks WHERE run_id=?').run(input.runId);
    return {complete:true,received:input.total,total:input.total};
  }

  recordProgress(runId: string, nodeId: string, stage: string, detail: unknown, fingerprint: string): void {
    this.requireNode(nodeId, fingerprint);
    if (!['STARTING', 'RUNNING', 'FINISHED', 'CANCEL_REQUESTED'].includes(stage)) throw new Error('WORKER_PROGRESS_STAGE_INVALID');
    const row = this.context.db.prepare('SELECT node_id FROM worker_task_queue WHERE run_id=?').get(runId) as any;
    if (!row || row.node_id !== nodeId) throw new Error('WORKER_PROGRESS_RUN_NOT_FOUND');
    const detailJson = JSON.stringify(detail ?? {});
    if (detailJson.length > 8192) throw new Error('WORKER_PROGRESS_TOO_LARGE');
    this.context.db.prepare(`INSERT INTO worker_job_progress (run_id,node_id,stage,detail_json,updated_at) VALUES (?,?,?,?,?)
      ON CONFLICT(run_id) DO UPDATE SET node_id=excluded.node_id,stage=excluded.stage,detail_json=excluded.detail_json,updated_at=excluded.updated_at`)
      .run(runId, nodeId, stage, detailJson, Date.now());
  }

  progress(runId: string): { stage: string; updatedAt: number; detail: unknown } | null {
    const row = this.context.db.prepare('SELECT stage,detail_json,updated_at FROM worker_job_progress WHERE run_id=?').get(runId) as any;
    if (!row) return null;
    let detail: unknown = {};
    try { detail = JSON.parse(row.detail_json); } catch { detail = {}; }
    return { stage: row.stage, updatedAt: row.updated_at, detail };
  }

  /** Requeue only dispatches that never got a START; started ones require review. */
  private recovering = false;
  recoverStale(ttlMs = 120_000): {requeued:number;reviews:number} {
    if (this.recovering) return {requeued:0,reviews:0};
    this.recovering = true;
    try { return this.recoverStaleUnlocked(ttlMs); }
    finally { this.recovering = false; }
  }

  private recoverStaleUnlocked(ttlMs: number): {requeued:number;reviews:number} {
    const cutoff = Date.now() - Math.max(10_000, ttlMs);
    const rows = this.context.db.prepare(`SELECT q.run_id AS runId,q.node_id AS nodeId,s.run_id AS started
      FROM worker_task_queue q LEFT JOIN worker_execution_starts s ON s.run_id=q.run_id
      WHERE q.status='DISPATCHED' AND q.created_at<=?`).all(cutoff) as any[];
    let requeued=0,reviews=0;
    for(const row of rows){
      if(!row.started){
        this.context.db.prepare("UPDATE worker_task_queue SET status='QUEUED',dispatched_at=NULL WHERE run_id=? AND status='DISPATCHED'").run(row.runId);
        requeued++;
      } else {
        const exists=this.context.db.prepare('SELECT 1 FROM worker_recovery_reviews WHERE run_id=?').get(row.runId);
        if(!exists){
          this.context.db.prepare('INSERT INTO worker_recovery_reviews (run_id,node_id,reason,created_at,resolved_at,resolved_by,note) VALUES (?,?,?,?,NULL,NULL,NULL)').run(row.runId,row.nodeId,'STALE_STARTED_DISPATCH_REQUIRES_REVIEW',Date.now());
          reviews++;
        }
      }
    }
    return {requeued,reviews};
  }

  cancelRequested(runId: string, nodeId: string, fingerprint: string): boolean {
    this.requireNode(nodeId, fingerprint);
    const row = this.context.db.prepare('SELECT status FROM worker_task_queue WHERE run_id=? AND node_id=?').get(runId, nodeId) as any;
    return row?.status === 'CANCELLED';
  }

  cancel(runId: string, bossId?: string): void {
    transaction(this.context.db, () => {
      const {db} = this.context;
      const row = db.prepare(`SELECT q.grant_json,q.status,r.id AS reservation_id,r.status AS reservation_status,
        s.attempt_id FROM worker_task_queue q
        LEFT JOIN worker_dispatch_authorizations a ON a.run_id=q.run_id
        LEFT JOIN budget_reservations r ON r.id=a.reservation_id
        LEFT JOIN worker_execution_starts s ON s.run_id=q.run_id
        WHERE q.run_id=?`).get(runId);
      if (!row) throw new Error('WORKER_QUEUED_TASK_NOT_FOUND');
      if (row.status !== 'QUEUED' && !row.attempt_id && row.reservation_status === 'RESERVED') {
        new BudgetService(db).release(row.reservation_id);
      }
      if (row.status === 'CANCELLED') return;
      const grant = JSON.parse(row.grant_json) as AuthorizedExecution;
      db.prepare("UPDATE worker_task_queue SET status='CANCELLED' WHERE run_id=?").run(runId);
      this.context.audit.append({projectId:grant.projectId,correlationId:runId,actorType:bossId===undefined?'SYSTEM':'BOSS',
        actorId:bossId,action:'WORKER_DISPATCH_CANCELLED',targetType:'TASK_RUN',targetId:runId,result:'OK'});
    });
  }

  acknowledge(nodeId:string,runId:string,grantHash:string,snapshotSha256:string,fingerprint:string):{receiptSha256:string} {
    return transaction(this.context.db,()=>{
      this.requireNode(nodeId,fingerprint);
      const row=this.context.db.prepare('SELECT grant_json,grant_hash,status FROM worker_task_queue WHERE run_id=? AND node_id=?')
        .get(runId,nodeId);
      if(!row||row.status!=='DISPATCHED')throw new Error('WORKER_TRANSFER_NOT_AUTHORIZED');
      const grant=JSON.parse(row.grant_json) as AuthorizedExecution;
      if(row.grant_hash!==sha256(canonicalJson(grant))||grantHash!==row.grant_hash||snapshotSha256!==grant.snapshotSha256) {
        throw new Error('WORKER_SNAPSHOT_RECEIPT_MISMATCH');
      }
      this.authorization.verifyAuthorized(grant,fingerprint);
      const receipt=this.snapshotReceipt(grant,grantHash);
      const receiptSha256=sha256(receipt);
      const existing=this.context.db.prepare('SELECT receipt_sha256 FROM worker_snapshot_receipts WHERE run_id=?').get(runId);
      if(existing) {
        if(existing.receipt_sha256!==receiptSha256)throw new Error('WORKER_SNAPSHOT_RECEIPT_MISMATCH');
        return {receiptSha256};
      }
      this.context.db.prepare('INSERT INTO worker_snapshot_receipts VALUES (?,?,?,?,?)')
        .run(runId,nodeId,receipt,receiptSha256,Date.now());
      this.context.audit.append({projectId:grant.projectId,correlationId:runId,actorType:'SYSTEM',actorId:nodeId,
        action:'WORKER_PROJECT_COPY_RECEIVED',targetType:'TASK_RUN',targetId:runId,afterHash:snapshotSha256,result:'OK'});
      return {receiptSha256};
    });
  }

  /** A lost reply is uncertain execution; a second start is denied rather than replayed. */
  start(nodeId: string, runId: string, attemptId: string, fingerprint: string): {grantHash:string;attemptId:string} {
    return transaction(this.context.db, () => {
      this.requireNode(nodeId,fingerprint);
      if (typeof attemptId !== 'string' || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(attemptId)) {
        throw new Error('WORKER_EXECUTION_ATTEMPT_INVALID');
      }
      const row = this.context.db.prepare('SELECT grant_json,grant_hash,status FROM worker_task_queue WHERE run_id=? AND node_id=?')
        .get(runId,nodeId);
      if (!row || row.status !== 'DISPATCHED') throw new Error('WORKER_EXECUTION_NOT_DISPATCHED');
      const grant = JSON.parse(row.grant_json) as AuthorizedExecution;
      if (grant.operation==='receive-only') throw new Error('WORKER_COPY_ONLY_EXECUTION_DENIED');
      if (row.grant_hash !== sha256(canonicalJson(grant))) throw new Error('WORKER_QUEUED_GRANT_CHANGED');
      this.authorization.verifyAuthorized(grant,fingerprint,grant.timeoutMs);
      if (this.context.db.prepare('SELECT 1 FROM worker_execution_starts WHERE run_id=?').get(runId)) {
        throw new Error('WORKER_EXECUTION_ALREADY_STARTED');
      }
      const receipt=this.context.db.prepare('SELECT receipt_json,receipt_sha256 FROM worker_snapshot_receipts WHERE run_id=? AND node_id=?')
        .get(runId,nodeId);
      const expectedReceipt=this.snapshotReceipt(grant,row.grant_hash);
      if (!receipt) throw new Error('WORKER_SNAPSHOT_RECEIPT_REQUIRED');
      if (receipt.receipt_json!==expectedReceipt || receipt.receipt_sha256!==sha256(expectedReceipt)) {
        throw new Error('WORKER_SNAPSHOT_RECEIPT_MISMATCH');
      }
      this.context.db.prepare('INSERT INTO worker_execution_starts VALUES (?,?,?,?,?)')
        .run(runId,attemptId,nodeId,row.grant_hash,Date.now());
      this.context.audit.append({projectId:grant.projectId,correlationId:runId,actorType:'SYSTEM',actorId:nodeId,
        action:'WORKER_EXECUTION_START_ISSUED',targetType:'TASK_RUN',targetId:runId,afterHash:row.grant_hash,result:'OK'});
      return {grantHash:row.grant_hash,attemptId};
    });
  }

  /** Store result metadata only. A receipt does not complete a task or apply artifacts. */
  recordResult(input: WorkerExecutionResult, fingerprint: string): { receiptSha256: string } {
    const {nodeId,runId,attemptId,grantHash,exitCode,artifactSha256}=input;
    if ([nodeId,runId,attemptId,grantHash].some(value=>typeof value!=='string') ||
        !Number.isInteger(exitCode) || exitCode < -2147483648 || exitCode > 4294967295 ||
        (artifactSha256!==null && (typeof artifactSha256!=='string' || !/^[0-9a-f]{64}$/.test(artifactSha256)))) {
      throw new Error('WORKER_RESULT_INVALID');
    }
    return transaction(this.context.db,()=>{
      this.requireNode(nodeId,fingerprint);
      const {db}=this.context;
      const start=db.prepare('SELECT node_id,attempt_id,grant_hash FROM worker_execution_starts WHERE run_id=?').get(runId);
      if (!start || start.node_id!==nodeId || start.attempt_id!==attemptId || start.grant_hash!==grantHash) {
        throw new Error('WORKER_RESULT_START_MISMATCH');
      }
      const receipt=canonicalJson({nodeId,runId,attemptId,grantHash,exitCode,artifactSha256});
      const receiptSha256=sha256(receipt);
      const existing=db.prepare('SELECT receipt_json,receipt_sha256 FROM worker_execution_results WHERE run_id=?').get(runId);
      if (existing) {
        if (existing.receipt_json!==receipt || existing.receipt_sha256!==receiptSha256) throw new Error('WORKER_RESULT_CONFLICT');
        return {receiptSha256};
      }
      db.prepare('INSERT INTO worker_execution_results VALUES (?,?,?,?)').run(runId,receipt,receiptSha256,Date.now());
      this.context.audit.append({correlationId:runId,actorType:'SYSTEM',actorId:nodeId,
        action:'WORKER_EXECUTION_RESULT_RECEIVED',targetType:'TASK_RUN',targetId:runId,afterHash:receiptSha256,result:'OK'});
      return {receiptSha256};
    });
  }

  /** Receive one small artifact as opaque bytes, bound to the recorded result. */
  storeArtifact(input: {nodeId:string;runId:string;attemptId:string;base64:string}, fingerprint: string): {sha256:string;size:number} {
    const {nodeId,runId,attemptId,base64}=input;
    if ([nodeId,runId,attemptId,base64].some(value=>typeof value!=='string') || base64.length > 90 * 1024 * 1024) {
      throw new Error('WORKER_ARTIFACT_INVALID');
    }
    const bytes=Buffer.from(base64,'base64');
    if (!bytes.length || bytes.length > 64 * 1024 * 1024 || bytes.toString('base64')!==base64) throw new Error('WORKER_ARTIFACT_INVALID');
    return transaction(this.context.db,()=>{
      this.requireNode(nodeId,fingerprint);
      const {db}=this.context;
      const row=db.prepare(`SELECT r.receipt_json,r.receipt_sha256,s.node_id,s.attempt_id
        FROM worker_execution_results r JOIN worker_execution_starts s ON s.run_id=r.run_id
        WHERE r.run_id=?`).get(runId);
      if (!row || row.node_id!==nodeId || row.attempt_id!==attemptId) throw new Error('WORKER_ARTIFACT_RESULT_MISMATCH');
      if (sha256(row.receipt_json)!==row.receipt_sha256) throw new Error('WORKER_RESULT_RECEIPT_INVALID');
      const digest=sha256(bytes);
      if (JSON.parse(row.receipt_json).artifactSha256!==digest) throw new Error('WORKER_ARTIFACT_HASH_MISMATCH');
      const existing=db.prepare('SELECT bytes,sha256 FROM worker_execution_artifacts WHERE run_id=?').get(runId);
      if (existing) {
        if (existing.sha256!==digest || !bytes.equals(existing.bytes)) throw new Error('WORKER_ARTIFACT_CONFLICT');
      } else {
        db.prepare('INSERT INTO worker_execution_artifacts VALUES (?,?,?,?)').run(runId,bytes,digest,Date.now());
        this.context.audit.append({correlationId:runId,actorType:'SYSTEM',actorId:nodeId,
          action:'WORKER_EXECUTION_ARTIFACT_RECEIVED',targetType:'TASK_RUN',targetId:runId,afterHash:digest,result:'OK'});
      }
      return {sha256:digest,size:bytes.length};
    });
  }

  readArtifact(runId: string): {sha256:string;size:number;base64:string} {
    const row=this.context.db.prepare(`SELECT a.bytes,a.sha256,r.receipt_json,r.receipt_sha256
      FROM worker_execution_artifacts a JOIN worker_execution_results r ON r.run_id=a.run_id
      WHERE a.run_id=?`).get(runId);
    if (!row) throw new Error('WORKER_ARTIFACT_NOT_FOUND');
    const bytes=row.bytes as Buffer;
    if (sha256(row.receipt_json)!==row.receipt_sha256) throw new Error('WORKER_RESULT_RECEIPT_INVALID');
    if (sha256(bytes)!==row.sha256 || JSON.parse(row.receipt_json).artifactSha256!==row.sha256) {
      throw new Error('WORKER_ARTIFACT_HASH_MISMATCH');
    }
    return {sha256:row.sha256,size:bytes.length,base64:bytes.toString('base64')};
  }

  private snapshotReceipt(grant: AuthorizedExecution, grantHash: string): string {
    const {projectId,taskId,runId,nodeId,snapshotSha256}=grant;
    return canonicalJson({projectId,taskId,runId,nodeId,grantHash,snapshotSha256});
  }

  private requireNode(nodeId: string, fingerprint: string): void {
    const node = this.context.executionNodes.requireOnline(nodeId);
    if (node.certificateFingerprint !== fingerprint) throw new Error('WORKER_NODE_IDENTITY_MISMATCH');
    if (!node.capabilities.some(capability=>['execution.windows-vm','snapshot.receive'].includes(capability)) || !node.projectId) {
      throw new Error('WORKER_EXECUTION_CAPABILITY_REQUIRED');
    }
  }
}
