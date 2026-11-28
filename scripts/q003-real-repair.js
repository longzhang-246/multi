#!/usr/bin/env node
'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { SettingsCenter } = require('../dist/src/core/settings-center.js');
const { OpenAiGptProvider } = require('../dist/src/core/supervisor/gpt-supervisor.js');
const { DeepSeekProvider } = require('../dist/src/core/providers/deepseek.js');
const { QwenProvider } = require('../dist/src/core/providers/qwen-provider.js');
const { StateStore, nowIso } = require('../dist/src/core/store.js');
const { CostPolicy } = require('../dist/src/core/cost-policy.js');

const root = path.resolve(__dirname, '..');
const evidencePath = path.join(root, 'docs', 'evidence', 'q003-real-collaboration.json');
const evidence = JSON.parse(fs.readFileSync(evidencePath, 'utf8'));
const repo = evidence.repo;
const settingsTemp = fs.mkdtempSync(path.join(os.tmpdir(), 'mdc-q003-repair-settings-'));
fs.copyFileSync(path.join(process.env.APPDATA, 'Multi-AI Studio', 'studio', 'data', 'settings.json'), path.join(settingsTemp, 'settings.json'));
const settings = new SettingsCenter(settingsTemp);
const policy = new CostPolicy(JSON.parse(fs.readFileSync(path.join(root, 'config', 'cost-policy.json'), 'utf8')));
const signal = AbortSignal.timeout(180000);
const round = { at: new Date().toISOString(), issues: evidence.finalReview?.issues || [], calls: [], timeline: [], ok: false, errors: [] };
if (!Array.isArray(evidence.repairRounds)) evidence.repairRounds = [];
if (evidence.repairRound) evidence.repairRounds.push(evidence.repairRound);
const testsPath = path.join(repo, 'tests', 'task-log.test.js');
const files = ['src/task-log.js', 'tests/task-log.test.js'];

