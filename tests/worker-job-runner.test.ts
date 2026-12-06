import test from 'node:test';
import assert from 'node:assert/strict';
import { assertApprovedJobOffer } from '../src/worker/job-runner';
import { canonicalJson, sha256 } from '../src/core/multi3/json-hash';

function offer(overrides: Record<string, unknown> = {}) {
  const grant: any = {
    operation: 'execute', projectId: 'p', taskId: 't', runId: 'r', agentId: 'a', planVersion: 'v',
    approvalId: 'approval', nodeId: 'node', fencingToken: '1',
    snapshotSha256: 'a'.repeat(64), allowedPaths: ['src'], network: 'approved-only',
    budgetCents: 0, timeoutMs: 1000, executable: 'C:\\Program Files\\nodejs\\node.exe',
    args: ['--version'], ...overrides,
  };
  return { grantHash: sha256(canonicalJson(grant)), grant } as any;
}

test('approved job accepts only allowlisted tools, bounded args and declared paths', () => {
  assert.doesNotThrow(() => assertApprovedJobOffer(offer()));
  const cases = [
    offer({ executable: 'C:\\Windows\\System32\\cmd.exe' }),
    offer({ args: ['a'.repeat(9000)] }),
    offer({ allowedPaths: ['..\\outside'] }),
    offer({ allowedPaths: [] }),
    offer({ timeoutMs: 10 }),
    offer({ operation: 'receive-only' }),
  ];
  for (const value of cases) {
    assert.throws(() => assertApprovedJobOffer(value), /WORKER_JOB_/);
  }
  const tampered = offer();
  tampered.grant.args = ['--help'];
  assert.throws(() => assertApprovedJobOffer(tampered), /WORKER_JOB_OFFER_INVALID/);
});
