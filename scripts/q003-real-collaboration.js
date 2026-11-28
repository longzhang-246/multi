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
const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const repo = path.join('E:\\codex', `q003-real-collab-${stamp}`);
const dataDir = path.join(repo, '.multi-data');
const settingsFile = path.join(process.env.APPDATA, 'Multi-AI Studio', 'studio', 'data', 'settings.json');
const settingsTemp = fs.mkdtempSync(path.join(os.tmpdir(), 'mdc-q003-settings-'));
fs.copyFileSync(settingsFile, path.join(settingsTemp, 'settings.json'));
const settingsCenter = new SettingsCenter(settingsTemp);
const policy = new CostPolicy(JSON.parse(fs.readFileSync(path.join(root, 'config', 'cost-policy.json'), 'utf8')));
const evidence = {
  at: new Date().toISOString(),
  repo: repo.replace(/\\/g, '/'),
  realCalls: true,
  calls: [],
  timeline: [],
  errors: [],
  git: [],
};
const signal = AbortSignal.timeout(180000);

function log(step, detail = {}) { evidence.timeline.push({ at: new Date().toISOString(), step, ...detail }); }
function safeError(error) { return String(error && error.stack || error).replace(/sk-[A-Za-z0-9_-]+/g, 'sk-***').slice(0, 1200); }
function git(args, options = {}) { return execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8', windowsHide: true, ...options }).trim(); }
function write(file, content) { fs.mkdirSync(path.dirname(path.join(repo, file)), { recursive: true }); fs.writeFileSync(path.join(repo, file), content, 'utf8'); }
function read(file) { try { return fs.readFileSync(path.join(repo, file), 'utf8'); } catch { return ''; } }
function parseJson(text) {
  const cleaned = String(text || '').trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
  return JSON.parse(cleaned);
}
function providerSecret(id) {
  const resolved = settingsCenter.providerSecret(id);
  if (!resolved.apiKey) throw new Error(`${id} key unavailable (${resolved.storage})`);
  return resolved;
}
function recordCall(provider, model, started, usage, extra = {}) {
  const inputTokens = Number(usage?.inputTokens || 0);
  const outputTokens = Number(usage?.outputTokens || 0);
  const cached = Number(usage?.cachedInputTokens || 0);
  const estimate = policy.estimateCost(provider, model, inputTokens, outputTokens, cached);
  evidence.calls.push({
    provider, model, startedAt: new Date(started).toISOString(), durationMs: Date.now() - started,
    inputTokens, outputTokens, cachedInputTokens: cached,
    estimatedCostUsd: estimate ?? null,
    costStatus: estimate === undefined ? 'unknown_price' : 'estimated_from_config',
    ...extra,
  });
}
function multiTask(title, description, fileClaims) {
  return {
    projectId: 'q003-project', taskKey: `q003-${fileClaims[0]}`, inputHash: 'q003', title, description,
    role: 'worker', status: 'Pending', priority: 1, dependsOn: [], fileClaims,
    acceptance: { file: process.execPath, args: ['--test', 'tests/task-log.test.js'], display: 'node --test tests/task-log.test.js', timeoutMs: 60000 },
    provider: 'deepseek', attempts: 0, maxAttempts: 1, repairCycles: 0, maxRepairCycles: 1,
    timeoutMs: 60000, createdAt: nowIso(), updatedAt: nowIso(),
  };
}

(async () => {
  fs.mkdirSync(repo, { recursive: true });
  write('package.json', JSON.stringify({ name: 'q003-real-collab', version: '1.0.0', private: true, scripts: { test: 'node --test' } }, null, 2) + '\n');
  write('README.md', '# Q003 real collaboration task\n\nTask execution record module.\n');
  git(['init', '-q', '-b', 'main']);
  git(['config', 'user.name', 'Q003 Real Collab']);
  git(['config', 'user.email', 'q003@local']);
  git(['add', '-A']);
  git(['commit', '-qm', 'base: empty task record project']);
  evidence.git.push({ phase: 'base', commit: git(['rev-parse', 'HEAD']) });
  log('repo_created', { path: repo, baseCommit: git(['rev-parse', 'HEAD']) });

  const multi = new StateStore(dataDir);
  multi.load();
  const project = multi.createProject({ name: 'Q003 real collaboration', rootPath: repo, baseBranch: 'main' });
  const task = multi.createTask(multiTask('Task execution records', 'Implement and test a task execution record module.', ['src/task-log.js', 'tests/task-log.test.js']));
  log('multi_task_created', { projectId: project.id, taskId: task.id });

  const gpt = providerSecret('provider-openai');
  const gptProvider = new OpenAiGptProvider({
    apiKey: gpt.apiKey, baseUrl: gpt.provider.baseUrl || undefined,
    model: gpt.provider.models.find((m) => m.enabled)?.modelId || 'gpt-6.2-sol',
    maxOutputTokens: 2048, timeoutMs: 180000,
  });
  const deepseek = providerSecret('provider-deepseek');
  const deepseekProvider = new DeepSeekProvider({
    apiKey: deepseek.apiKey, baseUrl: deepseek.provider.baseUrl || undefined,
    model: deepseek.provider.models.find((m) => m.enabled)?.modelId || 'deepseek-flash',
    timeoutMs: 180000,
  });
  const qwen = providerSecret('provider-qwen');
  const qwenProvider = new QwenProvider({
    apiKey: qwen.apiKey, baseUrl: qwen.provider.baseUrl || undefined,
    model: qwen.provider.models.find((m) => m.enabled)?.modelId || 'qwen-max',
    timeoutMs: 180000,
  });

  const originalGoal = '在独立临时 Git 仓库中实现一个任务执行记录模块，能够创建任务记录、记录状态/执行时间/执行结果、查询历史记录，并提供自动化测试。不得修改 Multi 正式版或正式用户数据。';
  const planPrompt = [
    `需求：${originalGoal}`,
    '你是唯一总指挥 GPT。请拆成 1 个可执行任务，必须指出可修改文件、验收命令、测试要求。',
    '只输出 JSON：{"summary":"...","tasks":[{"taskKey":"task-log","title":"...","description":"...","fileClaims":["src/task-log.js","tests/task-log.test.js"],"acceptance":"node --test tests/task-log.test.js"}]}',
  ].join('\n');
  const gptStarted = Date.now();
  const planResult = await gptProvider.completeWithUsage('你是唯一总指挥 GPT，严格输出 JSON，不修改需求。', planPrompt, signal);
  recordCall('openai', gptProvider.model, gptStarted, planResult.usage, { purpose: 'q003_plan' });
  const plan = parseJson(planResult.content);
  if (!Array.isArray(plan.tasks) || !plan.tasks.length) throw new Error('GPT plan has no tasks');
  evidence.plan = plan;
  log('gpt_plan', { summary: plan.summary, tasks: plan.tasks.length });

  const taskSpec = plan.tasks[0];
  const allowedFiles = ['src/task-log.js', 'tests/task-log.test.js'];
  const deepTask = multiTask(taskSpec.title || 'Task execution records', taskSpec.description + '\n原始需求：' + originalGoal, allowedFiles);
  deepTask.id = task.id;
  deepTask.status = 'Ready';
  multi.setTaskStatus(task.id, 'Ready');
  multi.setTaskStatus(task.id, 'Running');
  const artifacts = path.join(repo, '.q003-artifacts');
  fs.mkdirSync(artifacts, { recursive: true });
  const deepStarted = Date.now();
  const deepResult = await deepseekProvider.run({
    task: deepTask,
    workspace: { id: 'ws-q003', projectId: project.id, taskId: task.id, path: repo, branch: 'main', baseCommit: evidence.git[0].commit, fileClaims: allowedFiles, createdAt: nowIso(), updatedAt: nowIso() },
    runId: 'q003-run', workspacePath: repo, artifactDir: artifacts, prompt: '', signal,
    tools: {
      readFile: async (file) => read(file),
      writeFile: async (file, content) => write(file, content),
      listFiles: async (dir) => fs.existsSync(path.join(repo, dir)) ? fs.readdirSync(path.join(repo, dir)) : [],
    },
    log: (event) => log('deepseek_event', { type: event.type, message: event.message }),
    reportUsage: () => undefined,
    checkpoint: async () => undefined,
  });
  recordCall('deepseek', deepseekProvider.model, deepStarted, deepResult.usage, { purpose: 'q003_develop', ok: deepResult.ok, summary: deepResult.summary });
  if (!deepResult.ok) throw new Error(`DeepSeek development failed: ${deepResult.summary}`);
  log('deepseek_developed', { summary: deepResult.summary });

  let test = null;
  try {
    const out = execFileSync(process.execPath, ['--test', 'tests/task-log.test.js'], { cwd: repo, encoding: 'utf8', timeout: 60000, windowsHide: true });
    test = { ok: true, output: out.slice(0, 12000) };
  } catch (error) {
    test = { ok: false, output: String(error.stdout || '').slice(0, 12000), error: safeError(error) };
  }
  log('tests_run', { ok: test.ok });
  if (!test.ok) {
    multi.setTaskStatus(task.id, 'Failed');
    throw new Error(`DeepSeek implementation failed tests: ${test.error || test.output}`);
  }

  git(['add', 'src/task-log.js', 'tests/task-log.test.js']);
  git(['commit', '-qm', 'feat: implement task execution record module']);
  const featureCommit = git(['rev-parse', 'HEAD']);
  evidence.git.push({ phase: 'feature', commit: featureCommit });
  multi.setTaskStatus(task.id, 'Review');
  const diff = git(['show', '--format=', '--no-ext-diff', featureCommit]);
  const qwenEvidence = [
    `原始需求：${originalGoal}`,
    `GPT 计划：${JSON.stringify(plan)}`,
    `DeepSeek 摘要：${deepResult.summary}`,
    `Git commit：${featureCommit}`,
    `测试输出：${test.output}`,
    `Diff：\n${diff}`,
  ].join('\n\n');
  const qwenStarted = Date.now();
  const qwenResult = await qwenProvider.chat([
    { role: 'system', content: '你是独立代码审查者。只依据证据判断，不信任开发者的完成声明。只输出 JSON。' },
    { role: 'user', content: qwenEvidence + '\n\n输出 JSON：{"approved":true|false,"issues":["..."],"testsValid":true|false,"requirementsCovered":true|false}' },
  ], { json: true, signal });
  recordCall('qwen', qwenProvider.model, qwenStarted, qwenResult.usage, { purpose: 'q003_review' });
  const review = parseJson(qwenResult.content);
  evidence.qwenReview = review;
  log('qwen_review', { approved: review.approved, issues: review.issues });
  if (!review.approved) {
    multi.setTaskStatus(task.id, 'Retrying');
    const repairStarted = Date.now();
    const repaired = await deepseekProvider.run({
      task: { ...deepTask, description: `${deepTask.description}\nQwen 审查问题：${JSON.stringify(review.issues)}` },
      workspace: { id: 'ws-q003', projectId: project.id, taskId: task.id, path: repo, branch: 'main', baseCommit: featureCommit, fileClaims: allowedFiles, createdAt: nowIso(), updatedAt: nowIso() },
      runId: 'q003-repair', workspacePath: repo, artifactDir: artifacts, prompt: '', signal,
      tools: { readFile: async (file) => read(file), writeFile: async (file, content) => write(file, content), listFiles: async (dir) => fs.existsSync(path.join(repo, dir)) ? fs.readdirSync(path.join(repo, dir)) : [] },
      log: (event) => log('deepseek_repair_event', { type: event.type, message: event.message }),
      reportUsage: () => undefined,
      checkpoint: async () => undefined,
    });
    recordCall('deepseek', deepseekProvider.model, repairStarted, repaired.usage, { purpose: 'q003_repair', ok: repaired.ok, summary: repaired.summary });
    if (!repaired.ok) throw new Error(`DeepSeek repair failed: ${repaired.summary}`);
    const retest = execFileSync(process.execPath, ['--test', 'tests/task-log.test.js'], { cwd: repo, encoding: 'utf8', timeout: 60000, windowsHide: true });
    test.output += '\n--- repair retest ---\n' + retest.slice(0, 12000);
    git(['add', '-A']);
    git(['commit', '-qm', 'fix: address independent Qwen review']);
    evidence.git.push({ phase: 'repair', commit: git(['rev-parse', 'HEAD']) });
    const reReviewStarted = Date.now();
    const reQwen = await qwenProvider.chat([
      { role: 'system', content: '你是独立代码审查者。重新审查修复提交。只输出 JSON。' },
      { role: 'user', content: `${qwenEvidence}\n\n修复后 diff：\n${git(['show', '--format=', 'HEAD'])}\n\n输出 JSON：{"approved":true|false,"issues":["..."],"testsValid":true|false,"requirementsCovered":true|false}` },
    ], { json: true, signal });
    recordCall('qwen', qwenProvider.model, reReviewStarted, reQwen.usage, { purpose: 'q003_re_review' });
    evidence.qwenReview = parseJson(reQwen.content);
    log('qwen_re_review', { approved: evidence.qwenReview.approved, issues: evidence.qwenReview.issues });
    multi.setTaskStatus(task.id, 'Ready');
    multi.setTaskStatus(task.id, 'Running');
    multi.setTaskStatus(task.id, 'Review');
  }

  multi.setTaskStatus(task.id, 'Completed');
  const finalDiff = git(['show', '--format=', 'HEAD']);
  const finalStarted = Date.now();
  const finalResult = await gptProvider.completeWithUsage(
    '你是唯一总指挥 GPT，基于真实证据做最终验收。只输出 JSON。',
    [
      `原始需求：${originalGoal}`,
      `计划：${JSON.stringify(plan)}`,
      `DeepSeek 摘要：${deepResult.summary}`,
      `测试：${test.output}`,
      `Qwen 审查：${JSON.stringify(evidence.qwenReview)}`,
      `Git commits：${JSON.stringify(evidence.git)}`,
      `最终 diff：\n${finalDiff}`,
      '输出 JSON：{"approved":true|false,"summary":"...","issues":["..."]}',
    ].join('\n\n'),
    signal,
  );
  recordCall('openai', gptProvider.model, finalStarted, finalResult.usage, { purpose: 'q003_final_review' });
  evidence.finalReview = parseJson(finalResult.content);
  log('gpt_final', { approved: evidence.finalReview.approved, issues: evidence.finalReview.issues });

  evidence.multi = {
    projectId: project.id,
    taskId: task.id,
    taskStatus: multi.getTask(task.id)?.status,
    events: multi.readEvents(0, 1000).map((event) => ({ seq: event.seq, type: event.type, taskId: event.taskId })),
  };
  evidence.test = test;
  evidence.ok = Boolean(evidence.qwenReview.approved && evidence.finalReview.approved && test.ok);
  const out = path.join(root, 'docs', 'evidence', 'q003-real-collaboration.json');
  fs.writeFileSync(out, JSON.stringify(evidence, null, 2));
  console.log(JSON.stringify(evidence, null, 2));
})().catch((error) => {
  evidence.errors.push({ error: safeError(error) });
  evidence.ok = false;
  try {
    const out = path.join(root, 'docs', 'evidence', 'q003-real-collaboration.json');
    fs.writeFileSync(out, JSON.stringify(evidence, null, 2));
  } catch { /* ignore */ }
  console.error(JSON.stringify(evidence, null, 2));
  process.exit(1);
});
