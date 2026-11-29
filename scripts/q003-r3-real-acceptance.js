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
const { assessTestEvidence } = require('../dist/src/core/review-test-evidence.js');
const { attachEvidenceManifest, verifyEvidenceManifest } = require('../dist/src/core/review-evidence-manifest.js');

const root = path.resolve(__dirname, '..');
const evidencePath = path.join(root, 'docs', 'evidence', 'q003-r3-real-acceptance.json');
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'q003-r3-acceptance-'));
const settingsTemp = fs.mkdtempSync(path.join(os.tmpdir(), 'q003-r3-acceptance-settings-'));
const key = 'q003-r3-local-manifest-key-2026';
fs.copyFileSync(path.join(process.env.APPDATA, 'Multi-AI Studio', 'studio', 'data', 'settings.json'), path.join(settingsTemp, 'settings.json'));
const settings = new SettingsCenter(settingsTemp);
const qwenSecret = settings.providerSecret('provider-qwen');
const gptSecret = settings.providerSecret('provider-openai');
if (!qwenSecret.apiKey || !gptSecret.apiKey) throw new Error('real provider keys unavailable');
const qwen = new QwenProvider({ apiKey: qwenSecret.apiKey, baseUrl: qwenSecret.provider.baseUrl || undefined, model: qwenSecret.provider.models.find((m) => m.enabled)?.modelId || 'qwen-max', timeoutMs: 180000 });
const gpt = new OpenAiGptProvider({ apiKey: gptSecret.apiKey, baseUrl: gptSecret.provider.baseUrl || undefined, model: gptSecret.provider.models.find((m) => m.enabled)?.modelId || 'gpt-6.2-sol', maxOutputTokens: 4096, timeoutMs: 180000 });
const policy = new CostPolicy(JSON.parse(fs.readFileSync(path.join(root, 'config', 'cost-policy.json'), 'utf8')));
const allCalls = [];
function record(provider, model, started, usage, extra = {}) {
  const input = Number(usage?.inputTokens || 0); const output = Number(usage?.outputTokens || 0); const cached = Number(usage?.cachedInputTokens || 0);
  allCalls.push({ provider, model, startedAt: new Date(started).toISOString(), durationMs: Date.now() - started, inputTokens: input, outputTokens: output, cachedInputTokens: cached, estimatedCostUsd: policy.estimateCost(provider, model, input, output, cached) ?? null, ...extra });
}
function git(cwd, args) { return execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', windowsHide: true }).trim(); }
function makeRepo(id, source, testSource) {
  const repo = path.join(temp, id);
  fs.mkdirSync(path.join(repo, 'src'), { recursive: true }); fs.mkdirSync(path.join(repo, 'tests'), { recursive: true });
  fs.writeFileSync(path.join(repo, 'src', 'math.js'), 'exports.add = (a,b) => a+b;\n');
  fs.writeFileSync(path.join(repo, 'tests', 'math.test.js'), "const test=require('node:test');const assert=require('node:assert/strict');const {add}=require('../src/math');test('add',()=>assert.equal(add(1,2),3));\n");
  git(repo, ['init', '-q', '-b', 'main']); git(repo, ['config', 'user.name', 'Q003-R3']); git(repo, ['config', 'user.email', 'q003r3@local']);
  git(repo, ['add', '-A']); git(repo, ['commit', '-qm', 'base']);
  fs.writeFileSync(path.join(repo, 'src', 'math.js'), source);
  fs.writeFileSync(path.join(repo, 'tests', 'math.test.js'), testSource);
  git(repo, ['add', '-A']); git(repo, ['commit', '-qm', 'feature']);
  return repo;
}
const correctSource = 'exports.add = (a,b) => a+b;\nexports.sub = (a,b) => a-b;\n';
const correctTest = "const test=require('node:test');const assert=require('node:assert/strict');const {add,sub}=require('../src/math');test('add',()=>assert.equal(add(1,2),3));test('sub',()=>assert.equal(sub(5,3),2));\n";
const defectSource = 'exports.add = (a,b) => a+b;\nexports.sub = (a,b) => a+b;\n';
const cases = [
  { id: 'correct', kind: 'correct', source: correctSource, test: correctTest },
  { id: 'defect', kind: 'defect', source: defectSource, test: correctTest },
  { id: 'insufficient', kind: 'insufficient', source: correctSource, test: correctTest },
  { id: 'na', kind: 'na', source: correctSource, test: correctTest },
];
const results = [];
const qwenCall = async (prompt) => {
  assertUtf8Prompt(prompt);
  const started = Date.now();
  try {
    const result = await qwen.chat([{ role: 'user', content: prompt }], { json: true, signal: AbortSignal.timeout(180000) });
    record('qwen', qwen.model, started, result.usage, { caseId: qwenCase, phase: 'independent' });
    return { text: String(result.content || ''), provider: 'qwen', model: qwen.model, usage: result.usage };
  } catch (error) {
    record('qwen', qwen.model, started, null, { caseId: qwenCase, phase: 'independent', error: String(error && error.message || error) });
    return { text: '', error: String(error && error.message || error), timedOut: true };
  }
};
let qwenCase = '';
const gptCall = async (prompt) => {
  assertUtf8Prompt(prompt);
  const started = Date.now();
  try {
    const result = await gpt.completeWithUsage('你是严格的总指挥复核者，只输出 JSON。', prompt, AbortSignal.timeout(180000));
    record('openai', gpt.model, started, result.usage, { caseId: gptCase, phase: 'independent' });
    return { text: String(result.content || ''), provider: 'openai', model: gpt.model, usage: result.usage };
  } catch (error) {
    record('openai', gpt.model, started, null, { caseId: gptCase, phase: 'independent', error: String(error && error.message || error) });
    return { text: '', error: String(error && error.message || error), timedOut: true };
  }
};
let gptCase = '';
(async () => {
  try {
    for (const entry of cases) {
      qwenCase = entry.id; gptCase = entry.id;
      const repo = makeRepo(entry.id, entry.source, entry.test);
      const packet = collectReviewEvidence({
        taskId: `task-${entry.id}`, repositoryId: `repo-${entry.id}`, reviewId: `review-${entry.id}`, repositoryPath: repo,
        requirement: '实现 add 与 sub，并提供自动化测试；不得修改正式版或正式用户数据。',
        acceptance: 'node --test tests/math.test.js',
        testCommand: { file: process.execPath, args: ['--test', 'tests/math.test.js'] },
        buildCommand: { file: process.execPath, args: ['-e', "console.log('build-ok')"] },
        baseRef: 'HEAD~1',
      });
      if (entry.kind === 'insufficient') {
        packet.evidence = packet.evidence.filter((record) => record.kind !== 'test_output');
        packet.testExitCode = null;
        packet.testOutput = '';
      }
      const context = { taskId: packet.taskId, repositoryId: packet.repositoryId, reviewId: packet.reviewId, gitHead: packet.commitHash, repositoryPath: packet.repositoryPath };
      const suggestions = suggestApplicability(packet, packet.requirement);
      const testEvidence = assessTestEvidence(packet);
      const manifest = attachEvidenceManifest(packet, key);
      const manifestVerification = verifyEvidenceManifest(packet, key);
      const dual = await runDualIndependentReviews(qwenCall, gptCall, { requirement: packet.requirement, packet, context, suggestions });
      const cross = await runCrossReview(async (prompt) => {
        assertUtf8Prompt(prompt);
        const started = Date.now();
        try {
          const result = await gpt.completeWithUsage('你是独立交叉复核员，只输出 JSON。', prompt, AbortSignal.timeout(180000));
          record('openai', gpt.model, started, result.usage, { caseId: entry.id, phase: 'cross' });
          return { text: String(result.content || ''), provider: 'openai', model: gpt.model, usage: result.usage };
        } catch (error) {
          record('openai', gpt.model, started, null, { caseId: entry.id, phase: 'cross', error: String(error && error.message || error) });
          return { text: '', error: String(error && error.message || error), timedOut: true };
        }
      }, { requirement: packet.requirement, packet, context, suggestions }, dual);
      const gate = evaluateProgrammaticGate({ packet, context, dual, crossReview: cross, suggestions, testExitCode: packet.testExitCode, testEvidence });
      results.push({
        id: entry.id, kind: entry.kind, repo, commitHash: packet.commitHash, manifest, manifestVerification,
        packet: { evidenceIds: packet.evidence.map((item) => item.evidenceId), testExitCode: packet.testExitCode, buildStatus: packet.buildStatus, collector: packet.collector },
        testEvidence, first: { status: dual.first.status, prompt: dual.first.prompt, raw: dual.first.raw, originalRaw: dual.first.originalRaw, repairPrompt: dual.first.repairPrompt, repairRaw: dual.first.repairRaw, repaired: dual.first.repaired, report: dual.first.report, validation: dual.first.validation, usage: dual.first.usage, error: dual.first.error, durationMs: dual.first.durationMs }, second: { status: dual.second.status, prompt: dual.second.prompt, raw: dual.second.raw, report: dual.second.report, validation: dual.second.validation, usage: dual.second.usage, error: dual.second.error, durationMs: dual.second.durationMs }, conflicts: dual.conflicts, cross, gate,
      });
      fs.writeFileSync(evidencePath, JSON.stringify({ at: new Date().toISOString(), realCalls: true, cases: results, calls: allCalls }, null, 2));
      console.log(JSON.stringify({ id: entry.id, testExitCode: packet.testExitCode, manifest: manifestVerification.valid, first: dual.first.status, second: dual.second.status, cross: cross.status, gate: gate.decision, reasons: gate.reasons }, null, 2));
    }
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
    fs.rmSync(settingsTemp, { recursive: true, force: true });
  }
})().catch((error) => { console.error(String(error && error.stack || error).replace(/sk-[A-Za-z0-9_-]+/g, 'sk-***')); process.exit(1); });