function safeError(error) { return String(error && error.stack || error).replace(/sk-[A-Za-z0-9_-]+/g, 'sk-***').slice(0, 1200); }
function git(args) { return execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8', windowsHide: true }).trim(); }
function read(file) { try { return fs.readFileSync(path.join(repo, file), 'utf8'); } catch { return ''; } }
function write(file, content) { fs.writeFileSync(path.join(repo, file), content, 'utf8'); }
function parseJson(text) { return JSON.parse(String(text).trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim()); }
function secret(id) { const s = settings.providerSecret(id); if (!s.apiKey) throw new Error(`${id} key unavailable`); return s; }
function record(provider, model, started, usage, extra = {}) {
  const inputTokens = Number(usage?.inputTokens || 0);
  const outputTokens = Number(usage?.outputTokens || 0);
  const cached = Number(usage?.cachedInputTokens || 0);
  const cost = policy.estimateCost(provider, model, inputTokens, outputTokens, cached);
  round.calls.push({ provider, model, startedAt: new Date(started).toISOString(), durationMs: Date.now() - started, inputTokens, outputTokens, cachedInputTokens: cached, estimatedCostUsd: cost ?? null, costStatus: cost === undefined ? 'unknown_price' : 'estimated_from_config', ...extra });
}
function log(step, detail = {}) { round.timeline.push({ at: new Date().toISOString(), step, ...detail }); }
function runTests() {
  try { return { ok: true, output: execFileSync(process.execPath, ['--test', 'tests/task-log.test.js'], { cwd: repo, encoding: 'utf8', timeout: 60000, windowsHide: true }).slice(0, 16000) }; }
  catch (error) { return { ok: false, output: String(error.stdout || '').slice(0, 16000), error: safeError(error) }; }
}

(async () => {
  const gpt = secret('provider-openai');
  const gptProvider = new OpenAiGptProvider({ apiKey: gpt.apiKey, baseUrl: gpt.provider.baseUrl || undefined, model: gpt.provider.models.find((m) => m.enabled)?.modelId || 'gpt-6.2-sol', maxOutputTokens: 2048, timeoutMs: 180000 });
  const deepseek = secret('provider-deepseek');
  const deepseekProvider = new DeepSeekProvider({ apiKey: deepseek.apiKey, baseUrl: deepseek.provider.baseUrl || undefined, model: deepseek.provider.models.find((m) => m.enabled)?.modelId || 'deepseek-flash', timeoutMs: 180000 });
  const qwen = secret('provider-qwen');
  const qwenProvider = new QwenProvider({ apiKey: qwen.apiKey, baseUrl: qwen.provider.baseUrl || undefined, model: qwen.provider.models.find((m) => m.enabled)?.modelId || 'qwen-max', timeoutMs: 180000 });

  const task = {
    id: evidence.multi.taskId, projectId: evidence.multi.projectId, taskKey: 'q003-task-log', inputHash: 'q003', title: 'Fix GPT final review findings',
    description: [
      '按 GPT 最终验收意见修复任务执行记录模块。',
      '原始需求：' + '实现任务执行记录模块，能够创建任务记录、记录状态/执行时间/执行结果、查询历史记录，并提供自动化测试。',
      'GPT 验收问题：' + JSON.stringify(round.issues),
      '必须修复：1) 写入/读取时深拷贝 result 和任意嵌套 metadata；2) updateTask 先完整校验再一次性提交，失败不得留下部分修改；3) 补充回归测试，测试必须真实运行。',
    ].join('\n'),
    role: 'worker', status: 'Running', priority: 1, dependsOn: [], fileClaims: files,
    acceptance: { file: process.execPath, args: ['--test', 'tests/task-log.test.js'], display: 'node --test tests/task-log.test.js', timeoutMs: 60000 },
    provider: 'deepseek', attempts: 1, maxAttempts: 2, repairCycles: 1, maxRepairCycles: 1, timeoutMs: 60000, createdAt: nowIso(), updatedAt: nowIso(),
  };
  const artifacts = path.join(repo, '.q003-artifacts', 'repair');
  fs.mkdirSync(artifacts, { recursive: true });
  const deepStarted = Date.now();
  const repaired = await deepseekProvider.run({
    task,
    workspace: { id: 'ws-q003', projectId: task.projectId, taskId: task.id, path: repo, branch: 'main', baseCommit: git(['rev-parse', 'HEAD']), fileClaims: files, createdAt: nowIso(), updatedAt: nowIso() },
    runId: 'q003-repair', workspacePath: repo, artifactDir: artifacts, prompt: '', signal,
    tools: { readFile: async (file) => read(file), writeFile: async (file, content) => write(file, content), listFiles: async (dir) => fs.existsSync(path.join(repo, dir)) ? fs.readdirSync(path.join(repo, dir)) : [] },
    log: (event) => log('deepseek_repair_event', { type: event.type, message: event.message }),
    reportUsage: () => undefined,
    checkpoint: async () => undefined,
  });
  record('deepseek', deepseekProvider.model, deepStarted, repaired.usage, { purpose: 'q003_gpt_rejection_repair', ok: repaired.ok, summary: repaired.summary });
  log('deepseek_repair', { ok: repaired.ok, summary: repaired.summary });
  if (!repaired.ok) throw new Error('DeepSeek repair failed: ' + repaired.summary);

  const test = runTests();
  round.test = test;
  round.testFile = read('tests/task-log.test.js');
  log('repair_tests', { ok: test.ok });
  if (!test.ok) throw new Error('Repair tests failed');
  git(['add', ...files]);
  git(['commit', '-qm', 'fix: isolate records and make updates atomic after GPT rejection']);
  const commit = git(['rev-parse', 'HEAD']);
  round.git = { commit, diff: git(['show', '--format=', '--no-ext-diff', commit]) };
  round.gitProof = {
    toplevel: git(['rev-parse', '--show-toplevel']),
    head: git(['rev-parse', 'HEAD']),
    statusShort: git(['status', '--short']),
    testCommand: 'node --test tests/task-log.test.js',
  };
  log('repair_committed', { commit, gitProof: round.gitProof });

  const reviewPrompt = [
    '原始需求：实现任务执行记录模块，能够创建任务记录、记录状态/执行时间/执行结果、查询历史记录，并提供自动化测试。',
    'GPT 验收问题：' + JSON.stringify(round.issues),
    '修复后测试输出：' + test.output,
    '修复后测试代码：\n' + round.testFile,
    '修复后 diff：\n' + round.git.diff,
    '独立仓库证据：' + JSON.stringify(round.gitProof),
    '你是独立 Qwen 审查者。不要相信 DeepSeek 的声明。只输出 JSON：{"approved":true|false,"issues":["..."],"testsValid":true|false,"requirementsCovered":true|false}',
  ].join('\n\n');
  const qwenStarted = Date.now();
  const qwenResult = await qwenProvider.chat([{ role: 'user', content: reviewPrompt }], { json: true, signal });
  record('qwen', qwenProvider.model, qwenStarted, qwenResult.usage, { purpose: 'q003_repair_review' });
  round.qwenReview = parseJson(qwenResult.content);
  log('qwen_re_review', { approved: round.qwenReview.approved, issues: round.qwenReview.issues });

  const finalStarted = Date.now();
  const finalResult = await gptProvider.completeWithUsage(
    '你是唯一总指挥 GPT，基于真实证据做最终复验。只输出 JSON。',
    [
      '原始需求：实现任务执行记录模块，能够创建任务记录、记录状态/执行时间/执行结果、查询历史记录，并提供自动化测试。',
      '上一轮 GPT 拒绝问题：' + JSON.stringify(round.issues),
      '修复后测试：' + test.output,
      '修复后测试代码：\n' + round.testFile,
      'Qwen 复审：' + JSON.stringify(round.qwenReview),
      'Git commit：' + commit,
      'Git 独立仓库证据：' + JSON.stringify(round.gitProof),
      'Git repo：' + repo,
      '修复 diff：\n' + round.git.diff,
      '输出 JSON：{"approved":true|false,"summary":"...","issues":["..."]}',
    ].join('\n\n'),
    signal,
  );
  record('openai', gptProvider.model, finalStarted, finalResult.usage, { purpose: 'q003_final_re_review' });
  round.finalReview = parseJson(finalResult.content);
  round.ok = Boolean(test.ok && round.qwenReview.approved && round.finalReview.approved);
  log('gpt_final_re_review', { approved: round.finalReview.approved, issues: round.finalReview.issues });

  const multi = new StateStore(path.join(repo, '.multi-data'));
  multi.load();
  const currentStatus = multi.getTask(task.id)?.status;
  if (!round.ok && currentStatus === 'Completed') multi.setTaskStatus(task.id, 'Blocked');
  if (round.ok && currentStatus !== 'Completed') multi.setTaskStatus(task.id, 'Completed');
  evidence.repairRound = round;
  evidence.ok = round.ok;
  evidence.finalReview = round.finalReview;
  evidence.qwenReview = round.qwenReview;
  evidence.multi.taskStatus = multi.getTask(task.id)?.status;
  evidence.timeline.push(...round.timeline.map((item) => ({ ...item, round: 2 })));
  evidence.calls.push(...round.calls);
  fs.writeFileSync(evidencePath, JSON.stringify(evidence, null, 2));
  console.log(JSON.stringify({ ok: evidence.ok, repo, commit, qwen: round.qwenReview, gpt: round.finalReview, calls: round.calls }, null, 2));
  process.exit(round.ok ? 0 : 1);
})().catch((error) => {
  round.errors.push({ error: safeError(error) });
  round.ok = false;
  evidence.repairRound = round;
  evidence.ok = false;
  fs.writeFileSync(evidencePath, JSON.stringify(evidence, null, 2));
  console.error(JSON.stringify({ ok: false, round }, null, 2));
  process.exit(1);
});
