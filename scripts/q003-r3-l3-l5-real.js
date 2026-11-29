#!/usr/bin/env node
'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { SettingsCenter } = require('../dist/src/core/settings-center.js');
const { OpenAiGptProvider } = require('../dist/src/core/supervisor/gpt-supervisor.js');
const { QwenProvider } = require('../dist/src/core/providers/qwen-provider.js');
const { CostPolicy } = require('../dist/src/core/cost-policy.js');
const { collectReviewEvidence } = require('../dist/src/core/review-evidence-collector.js');
const { suggestApplicability } = require('../dist/src/core/review-l3.js');
const { runDualIndependentReviews, runCrossReview, assertUtf8Prompt } = require('../dist/src/core/review-l4.js');
const { evaluateProgrammaticGate } = require('../dist/src/core/review-l5.js');

const root = path.resolve(__dirname, '..');
const evidencePath = path.join(root, 'docs', 'evidence', 'q003-r3-l3-l5-real.json');
const fixture = fs.mkdtempSync(path.join(os.tmpdir(), 'q003-r3-l3-real-'));
const repo = path.join(fixture, 'repo');
fs.mkdirSync(path.join(repo, 'src'), { recursive: true });
fs.mkdirSync(path.join(repo, 'tests'), { recursive: true });
fs.writeFileSync(path.join(repo, 'src', 'math.js'), 'exports.add = (a,b) => a+b;\n');
fs.writeFileSync(path.join(repo, 'tests', 'math.test.js'), "const test=require('node:test');const assert=require('node:assert/strict');const {add}=require('../src/math');test('add',()=>assert.equal(add(1,2),3));\n");
function git(args) { return execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8', windowsHide: true }).trim(); }
git(['init', '-q', '-b', 'main']);
git(['config', 'user.name', 'Q003-R3']); git(['config', 'user.email', 'q003r3@local']);
git(['add', '-A']); git(['commit', '-qm', 'base']);
fs.appendFileSync(path.join(repo, 'src', 'math.js'), 'exports.sub = (a,b) => a-b;\n');
git(['add', '-A']); git(['commit', '-qm', 'feature']);

const settingsTemp = fs.mkdtempSync(path.join(os.tmpdir(), 'q003-r3-l3-settings-'));
fs.copyFileSync(path.join(process.env.APPDATA, 'Multi-AI Studio', 'studio', 'data', 'settings.json'), path.join(settingsTemp, 'settings.json'));
const settings = new SettingsCenter(settingsTemp);
const qwenSecret = settings.providerSecret('provider-qwen');
const gptSecret = settings.providerSecret('provider-openai');
if (!qwenSecret.apiKey || !gptSecret.apiKey) throw new Error('real provider keys unavailable');
const qwen = new QwenProvider({ apiKey: qwenSecret.apiKey, baseUrl: qwenSecret.provider.baseUrl || undefined, model: qwenSecret.provider.models.find((m) => m.enabled)?.modelId || 'qwen-max', timeoutMs: 180000 });
const gpt = new OpenAiGptProvider({ apiKey: gptSecret.apiKey, baseUrl: gptSecret.provider.baseUrl || undefined, model: gptSecret.provider.models.find((m) => m.enabled)?.modelId || 'gpt-6.2-sol', maxOutputTokens: 4096, timeoutMs: 180000 });
const policy = new CostPolicy(JSON.parse(fs.readFileSync(path.join(root, 'config', 'cost-policy.json'), 'utf8')));
const packet = collectReviewEvidence({
  taskId: 'task-r3-real', repositoryId: 'repo-r3-real', reviewId: 'review-r3-real', repositoryPath: repo,
  requirement: '实现 add 与 sub，并提供自动化测试；不得修改正式版或正式用户数据。',
  acceptance: 'node --test tests/math.test.js',
  testCommand: { file: process.execPath, args: ['--test', 'tests/math.test.js'] },
  buildCommand: { file: process.execPath, args: ['-e', "console.log('build-ok')"] },
  baseRef: 'HEAD~1',
});
const context = { taskId: packet.taskId, repositoryId: packet.repositoryId, reviewId: packet.reviewId, gitHead: packet.commitHash, repositoryPath: packet.repositoryPath };
const suggestions = suggestApplicability(packet, packet.requirement);
const calls = [];
function record(provider, model, started, usage, extra = {}) {
  calls.push({ provider, model, startedAt: new Date(started).toISOString(), durationMs: Date.now() - started, inputTokens: Number(usage?.inputTokens || 0), outputTokens: Number(usage?.outputTokens || 0), cachedInputTokens: Number(usage?.cachedInputTokens || 0), estimatedCostUsd: policy.estimateCost(provider, model, Number(usage?.inputTokens || 0), Number(usage?.outputTokens || 0), Number(usage?.cachedInputTokens || 0)) ?? null, ...extra });
}
const qwenCall = async (prompt) => {
  assertUtf8Prompt(prompt);
  const started = Date.now();
  try {
    const result = await qwen.chat([{ role: 'user', content: prompt }], { json: true, signal: AbortSignal.timeout(180000) });
    record('qwen', qwen.model, started, result.usage, { purpose: 'q003r3_l3_independent_qwen' });
    return { text: String(result.content || ''), provider: 'qwen', model: qwen.model, usage: result.usage };
  } catch (error) {
    record('qwen', qwen.model, started, null, { purpose: 'q003r3_l3_independent_qwen', error: String(error && error.message || error) });
    return { text: '', error: String(error && error.message || error), timedOut: true };
  }
};
const gptCall = async (prompt) => {
  assertUtf8Prompt(prompt);
  const started = Date.now();
  try {
    const result = await gpt.completeWithUsage('你是严格的总指挥复核者，只输出 JSON。', prompt, AbortSignal.timeout(180000));
    record('openai', gpt.model, started, result.usage, { purpose: 'q003r3_l3_independent_gpt' });
    return { text: String(result.content || ''), provider: 'openai', model: gpt.model, usage: result.usage };
  } catch (error) {
    record('openai', gpt.model, started, null, { purpose: 'q003r3_l3_independent_gpt', error: String(error && error.message || error) });
    return { text: '', error: String(error && error.message || error), timedOut: true };
  }
};
(async () => {
  try {
    const dual = await runDualIndependentReviews(qwenCall, gptCall, { requirement: packet.requirement, packet, context, suggestions });
    const crossCall = async (prompt) => {
      assertUtf8Prompt(prompt);
      const started = Date.now();
      try {
        const result = await gpt.completeWithUsage('你是独立交叉复核员，只输出 JSON。', prompt, AbortSignal.timeout(180000));
        record('openai', gpt.model, started, result.usage, { purpose: 'q003r3_l4_cross_review' });
        return { text: String(result.content || ''), provider: 'openai', model: gpt.model, usage: result.usage };
      } catch (error) {
        record('openai', gpt.model, started, null, { purpose: 'q003r3_l4_cross_review', error: String(error && error.message || error) });
        return { text: '', error: String(error && error.message || error), timedOut: true };
      }
    };
    const cross = await runCrossReview(crossCall, { requirement: packet.requirement, packet, context, suggestions }, dual);
    const gate = evaluateProgrammaticGate({ packet, context, dual, crossReview: cross, suggestions, testExitCode: packet.testExitCode });
    const recordOut = {
      at: new Date().toISOString(), realCalls: true, repo, commitHash: packet.commitHash,
      testExitCode: packet.testExitCode, buildStatus: packet.buildStatus,
      reviewerPrompts: { first: dual.first.prompt, second: dual.second.prompt, cross: undefined },
      dual: { first: { reviewerId: dual.first.reviewerId, status: dual.first.status, raw: dual.first.raw, report: dual.first.report, validation: dual.first.validation, error: dual.first.error, durationMs: dual.first.durationMs }, second: { reviewerId: dual.second.reviewerId, status: dual.second.status, raw: dual.second.raw, report: dual.second.report, validation: dual.second.validation, error: dual.second.error, durationMs: dual.second.durationMs }, conflicts: dual.conflicts },
      cross, gate, calls, packet: { evidenceIds: packet.evidence.map((item) => item.evidenceId), evidenceCount: packet.evidence.length },
    };
    fs.writeFileSync(evidencePath, JSON.stringify(recordOut, null, 2));
    console.log(JSON.stringify({ decision: gate.decision, reasons: gate.reasons, first: dual.first.status, second: dual.second.status, cross: cross.status, calls, evidencePath }, null, 2));
    process.exit(0);
  } finally {
    fs.rmSync(fixture, { recursive: true, force: true });
    fs.rmSync(settingsTemp, { recursive: true, force: true });
  }
})().catch((error) => { console.error(String(error && error.stack || error).replace(/sk-[A-Za-z0-9_-]+/g, 'sk-***')); process.exit(1); });

