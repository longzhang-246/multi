#!/usr/bin/env node
'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { SettingsCenter } = require('../dist/src/core/settings-center.js');
const { OpenAiGptProvider } = require('../dist/src/core/supervisor/gpt-supervisor.js');
const { DeepSeekProvider } = require('../dist/src/core/providers/deepseek.js');
const { QwenProvider } = require('../dist/src/core/providers/qwen-provider.js');

const settingsFile = path.join(process.env.APPDATA, 'Multi-AI Studio', 'studio', 'data', 'settings.json');
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'mdc-q003-probe-'));
fs.copyFileSync(settingsFile, path.join(temp, 'settings.json'));
const settings = new SettingsCenter(temp);
const signal = AbortSignal.timeout(90000);
const evidence = { at: new Date().toISOString(), settingsCopy: '<TEMP>', calls: [], errors: [] };

function safeError(error) {
  return String(error && error.message || error).replace(/sk-[A-Za-z0-9_-]+/g, 'sk-***');
}

async function runOne(name, fn) {
  const started = Date.now();
  try {
    const result = await fn();
    evidence.calls.push({ provider: name, ok: true, durationMs: Date.now() - started, ...result });
  } catch (error) {
    const message = safeError(error);
    evidence.errors.push({ provider: name, durationMs: Date.now() - started, error: message });
    evidence.calls.push({ provider: name, ok: false, durationMs: Date.now() - started, error: message });
  }
}

(async () => {
  const ids = { openai: 'provider-openai', deepseek: 'provider-deepseek', qwen: 'provider-qwen' };
  const resolved = {};
  for (const [name, id] of Object.entries(ids)) {
    const secret = settings.providerSecret(id);
    resolved[name] = { provider: secret.provider, apiKey: secret.apiKey, storage: secret.storage };
  }

  await runOne('openai', async () => {
    const p = resolved.openai;
    if (!p.apiKey) throw new Error(`provider key storage=${p.storage}`);
    const provider = new OpenAiGptProvider({
      apiKey: p.apiKey,
      baseUrl: p.provider.baseUrl || undefined,
      model: p.provider.models.find((m) => m.enabled)?.modelId || 'gpt-6.2-sol',
      maxOutputTokens: 128,
      timeoutMs: 60000,
    });
    const result = await provider.completeWithUsage(
      'You are a connectivity probe. Return JSON only.',
      'Return exactly {"ok":true,"text":"OK"}',
      signal,
    );
    return {
      model: provider.model,
      finishReason: result.finishReason,
      content: String(result.content).slice(0, 200),
      usage: result.usage || null,
      keyStorage: p.storage,
      keyHint: p.provider.keyHint || '',
    };
  });

  await runOne('deepseek', async () => {
    const p = resolved.deepseek;
    if (!p.apiKey) throw new Error(`provider key storage=${p.storage}`);
    const provider = new DeepSeekProvider({
      apiKey: p.apiKey,
      baseUrl: p.provider.baseUrl || undefined,
      model: p.provider.models.find((m) => m.enabled)?.modelId || 'deepseek-flash',
      timeoutMs: 60000,
    });
    const now = new Date().toISOString();
    const task = {
      id: 'probe-task', projectId: 'probe-project', taskKey: 'probe', inputHash: 'probe',
      title: 'Provider connectivity probe', description: 'Return exactly JSON {"summary":"OK","files":[{"path":"probe.txt","content":"OK"}]}',
      role: 'worker', status: 'Running', priority: 0, dependsOn: [], fileClaims: ['probe.txt'],
      acceptance: { file: process.execPath, args: ['--test'], display: 'probe', timeoutMs: 1000 },
      provider: 'deepseek', attempts: 0, maxAttempts: 1, repairCycles: 0, maxRepairCycles: 0,
      timeoutMs: 60000, createdAt: now, updatedAt: now,
    };
    const artifacts = path.join(temp, 'artifacts');
    fs.mkdirSync(artifacts, { recursive: true });
    const result = await provider.run({
      task, workspace: { id: 'ws', projectId: 'probe-project', taskId: task.id, path: temp, branch: 'probe', baseCommit: '', fileClaims: ['probe.txt'], createdAt: now, updatedAt: now }, runId: 'probe-run', workspacePath: temp,
      artifactDir: artifacts, prompt: '', signal: signal,
      tools: {
        readFile: async () => 'probe',
        writeFile: async () => undefined,
        listFiles: async () => ['probe.txt'],
      },
      log: () => undefined,
      reportUsage: () => undefined,
      checkpoint: async () => undefined,
    });
    return { model: p.provider.models.find((m) => m.enabled)?.modelId, result, keyStorage: p.storage, keyHint: p.provider.keyHint || '' };
  });

  await runOne('qwen', async () => {
    const p = resolved.qwen;
    if (!p.apiKey) throw new Error(`provider key storage=${p.storage}`);
    const provider = new QwenProvider({
      apiKey: p.apiKey,
      baseUrl: p.provider.baseUrl || undefined,
      model: p.provider.models.find((m) => m.enabled)?.modelId || 'qwen-max',
      timeoutMs: 60000,
    });
    const result = await provider.chat([{ role: 'user', content: 'Return exactly: OK' }], { json: false, signal });
    return { model: provider.model, content: String(result.content).slice(0, 200), usage: result.usage || null, keyStorage: p.storage, keyHint: p.provider.keyHint || '' };
  });

  const out = path.join(__dirname, '..', 'docs', 'evidence', 'q003-provider-probe.json');
  fs.writeFileSync(out, JSON.stringify(evidence, null, 2));
  console.log(JSON.stringify(evidence, null, 2));
  fs.rmSync(temp, { recursive: true, force: true });
})().catch((error) => {
  evidence.errors.push({ provider: 'setup', error: safeError(error) });
  const out = path.join(__dirname, '..', 'docs', 'evidence', 'q003-provider-probe.json');
  fs.writeFileSync(out, JSON.stringify(evidence, null, 2));
  console.error(JSON.stringify(evidence, null, 2));
  process.exit(1);
});
