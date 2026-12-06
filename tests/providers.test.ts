import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ScriptedProvider } from '../src/core/providers/scripted';
import { DeepSeekProvider } from '../src/core/providers/deepseek';
import { ProviderRunContext, Task } from '../src/core/types';
import { makeTask } from './helpers';

function context(task: Task, files: Map<string, string>): ProviderRunContext {
  const logs: string[] = [];
  return {
    task,
    workspace: {
      id: 'ws',
      projectId: task.projectId,
      taskId: task.id,
      path: 'C:\\fake',
      branch: 'agent/x',
      baseBranch: 'main',
      status: 'active',
      fileClaims: task.fileClaims,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    },
    runId: 'run',
    workspacePath: 'C:\\fake',
    artifactDir: path.join(process.cwd(), 'runs', 'test-artifact'),
    prompt: '',
    signal: new AbortController().signal,
    tools: {
      writeFile: async (file, content) => {
        files.set(file, content);
      },
      readFile: async (file) => files.get(file) || '',
      listFiles: async () => [...files.keys()],
    },
    log: (event) => logs.push(event.type),
    checkpoint: async () => {},
  };
}

test('Scripted Provider 真实写入声明文件', async () => {
  const task = makeTask('p', {
    provider: 'scripted',
    payload: { files: [{ path: 'src/greet.js', content: 'module.exports = 1;' }] },
  });
  const files = new Map<string, string>();
  const result = await new ScriptedProvider(0).run(context(task, files));
  assert.equal(result.ok, true);
  assert.equal(files.get('src/greet.js'), 'module.exports = 1;');
});

test('DeepSeek 无 Key 时不可用且不发起请求', async () => {
  const provider = new DeepSeekProvider({ apiKey: '' });
  const health = await provider.health();
  assert.equal(health.available, false);
  assert.match(health.reason || '', /DEEPSEEK_API_KEY/);
});

test('DeepSeek 严格 JSON 协议写入文件', async () => {
  const task = makeTask('p', {
    provider: 'deepseek',
    fileClaims: ['src/greet.js'],
  });
  const files = new Map<string, string>();
  const fakeFetch = async () => ({
    ok: true,
    status: 200,
    statusText: 'OK',
    text: async () =>
      JSON.stringify({
        choices: [
          {
            message: {
              content: JSON.stringify({
                summary: 'ok',
                files: [{ path: 'src/greet.js', content: 'module.exports = 2;' }],
              }),
            },
          },
        ],
        usage: { prompt_tokens: 10, completion_tokens: 5 },
      }),
    json: async () => ({}),
  });
  const provider = new DeepSeekProvider({ apiKey: 'sk-test', fetchImpl: fakeFetch });
  const result = await provider.run(context(task, files));
  assert.equal(result.ok, true);
  assert.equal(files.get('src/greet.js'), 'module.exports = 2;');
  assert.equal(result.usage?.inputTokens, 10);
});

test('DeepSeek 401 被分类为 auth 且阻塞', async () => {
  const task = makeTask('p', { provider: 'deepseek' });
  const provider = new DeepSeekProvider({
    apiKey: 'sk-test',
    fetchImpl: async () => ({
      ok: false,
      status: 401,
      statusText: 'Unauthorized',
      text: async () => JSON.stringify({ error: { message: 'invalid key' } }),
      json: async () => ({}),
    }),
  });
  const result = await provider.run(context(task, new Map()));
  assert.equal(result.ok, false);
  assert.equal(result.errorCode, 'auth');
  assert.equal(result.blocked, true);
});
