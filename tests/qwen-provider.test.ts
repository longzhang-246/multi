import { test } from 'node:test';
import assert from 'node:assert/strict';
import { QwenProvider } from '../src/core/providers/qwen-provider';

function response(content: string, usage = { prompt_tokens: 10, completion_tokens: 5 }) {
  return {
    ok: true, status: 200, statusText: 'OK',
    text: async () => JSON.stringify({ model: 'qwen-max', choices: [{ message: { content } }], usage }),
    json: async () => ({}),
  };
}

test('Qwen 无 Key 必须 Blocked，不伪造 Online', async () => {
  const provider = new QwenProvider({ apiKey: '', fetchImpl: async () => response('{}') });
  const health = await provider.health();
  assert.equal(health.available, false);
  assert.equal(health.authenticated, false);
  assert.match(health.reason || '', /未配置/);
  await assert.rejects(
    () => provider.chat([{ role: 'user', content: 'hi' }]),
    /未配置/,
  );
});

test('Qwen chat 返回真实 usage，并支持结构化 JSON', async () => {
  const provider = new QwenProvider({
    apiKey: 'test-key',
    fetchImpl: async (_url, init) => {
      const body = String(init?.body || '');
      assert.match(body, /response_format/);
      return response('{"marker":"QWEN"}');
    },
  });
  const result = await provider.chat([{ role: 'user', content: 'return json' }], { json: true });
  assert.equal(result.content, '{"marker":"QWEN"}');
  assert.deepEqual(result.usage, { inputTokens: 10, outputTokens: 5, calls: 1 });
});

test('Qwen 错误分类保留 HTTP 状态且不泄漏 Key', async () => {
  const provider = new QwenProvider({
    apiKey: 'test-key',
    fetchImpl: async () => ({
      ok: false, status: 401, statusText: 'Unauthorized',
      text: async () => JSON.stringify({ error: { message: 'invalid api key' } }),
      json: async () => ({}),
    }),
  });
  await assert.rejects(
    () => provider.chat([{ role: 'user', content: 'hi' }]),
    (error: any) => error.status === 401 && error.errorCode === 'auth' && !String(error.message).includes('test-key'),
  );
});
