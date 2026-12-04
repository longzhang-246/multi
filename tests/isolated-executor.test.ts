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
