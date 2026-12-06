import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ScriptedProvider } from '../../src/core/providers/scripted';
import { ProviderAgentRuntime } from '../../src/core/multi3/provider-runtime';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'm3-provider-'));
const logs: string[] = [];
let checkpointed = '';
const provider = new ScriptedProvider(0);
const runtime = new ProviderAgentRuntime(provider, (request, signal) => ({
  task: {
    id: request.taskId, projectId: 'p', taskKey: request.taskId, inputHash: 'h', title: 't', description: 'd',
    role: 'worker', status: 'Running', priority: 1, dependsOn: [], fileClaims: ['src/a.txt'],
    acceptance: { file: process.execPath, args: ['-e', '0'], display: 'noop' }, attempts: 0, maxAttempts: 1,
    repairCycles: 0, maxRepairCycles: 1, testRequired: false, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
    payload: { files: [{ path: 'src/a.txt', content: 'hello' }] },
  } as any,
  workspace: { id: 'w', projectId: 'p', taskId: request.taskId, path: root, branch: 'b', baseBranch: 'main', status: 'active', fileClaims: [], createdAt: '', updatedAt: '' } as any,
  runId: 'run', workspacePath: root, artifactDir: path.join(root, '.artifacts'), prompt: request.prompt, signal,
  tools: {
    writeFile: async (relative, content) => { fs.mkdirSync(path.dirname(path.join(root, relative)), { recursive: true }); fs.writeFileSync(path.join(root, relative), content); },
    readFile: async (relative) => fs.readFileSync(path.join(root, relative), 'utf8'),
    listFiles: async () => ['src/a.txt'],
  },
  log: (event) => logs.push(event.type),
  checkpoint: async (phase) => { checkpointed = phase; },
}), 'test-model', 'v1') as any;

async function main() {
const result = await runtime.run({ taskId: 'task-1', prompt: 'write' }, new AbortController().signal);
assert.match(result.text, /src\/a.txt/);
assert.equal(fs.readFileSync(path.join(root, 'src', 'a.txt'), 'utf8'), 'hello');
assert.equal(checkpointed, 'provider_done');
assert.ok(logs.includes('scripted.started'));
const unavailable = new ProviderAgentRuntime({ id: 'x', kind: 'deepseek', health: async () => ({ id: 'x', kind: 'deepseek', available: false, authenticated: false, reason: 'no-key' }), run: async () => ({ ok: true, summary: 'x' }) } as any, () => ({} as any), 'test-model', 'v1');
await assert.rejects(() => unavailable.run({ taskId: 't', prompt: 'x' }, new AbortController().signal), /PROVIDER_UNAVAILABLE/);
console.log(JSON.stringify({ ok: true, text: result.text, checkpoint: checkpointed, logs, unavailableRejected: true }, null, 2));
}
main().catch(error => { console.error(error); process.exit(1); });
