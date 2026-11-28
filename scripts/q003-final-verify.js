#!/usr/bin/env node
'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { SettingsCenter } = require('../dist/src/core/settings-center.js');
const { OpenAiGptProvider } = require('../dist/src/core/supervisor/gpt-supervisor.js');
const { StateStore } = require('../dist/src/core/store.js');
const { CostPolicy } = require('../dist/src/core/cost-policy.js');

(async () => {
  const root = path.resolve(__dirname, '..');
  const evidencePath = path.join(root, 'docs', 'evidence', 'q003-real-collaboration.json');
  const evidence = JSON.parse(fs.readFileSync(evidencePath, 'utf8'));
  const repo = evidence.repo;
  const featureCommit = evidence.repairRound.git.commit;
  if (!fs.existsSync(path.join(repo, '.gitignore'))) {
    fs.writeFileSync(path.join(repo, '.gitignore'), '.multi-data/\n.q003-artifacts/\n', 'utf8');
    execFileSync('git', ['-C', repo, 'add', '.gitignore'], { encoding: 'utf8' });
    execFileSync('git', ['-C', repo, 'commit', '-qm', 'chore: ignore local Q003 harness artifacts'], { encoding: 'utf8' });
  }

  const commands = [
    ['git', 'rev-parse', '--show-toplevel'],
    ['git', 'rev-parse', 'HEAD'],
    ['git', 'status', '--short'],
    [process.execPath, '--test', 'tests/task-log.test.js'],
  ];
  const lines = [`cwd=${repo}`, `at=${new Date().toISOString()}`, ''];
  for (const command of commands) {
    lines.push(`$ ${command.map((part) => JSON.stringify(part)).join(' ')}`);
    try {
      const output = execFileSync(command[0], command.slice(1), { cwd: repo, encoding: 'utf8', timeout: 60000, windowsHide: true });
      lines.push(output.trim(), '');
    } catch (error) {
      lines.push(String(error.stdout || ''), String(error.stderr || ''), `exit=${error.status}`, '');
    }
  }
  const log = lines.join('\n');
  const logPath = path.join(root, 'docs', 'evidence', 'q003-real-repo-verification.log');
  fs.writeFileSync(logPath, log);
  const verifiedHead = execFileSync('git', ['-C', repo, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();

  const settingsTemp = fs.mkdtempSync(path.join(os.tmpdir(), 'mdc-q003-final-settings-'));
  fs.copyFileSync(path.join(process.env.APPDATA, 'Multi-AI Studio', 'studio', 'data', 'settings.json'), path.join(settingsTemp, 'settings.json'));
  const settings = new SettingsCenter(settingsTemp);
  const gpt = settings.providerSecret('provider-openai');
  if (!gpt.apiKey) throw new Error(`GPT key unavailable (${gpt.storage})`);
  const provider = new OpenAiGptProvider({
    apiKey: gpt.apiKey, baseUrl: gpt.provider.baseUrl || undefined,
    model: gpt.provider.models.find((m) => m.enabled)?.modelId || 'gpt-6.2-sol',
    maxOutputTokens: 2048, timeoutMs: 180000,
  });
  const policy = new CostPolicy(JSON.parse(fs.readFileSync(path.join(root, 'config', 'cost-policy.json'), 'utf8')));
  const started = Date.now();
  const result = await provider.completeWithUsage(
    '你是唯一总指挥 GPT，基于真实证据做最终复验。只输出 JSON。',
    [
      '原始需求：实现任务执行记录模块，能够创建任务记录、记录状态/执行时间/执行结果、查询历史记录，并提供自动化测试。',
      '上一轮 GPT 要求：提供在同一独立临时仓库会话中的 repo root、HEAD、status、测试命令及输出。',
      `功能提交：${featureCommit}`,
      `当前验证 HEAD：${verifiedHead}`,
      '同一会话命令日志如下：\n' + log,
      'Qwen 复审：' + JSON.stringify(evidence.repairRound.qwenReview),
      '代码 diff：\n' + evidence.repairRound.git.diff,
      '输出 JSON：{"approved":true|false,"summary":"...","issues":["..."]}',
    ].join('\n\n'),
    AbortSignal.timeout(180000),
  );
  const finalReview = JSON.parse(String(result.content).trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim());
  const call = {
    provider: 'openai', model: provider.model, purpose: 'q003_final_evidence_verification',
    startedAt: new Date(started).toISOString(), durationMs: Date.now() - started,
    inputTokens: Number(result.usage?.inputTokens || 0), outputTokens: Number(result.usage?.outputTokens || 0),
    cachedInputTokens: 0,
    estimatedCostUsd: policy.estimateCost('openai', provider.model, Number(result.usage?.inputTokens || 0), Number(result.usage?.outputTokens || 0), 0) ?? null,
    costStatus: 'estimated_from_config',
  };
  evidence.calls.push(call);
  evidence.finalVerification = { at: new Date().toISOString(), logPath: logPath.replace(/\\/g, '/'), log, featureCommit, verifiedHead, finalReview };
  evidence.finalReview = finalReview;
  evidence.ok = Boolean(finalReview.approved && evidence.repairRound.qwenReview.approved && evidence.repairRound.test.ok);
  const multi = new StateStore(path.join(repo, '.multi-data'));
  multi.load();
  const taskId = evidence.multi.taskId;
  if (evidence.ok && multi.getTask(taskId)?.status !== 'Completed') multi.setTaskStatus(taskId, 'Completed');
  if (!evidence.ok && multi.getTask(taskId)?.status === 'Completed') multi.setTaskStatus(taskId, 'Blocked');
  evidence.multi.taskStatus = multi.getTask(taskId)?.status;
  evidence.multi.events = multi.readEvents(0, 1000).map((event) => ({ seq: event.seq, type: event.type, taskId: event.taskId }));
  fs.writeFileSync(evidencePath, JSON.stringify(evidence, null, 2));
  console.log(JSON.stringify({ ok: evidence.ok, featureCommit, verifiedHead, log: logPath, finalReview, call }, null, 2));
  process.exit(evidence.ok ? 0 : 1);
})().catch((error) => {
  console.error(String(error && error.stack || error).replace(/sk-[A-Za-z0-9_-]+/g, 'sk-***'));
  process.exit(1);
});
