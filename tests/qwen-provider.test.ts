import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { QwenProvider } from '../src/core/providers/qwen-provider';

function response(content: string, usage = { prompt_tokens: 10, completion_tokens: 5 }) {
  return {
    ok: true, status: 200, statusText: 'OK',
    text: async () => JSON.stringify({ model: 'qwen-max', choices: [{ message: { content } }], usage }),
    json: async () => ({}),
  };
}

function toolResponse(content: string, usage = { prompt_tokens: 10, completion_tokens: 5 }) {
  return {
    ok: true, status: 200, statusText: 'OK',
    text: async () => JSON.stringify({
      model: 'qwen-max',
      choices: [{ message: { content: null, tool_calls: [{ function: { name: 'write_files', arguments: JSON.stringify({ summary: 'tool', files: [{ path: 'src/a.js', content }] }) } }] } }],
      usage,
    }),
    json: async () => ({}),
  };
}

function runContext(writes: Array<{ path: string; content: string }>) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mdc-qwen-run-'));
  return {
    dir,
    ctx: {
      task: {
        id: 'task_q', projectId: 'p', taskKey: 'k', inputHash: 'h', title: 't', description: 'd',
        role: 'worker', status: 'Running', priority: 1, dependsOn: [], fileClaims: ['src/a.js'],
        acceptance: { file: 'node', args: [], display: 'node' }, provider: 'qwen',
        attempts: 1, maxAttempts: 1, repairCycles: 0, maxRepairCycles: 1, timeoutMs: 1000,
        createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
      },
      workspace: { path: dir },
      runId: 'run_q', workspacePath: dir, artifactDir: path.join(dir, 'artifacts'),
      prompt: '', signal: new AbortController().signal,
      tools: {
        readFile: async () => '',
        listFiles: async () => [],
        writeFile: async (relativePath: string, content: string) => { writes.push({ path: relativePath, content }); },
      },
      log: () => undefined,
      reportUsage: () => undefined,
      checkpoint: async () => undefined,
    } as any,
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

test('Qwen write_files tool 写入前做 JS 语法检查；合法内容写入', async () => {
  const writes: Array<{ path: string; content: string }> = [];
  const { dir, ctx } = runContext(writes);
  try {
    const provider = new QwenProvider({ apiKey: 'test', fetchImpl: async () => toolResponse("'use strict';\nmodule.exports = 1;\n") });
    const result = await provider.run(ctx);
    assert.equal(result.ok, true);
    assert.deepEqual(writes, [{ path: 'src/a.js', content: "'use strict';\nmodule.exports = 1;\n" }]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Qwen 生成非法 JS 时拒绝写入，不标记成功', async () => {
  const writes: Array<{ path: string; content: string }> = [];
  const { dir, ctx } = runContext(writes);
  try {
    const provider = new QwenProvider({ apiKey: 'test', fetchImpl: async () => toolResponse('function broken( {') });
    const result = await provider.run(ctx);
    assert.equal(result.ok, false);
    assert.match(result.summary, /语法无效/);
    assert.equal(writes.length, 0);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
