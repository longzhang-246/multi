import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { OpenAiProvider } from '../src/core/providers/openai';
import { makeTask } from './helpers';

test('GPT 真实 Adapter 本地 HTTP 端到端：请求、文件写入、usage 归属', async () => {
  const task = makeTask('p', { provider: 'openai', fileClaims: ['src/a.js'] });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mdc-openai-e2e-'));
  const writes: Array<{ path: string; content: string }> = [];
  const usage: any[] = [];
  const calls: string[] = [];
  const fakeFetch = async (input: any, init?: any) => {
    calls.push(String(input));
    if (String(input).endsWith('/models')) {
      return { ok: true, status: 200, text: async () => '{}', json: async () => ({}) };
    }
    assert.match(String(init?.body || ''), /src\/a\.js/);
    const body = {
      choices: [{ message: { content: JSON.stringify({ summary: 'ok', files: [{ path: 'src/a.js', content: 'module.exports = 1;\n' }] }) } }],
      usage: { prompt_tokens: 12, completion_tokens: 7 },
    };
    return { ok: true, status: 200, text: async () => JSON.stringify(body), json: async () => body };
  };
  const provider = new OpenAiProvider({
    apiKey: 'sk-local-test', baseUrl: 'http://127.0.0.1:9', model: 'gpt-test',
    fetchImpl: fakeFetch,
  });
  fs.mkdirSync(path.join(dir, 'artifacts'), { recursive: true });
  const ctx: any = {
    task,
    workspace: { path: dir },
    runId: 'run-openai', workspacePath: dir, artifactDir: path.join(dir, 'artifacts'),
    prompt: '', signal: new AbortController().signal,
    tools: {
      readFile: async () => '',
      listFiles: async () => [],
      writeFile: async (file: string, content: string) => { writes.push({ path: file, content }); },
    },
    log: () => undefined,
    reportUsage: (item: unknown) => usage.push(item),
    checkpoint: async () => undefined,
  };
  try {
    const result = await provider.run(ctx);
    assert.equal(result.ok, true, result.summary);
    assert.equal(writes[0].path, 'src/a.js');
    assert.match(writes[0].content, /module.exports = 1/);
    assert.equal(result.usage?.inputTokens, 12);
    assert.equal(result.usage?.outputTokens, 7);
    assert.equal(usage[0].inputTokens, 12);
    assert.ok(calls.some((url) => url.endsWith('/models')));
    assert.ok(calls.some((url) => url.endsWith('/chat/completions')));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
