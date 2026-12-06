import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ConnectorRegistry } from '../src/core/connectors/registry';

test('connector registry never marks unavailable external products as connected', async () => {
  const snapshot = await new ConnectorRegistry().snapshot();
  const lobster = snapshot.find((connector) => connector.kind === 'lobster');
  const workbuddy = snapshot.find((connector) => connector.kind === 'workbuddy');
  assert.ok(lobster && workbuddy);
  assert.equal(lobster!.health.status, 'not_configured');
  assert.equal(workbuddy!.health.status, 'not_configured');
  assert.equal(lobster!.health.available, false);
  assert.equal(workbuddy!.health.available, false);
  assert.ok(lobster!.capabilities.every((capability) => capability.supported === false));
  assert.ok(workbuddy!.capabilities.every((capability) => capability.supported === false));
  for (const connector of snapshot) {
    assert.ok(['connected', 'unavailable', 'not_configured', 'error'].includes(connector.health.status));
    assert.ok(connector.health.reason.length > 0);
  }
});
