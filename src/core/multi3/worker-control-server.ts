import https from 'node:https';
import { TLSSocket } from 'node:tls';
import type { Multi3Context } from './bootstrap';
import { WorkerDispatchAuthorization } from './worker-dispatch-authorization';
import { canonicalJson, sha256 } from './json-hash';

export interface WorkerControlTls {
  cert: string;
  key: string;
  ca: string;
}

/** Separate mutual-TLS listener. Peer identity always comes from the TLS socket. */
export function createWorkerControlServer(context: Multi3Context, tls: WorkerControlTls): https.Server {
  if (!tls.cert || !tls.key || !tls.ca) throw new Error('WORKER_CONTROL_TLS_REQUIRED');
  const dispatch = new WorkerDispatchAuthorization(context);
  const server = https.createServer({
    ...tls, requestCert: true, rejectUnauthorized: true, minVersion: 'TLSv1.2',
  }, async (request, response) => {
    const reply = (status: number, body: unknown) => {
      if (response.destroyed || response.headersSent) return;
      response.writeHead(status, {'content-type': 'application/json', 'cache-control': 'no-store'});
      response.end(JSON.stringify(body));
    };
    try {
      const socket = request.socket as TLSSocket;
      const fingerprint = socket.getPeerCertificate().fingerprint256;
      if (!socket.authorized || !fingerprint) return reply(401, {error: 'WORKER_CERTIFICATE_REQUIRED'});
      if (request.method !== 'POST') return reply(405, {error: 'METHOD_NOT_ALLOWED'});
      if (!['/heartbeat', '/authorize', '/check', '/claim', '/snapshot-chunk', '/snapshot-received', '/start', '/result', '/result-artifact', '/node-exit', '/node-environment', '/cancel-check', '/job-progress', '/recovery-required', '/artifact-chunk'].includes(request.url || '')) return reply(404, {error: 'NOT_FOUND'});
      let size = 0;
      const chunks: Buffer[] = [];
      for await (const chunk of request) {
        size += chunk.length;
        if (size > 64 * 1024 * 1024) {
          reply(413, {error: 'WORKER_REQUEST_TOO_LARGE'});
          request.destroy();
          return;
        }
        chunks.push(Buffer.from(chunk));
      }
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      if (!body || typeof body !== 'object') return reply(400, {error: 'WORKER_REQUEST_INVALID'});
      if(request.url==='/recovery-required') {
        if(typeof body.nodeId!=='string'||typeof body.runId!=='string'||typeof body.reason!=='string')return reply(400,{error:'NODE_RUN_REASON_REQUIRED'});
        context.workerTasks.reportRecovery(body.runId,body.nodeId,body.reason,fingerprint);
        return reply(200,{ok:true});
      }
      if(request.url==='/job-progress') {
        if(typeof body.nodeId!=='string'||typeof body.runId!=='string'||typeof body.stage!=='string')return reply(400,{error:'NODE_RUN_STAGE_REQUIRED'});
        context.workerTasks.recordProgress(body.runId,body.nodeId,body.stage,body.detail,fingerprint);
        return reply(200,{ok:true});
      }
      if(request.url==='/cancel-check') {
        if(typeof body.nodeId!=='string'||typeof body.runId!=='string')return reply(400,{error:'NODE_AND_RUN_REQUIRED'});
        return reply(200,{cancelled:context.workerTasks.cancelRequested(body.runId,body.nodeId,fingerprint)});
      }
      if(request.url==='/node-environment') {
        if(typeof body.nodeId!=='string')return reply(400,{error:'NODE_ID_REQUIRED'});
        return reply(200,context.workerEnvironmentReports.record(body.nodeId,body.report,fingerprint));
      }
      if (request.url === '/node-exit') {
        if (typeof body.nodeId !== 'string') return reply(400,{error:'NODE_ID_REQUIRED'});
        return reply(200,context.workerExitReceipts.record(body.nodeId,body.evidence,fingerprint));
      }
      if (request.url === '/heartbeat') {
        if (typeof body.nodeId !== 'string') return reply(400, {error: 'NODE_ID_REQUIRED'});
        context.executionNodes.heartbeat(body.nodeId, fingerprint, typeof body.pid === 'number' ? body.pid : undefined, typeof body.processStartFileTime === 'string' ? body.processStartFileTime : undefined);
        return reply(200, {ok: true});
      }
      if (request.url === '/result-artifact') return reply(200,context.workerTasks.storeArtifact(body,fingerprint));
      if (request.url === '/result') return reply(200,context.workerTasks.recordResult(body,fingerprint));
      if (request.url === '/claim' || request.url === '/snapshot-chunk' || request.url === '/start' || request.url==='/snapshot-received') {
        if (typeof body.nodeId !== 'string') return reply(400, {error:'NODE_ID_REQUIRED'});
        if (request.url === '/claim') return reply(200, {offer:context.workerTasks.claim(body.nodeId,fingerprint)});
        if (typeof body.runId !== 'string') return reply(400, {error:'RUN_ID_REQUIRED'});
        if(request.url==='/snapshot-received')return reply(200,context.workerTasks.acknowledge(body.nodeId,body.runId,body.grantHash,body.snapshotSha256,fingerprint));
        if (request.url === '/start') return reply(200,context.workerTasks.start(body.nodeId,body.runId,body.attemptId,fingerprint));
        return reply(200, context.workerTasks.chunk(body.nodeId,body.runId,body.index,fingerprint));
      }
      if (!body.grant || typeof body.grant !== 'object') return reply(400, {error: 'WORKER_GRANT_REQUIRED'});
      if (request.url === '/check') {
        const grantHash=sha256(canonicalJson(body.grant));
        const node=context.executionNodes.requireOnline(body.grant.nodeId);
        if (node.certificateFingerprint !== fingerprint) throw new Error('WORKER_NODE_IDENTITY_MISMATCH');
        const queued=context.db.prepare('SELECT status FROM worker_task_queue WHERE run_id=? AND node_id=? AND grant_hash=?')
          .get(body.grant.runId,body.grant.nodeId,grantHash);
        if (queued?.status === 'CANCELLED') throw new Error('WORKER_TRANSFER_NOT_AUTHORIZED');
        dispatch.verifyAuthorized(body.grant,fingerprint);
        return reply(200,{grantHash});
      }
      return reply(200, dispatch.authorize(body.grant, fingerprint));
    } catch (error) {
      reply(error instanceof SyntaxError ? 400 : 403, {error: (error as Error).message});
    }
  });
  server.requestTimeout = 10000;
  server.headersTimeout = 10000;
  server.setTimeout(15000, socket => socket.destroy());
  return server;
}
