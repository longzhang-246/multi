import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ClaudeProvider } from '../src/core/providers/claude';
import { ProviderRunContext } from '../src/core/types';

test('Claude uses native Messages protocol and writes validated files', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-v2-claude-'));
  const artifactDir = path.join(dir, 'artifacts');
  fs.mkdirSync(artifactDir, { recursive: true });
  let captured: any;
  const provider = new ClaudeProvider({
    apiKey: 'fixture-claude-key', baseUrl: 'http://127.0.0.1:12345/v1', model: 'claude-fixture',
    fetchImpl: async (url, init) => {
      captured = { url: String(url), init };
      return new Response(JSON.stringify({
        content: [{ type: 'text', text: JSON.stringify({ summary: 'done', files: [{ path: 'src/a.js', content: 'module.exports = 1;' }] }) }],
        usage: { input_tokens: 10, output_tokens: 4, cache_read_input_tokens: 2 },
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    },
  });
  const written: Array<[string, string]> = [];
  const context = {
    task: { id: 't', projectId: 'p', taskKey: 'k', inputHash: 'h', title: 'Claude task', description: 'write file',
      role: 'worker', status: 'Running', priority: 1, dependsOn: [], fileClaims: ['src/a.js'],
      acceptance: { file: process.execPath, args: ['-e', '0'], display: 'node', timeoutMs: 1000 },
      provider: 'claude', attempts: 0, maxAttempts: 1, repairCycles: 0, maxRepairCycles: 0, timeoutMs: 1000,
      createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() },
    workspace: { id: 'w', projectId: 'p', taskId: 't', path: dir, branch: 'b', baseBranch: 'main', baseCommit: 'x', status: 'active', fileClaims: ['src/a.js'], createdAt: '', updatedAt: '' },
    runId: 'r', workspacePath: dir, artifactDir, prompt: 'write', signal: new AbortController().signal,
    tools: {
      readFile: async () => 'old', listFiles: async () => ['src/a.js'],
      writeFile: async (file: string, content: string) => { written.push([file, content]); },
    },
    log: () => undefined,
    checkpoint: async () => undefined,
    reportUsage: () => undefined,
  } as unknown as ProviderRunContext;
  const result = await provider.run(context);
  assert.equal(result.ok, true);
  assert.deepEqual(written, [['src/a.js', 'module.exports = 1;']]);
  assert.match(captured.url, /\/v1\/messages$/);
  assert.equal(captured.init.headers['x-api-key'], 'fixture-claude-key');
  assert.equal(captured.init.headers['anthropic-version'], '2023-06-01');
  assert.equal(JSON.parse(captured.init.body).model, 'claude-fixture');
  assert.equal(result.usage?.inputTokens, 10);
  assert.equal(result.usage?.cachedInputTokens, 2);
});
