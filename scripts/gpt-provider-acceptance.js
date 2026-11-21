'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { OpenAiProvider } = require('../dist/src/core/providers/openai');
const { GptReviewer } = require('../dist/src/core/gpt-reviewer');
const { BudgetManager } = require('../dist/src/core/budget-manager');
const { StateStore } = require('../dist/src/core/store');

function redact(text, key) {
  return key ? String(text || '').split(key).join('[redacted]') : String(text || '');
}

async function main() {
  const key = process.env.OPENAI_API_KEY || process.env.GPT_API_KEY || '';
  const baseUrl = process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1';
  const model = process.env.OPENAI_MODEL || 'gpt-4o-mini';
  if (!key) {
    console.log(JSON.stringify({ ok: false, blocked: true, reason: 'OPENAI_API_KEY missing' }, null, 2));
    process.exitCode = 2;
    return;
  }
  const root = path.resolve(__dirname, '..');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mdc-gpt-accept-'));
  const store = new StateStore(path.join(dir, 'data'));
  store.load();
  const budget = new BudgetManager(store, {
    enabled: true, dailyCalls: 5, dailyCostUsd: 5, maxCallsPerTask: 3, maxCostPerTask: 2,
  });
  budget.preflightCall({ provider: 'openai', taskId: 'gpt-developer' });
  const provider = new OpenAiProvider({ apiKey: key, baseUrl, model });
  const files = new Map([['src/greet.js', "'use strict';\n\nfunction greet(name) { return `Hello, ${name}!`; }\n\nmodule.exports = { greet };\n"]]);
  const task = {
    id: 'gpt-developer', projectId: 'p', taskKey: 'gpt-dev', inputHash: 'h',
    title: '实现 greetFormal(name) 并保持 greet', description: '在 src/greet.js 新增 greetFormal(name)，返回 Hello, <name>!，保留现有 greet 与 CommonJS 导出。',
    role: 'worker', status: 'Running', priority: 0, dependsOn: [], fileClaims: ['src/greet.js'],
    acceptance: { file: process.execPath, args: ['-e', "require('./src/greet.js').greet('GPT')"], display: 'node greet' },
    provider: 'openai', attempts: 0, maxAttempts: 1, repairCycles: 0, maxRepairCycles: 1,
    timeoutMs: 120000, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
  };
  const workspace = {
    id: 'ws', projectId: 'p', taskId: task.id, path: dir, branch: 'main', baseBranch: 'main',
    status: 'active', fileClaims: ['src/greet.js'], createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
  };
  try {
    const result = await provider.run({
      task, workspace, runId: 'gpt-run', workspacePath: dir, artifactDir: dir,
      prompt: '', signal: new AbortController().signal,
      tools: {
        readFile: async (file) => files.get(file) || '',
        writeFile: async (file, content) => { files.set(file, content); },
        listFiles: async () => [...files.keys()],
      },
      log: () => {},
    });
    console.log(JSON.stringify({
      ok: result.ok,
      summary: redact(result.summary, key),
      usage: result.usage || null,
      filePreview: (files.get('src/greet.js') || '').slice(0, 400),
      changed: (files.get('src/greet.js') || '').includes('greetFormal'),
      model,
    }, null, 2));
    process.exitCode = result.ok && (files.get('src/greet.js') || '').includes('greetFormal') ? 0 : 2;
  } catch (error) {
    console.log(JSON.stringify({ ok: false, error: redact(error.message, key), model }, null, 2));
    process.exitCode = 2;
  } finally {
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
}

main().catch((error) => {
  console.log(JSON.stringify({ ok: false, error: String(error && error.message || error) }, null, 2));
  process.exit(1);
});
