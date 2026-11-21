import { test } from 'node:test';
import assert from 'node:assert/strict';
import { OpenAiGptProvider } from '../src/core/supervisor/gpt-supervisor';

test('GPT 连接检查：200 /models 才可用，403 保持 blocked', async () => {
  const ok = new OpenAiGptProvider({
    apiKey: 'test-key',
    model: 'gpt-4o-mini',
    fetchImpl: async () => ({ ok: true, status: 200, text: async () => '{"data":[]}' }),
  } as never);
  const healthy = await ok.checkConnection();
  assert.equal(healthy.available, true);
  assert.equal(healthy.authenticated, true);

  const denied = new OpenAiGptProvider({
    apiKey: 'test-key',
    model: 'gpt-4o-mini',
    fetchImpl: async () => ({
      ok: false,
      status: 403,
      text: async () => '{"error":{"message":"Missing scopes: api.model.read"}}',
    }),
  } as never);
  const blocked = await denied.checkConnection();
  assert.equal(blocked.available, false);
  assert.equal(blocked.authenticated, false);
  assert.match(blocked.reason, /403|api\.model\.read/);
});
