import { checkServerIdentity as verifyHostname } from 'node:tls';
import { request } from 'node:https';
import { randomUUID } from 'node:crypto';

export interface AuthorizedExecution {
  operation?: 'execute' | 'receive-only';
  projectId: string;
  taskId: string;
  runId: string;
  agentId: string;
  planVersion: string;
  approvalId: string;
  nodeId: string;
  fencingToken: string;
  snapshotSha256: string;
  allowedPaths: readonly string[];
  network: 'deny' | 'approved-only';
  budgetCents: number;
  timeoutMs: number;
  executable: string;
  args: readonly string[];
}

export interface ExecutionReceipt {
  requestId: string;
  runId: string;
  fencingToken: string;
  exitCode: number;
  artifactSha256: string | null;
}

export interface IsolatedExecutor {
  execute(grant: AuthorizedExecution, signal?: AbortSignal): Promise<ExecutionReceipt>;
}

interface ReviewedNode {
  id: string;
  endpoint: URL;
  fingerprint256: string;
  isolationEvidenceSha256: string;
  clientCert: string;
  clientKey: string;
  ca: string;
}

/** Controller-side transport. Node review and grant issuance belong to the trusted controller. */
export class MtlsIsolatedExecutor implements IsolatedExecutor {
  constructor(private readonly node: ReviewedNode) {}

  async execute(grant: AuthorizedExecution, signal?: AbortSignal): Promise<ExecutionReceipt> {
    const { node } = this;
    const digest = /^[0-9a-f]{64}$/;
    if (grant.operation === 'receive-only' || node.endpoint.protocol !== 'https:' || node.endpoint.username || node.endpoint.password ||
        !/^([A-F0-9]{2}:){31}[A-F0-9]{2}$/.test(node.fingerprint256) ||
        !digest.test(node.isolationEvidenceSha256) || !node.clientCert || !node.clientKey || !node.ca ||
        grant.nodeId !== node.id || !grant.projectId || !grant.taskId || !grant.runId ||
        !grant.agentId || !grant.planVersion || !grant.approvalId || !grant.fencingToken ||
        !digest.test(grant.snapshotSha256) ||
        !Number.isSafeInteger(grant.budgetCents) || grant.budgetCents < 0 ||
        !Number.isSafeInteger(grant.timeoutMs) || grant.timeoutMs <= 0 ||
        grant.timeoutMs > 86_400_000) {
      throw new Error('ISOLATED_EXECUTION_AUTHORIZATION_REQUIRED');
    }

    const requestId = randomUUID();
    const body = JSON.stringify({ requestId, grant });
    const deadline = AbortSignal.timeout(grant.timeoutMs);
    const cancellation = signal ? AbortSignal.any([signal, deadline]) : deadline;
    return new Promise((resolve, reject) => {
      const outgoing = request(node.endpoint, {
        method: 'POST',
        agent: false,
        cert: node.clientCert,
        key: node.clientKey,
        ca: node.ca,
        rejectUnauthorized: true,
        signal: cancellation,
        checkServerIdentity: (hostname, certificate) => {
          return verifyHostname(hostname, certificate) ??
            (certificate.fingerprint256 === node.fingerprint256 ? undefined : new Error('ISOLATED_NODE_CERTIFICATE_MISMATCH'));
        },
        headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) },
      }, (response) => {
        response.on('error', reject);
        response.on('aborted', () => reject(new Error('ISOLATED_NODE_RESPONSE_ABORTED')));
        if (response.statusCode !== 200) {
          response.destroy();
          reject(new Error('ISOLATED_NODE_REJECTED_EXECUTION'));
          return;
        }
        const chunks: Buffer[] = [];
        let bytes = 0;
        response.on('data', (chunk: Buffer) => {
          bytes += chunk.length;
          if (bytes > 64 * 1024) {
            response.destroy(new Error('ISOLATED_NODE_RESPONSE_TOO_LARGE'));
            return;
          }
          chunks.push(chunk);
        });
        response.on('end', () => {
          try {
            const receipt = JSON.parse(Buffer.concat(chunks).toString('utf8')) as ExecutionReceipt;
            if (!receipt || typeof receipt !== 'object' || receipt.requestId !== requestId || receipt.runId !== grant.runId ||
                receipt.fencingToken !== grant.fencingToken || !Number.isSafeInteger(receipt.exitCode) ||
                (receipt.artifactSha256 !== null && (typeof receipt.artifactSha256 !== 'string' || !digest.test(receipt.artifactSha256)))) {
              throw new Error('ISOLATED_NODE_INVALID_RECEIPT');
            }
            resolve(receipt);
          } catch (error) {
            reject(error);
          }
        });
      });
      outgoing.on('error', reject);
      outgoing.end(body);
    });
  }
}
