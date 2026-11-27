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

test('Qwen 测试任务读取前置页面，语法出错后带错误重试', async () => {
  const writes: Array<{ path: string; content: string }> = [];
  const { dir, ctx } = runContext(writes);
  try {
    const file = 'tests/delivery.test.cjs';
    ctx.task.fileClaims = [file];
    ctx.task.acceptance.referenceFiles = ['index.html'];
    ctx.task.acceptance.requiredCases = ['验收用例 1｜正常折扣'];
    ctx.tools.readFile = async (relative: string) => relative === 'index.html' ? '<script>discount()</script>' : '';
    let calls = 0;
    const provider = new QwenProvider({ apiKey: 'test', fetchImpl: async (_url, options) => {
      const prompt = String(options?.body);
      const payload = JSON.parse(prompt);
      assert.deepEqual(payload.response_format, { type: "json_object" });
      assert.equal(payload.tools, undefined);
      assert.match(prompt, /discount\(\)/);
      assert.match(prompt, /CommonJS require/);
      calls++;
      if (calls === 2) assert.match(prompt, /上一轮没有通过/);
      const content = calls === 1 ? 'import test from "node:test";' : 'const test = require("node:test");';
      return response(JSON.stringify({ files: [{ path: file, content }] }));
    } });
    const first = await provider.run(ctx);
    assert.equal(first.errorCode, 'file_validation');
    assert.equal(first.retryable, true);
    assert.equal(writes.length, 0);
    ctx.task.lastError = first.summary;
    const second = await provider.run(ctx);
    assert.equal(second.ok, true);
    assert.equal(writes.length, 1);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Qwen 的无效写入 JSON 走代码输出修正，不归类为服务异常', async () => {
  const writes: Array<{ path: string; content: string }> = [];
  const { dir, ctx } = runContext(writes);
  try {
    const malformed = toolResponse('');
    const raw = JSON.parse(await malformed.text());
    raw.choices[0].message.tool_calls[0].function.arguments = '{"files":';
    const provider = new QwenProvider({ apiKey: 'test', fetchImpl: async () => ({ ...malformed, text: async () => JSON.stringify(raw) }) });
    const result = await provider.run(ctx);
    assert.equal(result.errorCode, 'file_validation');
    assert.equal(result.retryable, true);
    assert.equal(writes.length, 0);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('功能验收拒绝把外部模块写进离线测试', async () => {
  const writes: Array<{ path: string; content: string }> = [];
  const { dir, ctx } = runContext(writes);
  try {
    ctx.task.acceptance.requiredCases = ['用例'];
    const provider = new QwenProvider({ apiKey: 'test', fetchImpl: async () =>
      response(JSON.stringify({ files: [{ path: 'src/a.js', content: 'require("jsdom");' }] })) });
    const result = await provider.run(ctx);
    assert.equal(result.errorCode, 'file_validation');
    assert.match(result.summary, /非内置依赖 jsdom/);
    assert.equal(writes.length, 0);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
