import https from 'node:https';
import { checkServerIdentity } from 'node:tls';
import type { AuthorizedExecution } from '../core/isolated-executor';
import { canonicalJson, sha256 } from '../core/multi3/json-hash';
import type { WorkerExecutionResult, WorkerTaskOffer, WorkerTransferChunk } from '../core/multi3/worker-task-queue';
import type { WorkerSnapshotFile } from './snapshot-transfer';
import type { ObservedNodeExit } from './observed-agent';
import { nodeExitEvidence } from './exit-evidence';
import { nodeProcessStart } from './process-lock';
import { normalizedEnvironmentReport } from './environment-evidence';

export class WorkerControlError extends Error {
  constructor(message: string, readonly status?: number) { super(message); }
}

export interface WorkerControlConnection {
  endpoint: string;
  certificateFingerprint: string;
  cert: string;
  key: string;
  ca: string;
}

export class WorkerControlClient {
  private readonly endpoint: URL;
  constructor(private readonly connection: WorkerControlConnection) {
    this.endpoint = new URL(connection.endpoint);
    if (this.endpoint.protocol !== 'https:' || this.endpoint.username || this.endpoint.password ||
        this.endpoint.search || this.endpoint.hash ||
        !/^([A-F0-9]{2}:){31}[A-F0-9]{2}$/.test(connection.certificateFingerprint) ||
        !connection.cert || !connection.key || !connection.ca) {
      throw new Error('WORKER_CONTROL_CONFIGURATION_INVALID');
    }
  }

  async heartbeat(nodeId: string, signal?: AbortSignal): Promise<void> {
    const reply = await this.send('/heartbeat', { nodeId, pid: process.pid, processStartFileTime: nodeProcessStart(process.pid) }, signal);
    if (reply?.ok !== true) throw new WorkerControlError('WORKER_HEARTBEAT_RECEIPT_INVALID');
  }

  async reportExit(nodeId:string,receipt:ObservedNodeExit,signal?:AbortSignal):Promise<void> {
    const evidence=nodeExitEvidence(receipt);
    const reply=await this.send('/node-exit',{nodeId,evidence},signal);
    if(reply?.receiptSha256!==sha256(canonicalJson(evidence)))throw new WorkerControlError('WORKER_EXIT_RECEIPT_HASH_MISMATCH');
  }

  async reportEnvironment(nodeId:string,report:unknown,signal?:AbortSignal):Promise<string> {
    const reply=await this.send('/node-environment',{nodeId,report},signal);
    if(reply?.reportSha256!==sha256(canonicalJson(normalizedEnvironmentReport(report)))) {
      throw new WorkerControlError('WORKER_ENVIRONMENT_RECEIPT_INVALID');
    }
    return reply.reportSha256;
  }

  async authorize(grant: AuthorizedExecution, signal?: AbortSignal): Promise<string> {
    const reply = await this.send('/authorize', { grant }, signal);
    if (typeof reply?.grantHash !== 'string' || !/^[0-9a-f]{64}$/.test(reply.grantHash)) {
      throw new WorkerControlError('WORKER_AUTHORIZATION_RECEIPT_INVALID');
    }
    if (reply.grantHash !== sha256(canonicalJson(grant))) throw new WorkerControlError('WORKER_GRANT_HASH_MISMATCH');
    return reply.grantHash;
  }

  async verifyAuthorization(grant: AuthorizedExecution, signal?: AbortSignal): Promise<void> {
    const reply=await this.send('/check',{grant},signal);
    if (reply?.grantHash !== sha256(canonicalJson(grant))) throw new WorkerControlError('WORKER_GRANT_HASH_MISMATCH');
  }

  async start(offer: WorkerTaskOffer, attemptId: string, signal?: AbortSignal): Promise<void> {
    this.validateOffer(offer,offer?.grant?.nodeId);
    const reply=await this.send('/start',{nodeId:offer.grant.nodeId,runId:offer.grant.runId,attemptId},signal);
    if (reply?.grantHash !== offer.grantHash || reply?.attemptId !== attemptId) {
      throw new WorkerControlError('WORKER_EXECUTION_START_RECEIPT_INVALID');
    }
  }

  async reportRecoveryRequired(nodeId:string,runId:string,reason:string,signal?:AbortSignal):Promise<void> {
    await this.send('/recovery-required',{nodeId,runId,reason},signal);
  }

  async reportJobProgress(nodeId:string,runId:string,stage:string,detail:unknown,signal?:AbortSignal):Promise<void> {
    await this.send('/job-progress',{nodeId,runId,stage,detail},signal);
  }

  async cancelRequested(nodeId: string, runId: string, signal?: AbortSignal): Promise<boolean> {
    const reply = await this.send('/cancel-check', { nodeId, runId }, signal);
    return reply.cancelled === true;
  }

  async reportResult(result: WorkerExecutionResult, signal?: AbortSignal): Promise<string> {
    const reply=await this.send('/result',result,signal);
    if (reply?.receiptSha256!==sha256(canonicalJson(result))) throw new WorkerControlError('WORKER_RESULT_RECEIPT_INVALID');
    return reply.receiptSha256;
  }

  async uploadArtifact(result: WorkerExecutionResult, bytes: Buffer, signal?: AbortSignal): Promise<void> {
    const {nodeId,runId,attemptId,artifactSha256}=result;
    if (sha256(bytes)!==artifactSha256) throw new WorkerControlError('WORKER_ARTIFACT_HASH_MISMATCH');
    const reply=await this.send('/result-artifact',{nodeId,runId,attemptId,base64:bytes.toString('base64')},signal);
    if (reply?.sha256!==artifactSha256 || reply?.size!==bytes.length) {
      throw new WorkerControlError('WORKER_ARTIFACT_RECEIPT_INVALID');
    }
  }

