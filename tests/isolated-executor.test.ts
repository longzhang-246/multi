import assert from 'node:assert/strict';
import test from 'node:test';
import { MtlsIsolatedExecutor, type AuthorizedExecution } from '../src/core/isolated-executor';

const grant: AuthorizedExecution = {
  projectId: 'project-a', taskId: 'task-a', runId: 'run-a', agentId: 'agent-a',
  planVersion: '1', approvalId: 'approval-a', nodeId: 'node-a', fencingToken: '1',
  snapshotSha256: 'a'.repeat(64), allowedPaths: ['src/**'], network: 'deny',
  budgetCents: 0, timeoutMs: 500, executable: 'node', args: ['--version'],
};

const node = {
  id: 'node-a', endpoint: new URL('https://localhost:1/execute'),
  fingerprint256: Array(32).fill('AB').join(':'), isolationEvidenceSha256: 'b'.repeat(64),
  clientCert: 'test', clientKey: 'test', ca: 'test',
};

test('execution transport refuses plaintext, missing evidence and a different assigned node', async () => {
  const denied = /ISOLATED_EXECUTION_AUTHORIZATION_REQUIRED/;
  await assert.rejects(new MtlsIsolatedExecutor({ ...node, endpoint: new URL('http://localhost:1') }).execute(grant), denied);
  await assert.rejects(new MtlsIsolatedExecutor({ ...node, isolationEvidenceSha256: '' }).execute(grant), denied);
  await assert.rejects(new MtlsIsolatedExecutor(node).execute({ ...grant, nodeId: 'node-b' }), denied);
  await assert.rejects(new MtlsIsolatedExecutor(node).execute({ ...grant, approvalId: '' }), denied);
});

test('execution transport fails closed with invalid TLS configuration', async () => {
  await assert.rejects(new MtlsIsolatedExecutor(node).execute(grant), { code: 'ERR_OSSL_PEM_NO_START_LINE' });
});

test('mutual TLS receipts reject stale identity, null, non-string hashes and truncated streams', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const https = await import('node:https');
  const { X509Certificate } = await import('node:crypto');
  // Public test fixtures only. They grant no access to any production node.
  const fixture = path.resolve(process.cwd(), 'tests/fixtures/executor-tls');
  const cert = fs.readFileSync(path.join(fixture, 'cert.pem'), 'utf8');
  const key = fs.readFileSync(path.join(fixture, 'key.pem'), 'utf8');
  let mode = 'success';
  const server = https.createServer({ cert, key, ca: cert, requestCert: true, rejectUnauthorized: true }, (req, res) => {
    assert.equal((req.socket as import('node:tls').TLSSocket).authorized, true);
    let input = '';
    req.on('data', chunk => { input += chunk; });
    req.on('end', () => {
      const message = JSON.parse(input);
      const receipt = {
        requestId: message.requestId, runId: message.grant.runId,
        fencingToken: message.grant.fencingToken, exitCode: 0, artifactSha256: 'c'.repeat(64),
      };
      if (mode === 'stale') receipt.fencingToken = 'old';
      if (mode === 'truncated') {
        res.writeHead(200, { 'Content-Length': 10000 });
        res.write('{"requestId":');
        setTimeout(() => res.destroy(), 10);
        return;
      }
      if (mode === 'hash-array') {
        res.end(JSON.stringify({ ...receipt, artifactSha256: ['c'.repeat(64)] }));
        return;
      }
      res.end(JSON.stringify(mode === 'null' ? null : receipt));
    });
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    const address = server.address() as import('node:net').AddressInfo;
    const executor = new MtlsIsolatedExecutor({
      ...node, endpoint: new URL('https://localhost:' + address.port + '/execute'),
      fingerprint256: new X509Certificate(cert).fingerprint256,
      clientCert: cert, clientKey: key, ca: cert,
    });
    assert.equal((await executor.execute({ ...grant, timeoutMs: 2000 })).exitCode, 0);
    for (const invalid of ['stale', 'null', 'hash-array']) {
      mode = invalid;
      await assert.rejects(executor.execute({ ...grant, timeoutMs: 2000 }), /INVALID_RECEIPT/);
    }
    mode = 'truncated';
    await assert.rejects(executor.execute({ ...grant, timeoutMs: 2000 }), /RESPONSE_ABORTED|aborted|reset/i);
  } finally {
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  }
});

