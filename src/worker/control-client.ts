import https from 'node:https';
import { checkServerIdentity } from 'node:tls';
import type { AuthorizedExecution } from '../core/isolated-executor';
import { canonicalJson, sha256 } from '../core/multi3/json-hash';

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
    const reply = await this.send('/heartbeat', { nodeId }, signal);
    if (reply?.ok !== true) throw new WorkerControlError('WORKER_HEARTBEAT_RECEIPT_INVALID');
  }

  async authorize(grant: AuthorizedExecution, signal?: AbortSignal): Promise<string> {
    const reply = await this.send('/authorize', { grant }, signal);
    if (typeof reply?.grantHash !== 'string' || !/^[0-9a-f]{64}$/.test(reply.grantHash)) {
      throw new WorkerControlError('WORKER_AUTHORIZATION_RECEIPT_INVALID');
    }
    if (reply.grantHash !== sha256(canonicalJson(grant))) throw new WorkerControlError('WORKER_GRANT_HASH_MISMATCH');
    return reply.grantHash;
  }

  private async send(route: string, value: unknown, signal?: AbortSignal): Promise<any> {
    const payload = JSON.stringify(value);
    if (Buffer.byteLength(payload) > 32 * 1024) throw new WorkerControlError('WORKER_REQUEST_TOO_LARGE');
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