  async claim(nodeId: string, signal?: AbortSignal): Promise<WorkerTaskOffer | null> {
    const reply = await this.send('/claim', {nodeId}, signal);
    if (reply?.offer === null) return null;
    const offer = reply?.offer as WorkerTaskOffer;
    this.validateOffer(offer, nodeId);
    return offer;
  }

  async acknowledgeSnapshot(offer:WorkerTaskOffer,signal?:AbortSignal):Promise<string> {
    this.validateOffer(offer,offer?.grant?.nodeId);
    const {projectId,taskId,runId,nodeId,snapshotSha256}=offer.grant;
    const receipt={projectId,taskId,runId,nodeId,grantHash:offer.grantHash,snapshotSha256};
    const reply=await this.send('/snapshot-received',receipt,signal);
    if(reply?.receiptSha256!==sha256(canonicalJson(receipt)))throw new WorkerControlError('WORKER_SNAPSHOT_RECEIPT_HASH_MISMATCH');
    return reply.receiptSha256;
  }

  private validateOffer(offer: WorkerTaskOffer, nodeId: string): void {
    if (!offer?.grant || offer.grant.nodeId !== nodeId || offer.grantHash !== sha256(canonicalJson(offer.grant)) ||
        !/^[0-9a-f]{64}$/.test(offer.transferSha256) || !Number.isSafeInteger(offer.totalBytes) ||
        offer.totalBytes <= 0 || offer.totalBytes > 96 * 1024 * 1024 ||
        offer.totalChunks !== Math.ceil(offer.totalBytes / 8192)) {
      throw new WorkerControlError('WORKER_OFFER_INVALID');
    }
  }

  /** Re-fetching an immutable block is safe; materialization happens once after complete validation. */
  async receiveSnapshot(offer: WorkerTaskOffer, signal?: AbortSignal): Promise<WorkerSnapshotFile[]> {
    this.validateOffer(offer, offer?.grant?.nodeId);
    const chunks: Buffer[] = [];
    let size = 0;
    for (let index = 0; index < offer.totalChunks; index++) {
      const chunk = await this.send('/snapshot-chunk', {
        nodeId:offer.grant.nodeId,runId:offer.grant.runId,index,
      }, signal) as WorkerTransferChunk;
      if (!chunk || chunk.index !== index || chunk.runId !== offer.grant.runId ||
          chunk.totalChunks !== offer.totalChunks || chunk.transferSha256 !== offer.transferSha256 ||
          typeof chunk.base64 !== 'string' || chunk.base64.length > 11000) {
        throw new WorkerControlError('WORKER_TRANSFER_CHUNK_INVALID');
      }
      const bytes = Buffer.from(chunk.base64,'base64');
      if (bytes.toString('base64') !== chunk.base64 || sha256(bytes) !== chunk.sha256 ||
          bytes.length !== Math.min(8192,offer.totalBytes - size)) {
        throw new WorkerControlError('WORKER_TRANSFER_CHUNK_HASH_MISMATCH');
      }
      chunks.push(bytes); size += bytes.length;
    }
    const payload = Buffer.concat(chunks);
    if (size !== offer.totalBytes || sha256(payload) !== offer.transferSha256) {
      throw new WorkerControlError('WORKER_TRANSFER_HASH_MISMATCH');
    }
    const files: WorkerSnapshotFile[] = JSON.parse(payload.toString('utf8'));
    if (!Array.isArray(files)) throw new WorkerControlError('WORKER_SNAPSHOT_INVALID');
    const manifest = files.map(({path,size,sha256})=>({path,size,sha256})).sort((a,b)=>a.path<b.path?-1:a.path>b.path?1:0);
    if (sha256(canonicalJson(manifest)) !== offer.grant.snapshotSha256) throw new WorkerControlError('WORKER_SNAPSHOT_MANIFEST_MISMATCH');
    return files;
  }

  private async send(route: string, value: unknown, signal?: AbortSignal): Promise<any> {
    const payload = JSON.stringify(value);
    if (Buffer.byteLength(payload) > 512 * 1024) throw new WorkerControlError('WORKER_REQUEST_TOO_LARGE');
    const cancellation = signal ? AbortSignal.any([signal, AbortSignal.timeout(10000)]) : AbortSignal.timeout(10000);
    return new Promise((resolve, reject) => {
      const { cert, key, ca, certificateFingerprint } = this.connection;
      const request = https.request(new URL(route, this.endpoint), {
        method: 'POST', agent: false, cert, key, ca, rejectUnauthorized: true, signal: cancellation,
        headers: { 'content-type': 'application/json', 'content-length': Buffer.byteLength(payload) },
        checkServerIdentity: (hostname, certificate) => checkServerIdentity(hostname, certificate) ??
          (certificate.fingerprint256 === certificateFingerprint ? undefined : new Error('WORKER_CONTROLLER_CERTIFICATE_MISMATCH')),
      }, response => {
        const chunks: Buffer[] = [];
        let size = 0;
        response.on('error', reject);
        response.on('aborted', () => reject(new WorkerControlError('WORKER_RESPONSE_ABORTED')));
        response.on('data', (chunk: Buffer) => {
          size += chunk.length;
          if (size > 32 * 1024) {
            response.destroy(new WorkerControlError('WORKER_RESPONSE_TOO_LARGE'));
            return;
          }
          chunks.push(chunk);
        });
        response.on('end', () => {
          try {
            const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
            if (response.statusCode !== 200) {
              throw new WorkerControlError(typeof body?.error === 'string' ? body.error : 'WORKER_CONTROL_DENIED', response.statusCode);
            }
            resolve(body);
          } catch (error) { reject(error); }
        });
      });
      request.on('error', reject);
      request.end(payload);
    });
  }
}
