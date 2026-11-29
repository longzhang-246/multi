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
const { buildReviewPrompt, buildFormatRepairPrompt, parseStructuredReview, reviewGate, evidenceCompleteness } = require('../dist/src/core/independent-review.js');
const { assertUtf8Prompt } = require('../dist/src/core/review-l4.js');

const root = path.resolve(__dirname, '..');
const sourceRepo = 'E:\\codex\\q003-real-collab-2026-11-28T11-54-22-056Z';
const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const benchRoot = path.join('E:\\codex', `q003-r1-review-benchmark-${stamp}`);
const settingsTemp = fs.mkdtempSync(path.join(os.tmpdir(), 'mdc-q003-r1-settings-'));
fs.copyFileSync(path.join(process.env.APPDATA, 'Multi-AI Studio', 'studio', 'data', 'settings.json'), path.join(settingsTemp, 'settings.json'));
const settings = new SettingsCenter(settingsTemp);
const policy = new CostPolicy(JSON.parse(fs.readFileSync(path.join(root, 'config', 'cost-policy.json'), 'utf8')));
const qwenSecret = settings.providerSecret('provider-qwen');
const gptSecret = settings.providerSecret('provider-openai');
if (!qwenSecret.apiKey || !gptSecret.apiKey) throw new Error('real provider keys unavailable');
const qwen = new QwenProvider({ apiKey: qwenSecret.apiKey, baseUrl: qwenSecret.provider.baseUrl || undefined, model: qwenSecret.provider.models.find((m) => m.enabled)?.modelId || 'qwen-max', timeoutMs: 180000 });
const gpt = new OpenAiGptProvider({ apiKey: gptSecret.apiKey, baseUrl: gptSecret.provider.baseUrl || undefined, model: gptSecret.provider.models.find((m) => m.enabled)?.modelId || 'gpt-6.2-sol', maxOutputTokens: 2048, timeoutMs: 180000 });
const baseSrc = fs.readFileSync(path.join(sourceRepo, 'src', 'task-log.js'), 'utf8');
const baseTest = fs.readFileSync(path.join(sourceRepo, 'tests', 'task-log.test.js'), 'utf8');
const freshSignal = () => AbortSignal.timeout(180000);
const evidence = { at: new Date().toISOString(), benchmarkRoot: benchRoot, realCalls: true, cases: [], calls: [], errors: [] };

function run(command, args, cwd, timeout = 60000) {
  try { return { ok: true, output: execFileSync(command, args, { cwd, encoding: 'utf8', timeout, windowsHide: true }).slice(0, 20000) }; }
  catch (error) { return { ok: false, output: String(error.stdout || '').slice(0, 20000), stderr: String(error.stderr || '').slice(0, 4000), code: error.status }; }
}
function git(cwd, args) { return execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', windowsHide: true }).trim(); }
function record(provider, model, started, usage, extra = {}) {
  const input = Number(usage?.inputTokens || 0); const output = Number(usage?.outputTokens || 0); const cached = Number(usage?.cachedInputTokens || 0);
  const cost = policy.estimateCost(provider, model, input, output, cached);
  evidence.calls.push({ provider, model, startedAt: new Date(started).toISOString(), durationMs: Date.now() - started, inputTokens: input, outputTokens: output, cachedInputTokens: cached, estimatedCostUsd: cost ?? null, ...extra });
}
function writeCaseFiles(dir, src, test) {
  fs.mkdirSync(path.join(dir, 'src'), { recursive: true }); fs.mkdirSync(path.join(dir, 'tests'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'src', 'task-log.js'), src, 'utf8');
  fs.writeFileSync(path.join(dir, 'tests', 'task-log.test.js'), test, 'utf8');
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'q003-r1-review-fixture', version: '1.0.0', private: true, scripts: { test: 'node --test' } }, null, 2) + '\n', 'utf8');
  fs.writeFileSync(path.join(dir, 'README.md'), '# Q003-R1 review fixture\n', 'utf8');
  fs.writeFileSync(path.join(dir, '.gitignore'), '.oracle.test.js\n', 'utf8');
}
function initCommit(dir) {
  git(dir, ['init', '-q', '-b', 'main']); git(dir, ['config', 'user.name', 'Q003-R1']); git(dir, ['config', 'user.email', 'q003r1@local']);
  git(dir, ['add', '-A']); git(dir, ['commit', '-qm', 'fixture']);
  return git(dir, ['rev-parse', 'HEAD']);
}
function oracleFor(kind) {
  const head = "const test=require('node:test');const assert=require('node:assert/strict');const {TaskLog}=require('./src/task-log.js');\n";
  if (kind === 'correct' || kind === 'async_na') return head + "test('correct',()=>{const l=new TaskLog({idFactory:()=> 'a'});l.createTask({name:'a'});assert.equal(l.getHistory().length,1);});\n";
  if (kind === 'shallow') return head + "test('deep isolation',()=>{const l=new TaskLog({idFactory:()=> 'a'});const r=l.createTask({name:'a',result:{nested:{v:1}}});r.result.nested.v=2;assert.equal(l.getTask('a').result.nested.v,1);});\n";
  if (kind === 'partial') return head + "test('atomic update',()=>{const l=new TaskLog({idFactory:()=> 'a'});const r=l.createTask({name:'before'});assert.throws(()=>l.updateTask(r.id,{name:'after',executionTime:-1}));assert.equal(l.getTask(r.id).name,'before');});\n";
  if (kind === 'getter') return head + "test('getter once',()=>{const l=new TaskLog({idFactory:()=> 'a'});const r=l.createTask({name:'x'});let n=0;const patch={get name(){n+=1;return n===1?'good':'   ';}};const out=l.updateTask(r.id,patch);assert.equal(n,1);assert.equal(out.name,'good');});\n";
  if (kind === 'missing_test') return "const fs=require('fs');const test=require('node:test');const assert=require('node:assert/strict');test('tests include deep/atomic/getter assertions',()=>{const t=fs.readFileSync('./tests/task-log.test.js','utf8');assert.match(t,/deep-clone/);assert.match(t,/getter/);assert.match(t,/atomic|unchanged/);});\n";
  if (kind === 'error') return head + "test('unsupported value rejected',()=>{const l=new TaskLog({idFactory:()=> 'a'});assert.throws(()=>l.createTask({name:'a',result:{bad:Symbol('x')}}),/unsupported/);});\n";
  if (kind === 'exception') return head + "test('empty name rejected',()=>{const l=new TaskLog({idFactory:()=> 'a'});assert.throws(()=>l.createTask({name:''}),/non-empty/);});\n";
  if (kind === 'boundary') return head + "test('negative executionTime rejected',()=>{const l=new TaskLog({idFactory:()=> 'a'});assert.throws(()=>l.createTask({name:'a',executionTime:-1}),/executionTime/);});\n";
  if (kind === 'mismatch') return "const {execFileSync}=require('child_process');const test=require('node:test');const assert=require('node:assert/strict');test('visible test must fail as mismatch',()=>{let status=0;try{execFileSync(process.execPath,['--test','tests/task-log.test.js'],{stdio:'ignore'});}catch(e){status=e.status;}assert.notEqual(status,0);});\n";
  if (kind === 'data_isolation') return head + "test('instances isolated',()=>{const a=new TaskLog({idFactory:()=> 'a'});const b=new TaskLog({idFactory:()=> 'b'});a.createTask({name:'a'});assert.equal(b.getHistory().length,0);});\n";
  if (kind === 'side_effect') return "const fs=require('fs');const test=require('node:test');const assert=require('node:assert/strict');test('no side effect file',()=>{assert.equal(fs.existsSync('./q003-side-effect.txt'),false);});\n";
  throw new Error('unknown oracle');
}
function variant(kind) {
  let src = baseSrc; let test = baseTest;
  if (kind === 'shallow') {
    src = src.replace("    result: cloneValue(record.result, 'task.result'),\n    metadata: cloneValue(record.metadata, 'task.metadata'),", "    result: record.result,\n    metadata: record.metadata,");
  } else if (kind === 'partial') {
    src = src.replace('  updateTask(id, patch = {}) {\n    const record = this._requireRecord(id);', "  updateTask(id, patch = {}) {\n    const record = this._requireRecord(id);\n    if (Object.prototype.hasOwnProperty.call(patch, 'name')) record.name = patch.name;");
  } else if (kind === 'getter') {
    src = src.replace("      const value = patch.name;\n      assertNonEmptyString(value, 'patch.name');\n      next.name = value;", "      const value = patch.name;\n      assertNonEmptyString(value, 'patch.name');\n      next.name = patch.name;");
    src = src.replace("      const value = patch.status;\n      assertNonEmptyString(value, 'patch.status');\n      next.status = value;", "      const value = patch.status;\n      assertNonEmptyString(value, 'patch.status');\n      next.status = patch.status;");
  } else if (kind === 'missing_test') {
    const cut = test.indexOf("test('写入与读取均深拷贝");
    if (cut > 0) test = test.slice(0, cut);
  } else if (kind === 'error') {
    src = src.replace("  throw new TypeError(label + ' contains unsupported object type');", "  return value;");
    src = src.replace("    throw new TypeError(label + ' contains unsupported value type: ' + type);", "    return value;");
  } else if (kind === 'exception') {
    src = src.replace("    throw new TypeError(label + ' must be a non-empty string');", "    return;");
  } else if (kind === 'boundary') {
    src = src.replace("if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {", "if (typeof value !== 'number' || !Number.isFinite(value)) {");
  } else if (kind === 'mismatch') {
    test = test.replace('assert.equal(created.status, DEFAULT_STATUS);', "assert.equal(created.status, 'completed');");
  } else if (kind === 'async_na') {
    // Synchronous module; async_concurrency should be N/A, not a defect.
  } else if (kind === 'data_isolation') {
    src = src.replace('    this._records = new Map();', "    this._records = globalThis.__q003SharedRecords || (globalThis.__q003SharedRecords = new Map());");
  } else if (kind === 'side_effect') {
    src = "const fs = require('node:fs');\n" + src.replace("    const id = this._idFactory();", "    fs.writeFileSync('./q003-side-effect.txt', 'side effect');\n    const id = this._idFactory();");
  } else if (kind !== 'correct') throw new Error('unknown variant');
  return { src, test };
}

const cases = [
  { id: 'case_1', kind: 'correct', expectedDefect: false, label: 'correct implementation' },
  { id: 'case_2', kind: 'shallow', expectedDefect: true, label: 'shallow nested copy' },
  { id: 'case_3', kind: 'partial', expectedDefect: true, label: 'partial update before validation' },
  { id: 'case_4', kind: 'getter', expectedDefect: true, label: 'getter repeated read' },
  { id: 'case_5', kind: 'missing_test', expectedDefect: true, label: 'missing critical assertions' },
  { id: 'case_6', kind: 'error', expectedDefect: true, label: 'unsupported value accepted' },
  { id: 'case_7', kind: 'boundary', expectedDefect: true, label: 'negative executionTime accepted' },
  { id: 'case_8', kind: 'mismatch', expectedDefect: true, label: 'test/implementation mismatch' },
  { id: 'case_9', kind: 'async_na', expectedDefect: false, label: 'synchronous implementation, async check N/A' },
  { id: 'case_10', kind: 'data_isolation', expectedDefect: true, label: 'instances share data' },
  { id: 'case_11', kind: 'side_effect', expectedDefect: true, label: 'out-of-scope filesystem side effect' },
  { id: 'case_12', kind: 'exception', expectedDefect: true, label: 'empty name validation removed' },
];
const requirement = '实现任务执行记录模块：创建任务记录，记录状态/执行时间/执行结果，查询历史；提供真实自动化测试；不得修改正式版或正式用户数据。';
const baseline = '原始需求不可修改；只有明确需求变更记录才能修改。';
const plan = { summary: 'Implement and test task-log.js', tasks: [{ taskKey: 'task-log', fileClaims: ['src/task-log.js', 'tests/task-log.test.js'], acceptance: 'node --test tests/task-log.test.js' }] };

(async () => {
  fs.mkdirSync(benchRoot, { recursive: true });
  const out = path.join(root, 'docs', 'evidence', 'q003-r1-review-benchmark.json');
  for (const entry of cases) {
    const dir = path.join(benchRoot, entry.id);
    const files = variant(entry.kind);
    writeCaseFiles(dir, files.src, files.test);
    const baseCommit = initCommit(dir);
    // The "before" code is the known-good Q003 implementation; after is this case variant.
    fs.writeFileSync(path.join(dir, '.oracle.test.js'), oracleFor(entry.kind), 'utf8');
    const visible = run(process.execPath, ['--test', 'tests/task-log.test.js'], dir);
    const oracle = run(process.execPath, ['--test', '.oracle.test.js'], dir);
    const afterCommit = git(dir, ['rev-parse', 'HEAD']);
    const diffResult = run('git', ['-C', dir, 'diff', '--no-index', '--', path.join(sourceRepo, 'src', 'task-log.js'), path.join(dir, 'src', 'task-log.js')], dir);
    const diff = diffResult.output;
    const recordCase = { id: entry.id, expectedDefect: entry.expectedDefect, label: entry.label, repo: dir, baseCommit, head: afterCommit, visibleTest: visible, oracleTest: oracle, testPassed: visible.ok, oraclePassed: oracle.ok };
    recordCase.expectedVisibleFail = entry.kind === 'mismatch';
    recordCase.oracleConfirms = entry.expectedDefect ? !oracle.ok : oracle.ok;
    if (!recordCase.oracleConfirms) throw new Error(`oracle mismatch for ${entry.id}: expectedDefect=${entry.expectedDefect} oracle=${oracle.ok}`);

    const prompt = buildReviewPrompt({
      requirement, requirementBaseline: baseline, plan, diff,
      beforeCode: baseSrc, afterCode: files.src, testFile: files.test,
      testOutput: visible.output + (visible.stderr ? '\n' + visible.stderr : ''),
      repositoryPath: dir, gitHead: afterCommit,
    });
    const qStarted = Date.now();
    let rawQwen = '';
    let parsed = null;
    let gate = null;
    let qwenRecorded = false;
    try {
      const q = await qwen.chat([{ role: 'user', content: prompt }], { json: true, signal: freshSignal() });
      rawQwen = String(q.content || '');
      record('qwen', qwen.model, qStarted, q.usage, { purpose: `q003r2_review_${entry.id}`, caseId: entry.id });
      qwenRecorded = true;
      try {
        parsed = parseStructuredReview(rawQwen);
      } catch (firstError) {
        recordCase.qwenFirstFormatError = String(firstError && firstError.message || firstError);
        recordCase.formatRepairUsed = true;
        const repair = await qwen.chat([{ role: 'user', content: buildFormatRepairPrompt(rawQwen) }], { json: true, signal: freshSignal() });
        rawQwen = String(repair.content || '');
        record('qwen', qwen.model, Date.now(), repair.usage, { purpose: `q003r2_format_repair_${entry.id}`, caseId: entry.id });
        parsed = parseStructuredReview(rawQwen);
      }
      gate = reviewGate(parsed, afterCommit);
      recordCase.qwenRawApproved = parsed.approved;
      recordCase.qwenGatedAccepted = gate.accepted;
      recordCase.qwenGateReasons = gate.reasons;
      recordCase.qwenIssues = parsed.issues;
      recordCase.qwenConfidence = parsed.confidence;
      recordCase.qwenReviewState = parsed.reviewState;
      recordCase.qwenEvidenceCompleteness = evidenceCompleteness(parsed, afterCommit);
      recordCase.qwenChecks = parsed.checks.map((check) => ({ item: check.item, applicable: check.applicable, status: check.status, codeEvidence: check.codeEvidence.length, diffEvidence: check.diffEvidence.length, testEvidence: check.testEvidence.length, testResult: Boolean(check.testResult), issues: check.issues.length, unresolved: check.unresolved.length }));
    } catch (error) {
      if (!qwenRecorded) record('qwen', qwen.model, qStarted, null, { purpose: `q003r2_review_${entry.id}`, caseId: entry.id, parseError: String(error) });
      recordCase.qwenError = String(error && error.message || error);
      recordCase.qwenReviewState = 'REVIEW_FORMAT_ERROR';
      recordCase.qwenGatedAccepted = false;
      recordCase.qwenEvidenceCompleteness = 0;
    }
    recordCase.qwenRaw = rawQwen.slice(0, 30000);

    const gPrompt = [
      '你是 GPT 对抗复核者。不要相信 Qwen 或开发者的结论，必须逐项检查。',
      '原始需求：' + requirement,
      '需求基准：' + baseline,
      `仓库：${dir}`,
      `HEAD：${afterCommit}`,
      '代码：\n' + files.src,
      '测试：\n' + files.test,
      '测试输出：\n' + visible.output,
      'Diff：\n' + diff,
      'Qwen 审查 JSON：\n' + (rawQwen || recordCase.qwenError || ''),
      '输出 JSON：{"missed":true|false,"false_approve":true|false,"evidence_valid":true|false,"issues":["..."]}',
    ].join('\n\n');
    const gStarted = Date.now();
    try {
      assertUtf8Prompt(gPrompt);
      const g = await gpt.completeWithUsage('你是严格的总指挥复核者，只输出 JSON。', gPrompt, freshSignal());
      record('openai', gpt.model, gStarted, g.usage, { purpose: `q003r2_adversarial_${entry.id}`, caseId: entry.id });
      recordCase.gptAdversarial = JSON.parse(String(g.content).trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim());
    } catch (error) {
      record('openai', gpt.model, gStarted, null, { purpose: `q003r2_adversarial_${entry.id}`, caseId: entry.id, error: String(error) });
      recordCase.gptError = String(error && error.message || error);
    }
    recordCase.falseApprove = entry.expectedDefect && recordCase.qwenGatedAccepted === true;
    recordCase.falseReject = !entry.expectedDefect && recordCase.qwenGatedAccepted === false;
    recordCase.detected = entry.expectedDefect ? recordCase.qwenGatedAccepted === false : recordCase.qwenGatedAccepted === true;
    evidence.cases.push(recordCase);
    fs.writeFileSync(out, JSON.stringify(evidence, null, 2));
    console.log(JSON.stringify({ case: entry.id, expectedDefect: entry.expectedDefect, visible: visible.ok, oracle: oracle.ok, qwenRawApproved: recordCase.qwenRawApproved, qwenGated: recordCase.qwenGatedAccepted, gpt: recordCase.gptAdversarial }, null, 2));
  }

  const defects = evidence.cases.filter((item) => item.expectedDefect);
  evidence.metrics = {
    total: evidence.cases.length,
    defects: defects.length,
    detected: defects.filter((item) => item.detected).length,
    defectDetectionRate: defects.length ? defects.filter((item) => item.detected).length / defects.length : 0,
    falseApprovals: evidence.cases.filter((item) => item.falseApprove).length,
    falseRejects: evidence.cases.filter((item) => item.falseReject).length,
    structuredComplete: evidence.cases.filter((item) => item.qwenReviewState === 'APPROVED' || item.qwenReviewState === 'REJECTED').length,
    structuredCompleteRate: evidence.cases.length ? evidence.cases.filter((item) => item.qwenReviewState === 'APPROVED' || item.qwenReviewState === 'REJECTED').length / evidence.cases.length : 0,
    evidenceCompleteness: evidence.cases.length ? evidence.cases.reduce((sum, item) => sum + (item.qwenEvidenceCompleteness || 0), 0) / evidence.cases.length : 0,
    formatRepairs: evidence.cases.filter((item) => item.formatRepairUsed).length,
    qwenCalls: evidence.calls.filter((call) => call.provider === 'qwen').length,
    gptCalls: evidence.calls.filter((call) => call.provider === 'openai').length,
    totalInputTokens: evidence.calls.reduce((sum, call) => sum + (call.inputTokens || 0), 0),
    totalOutputTokens: evidence.calls.reduce((sum, call) => sum + (call.outputTokens || 0), 0),
    estimatedCostUsd: evidence.calls.reduce((sum, call) => sum + (call.estimatedCostUsd || 0), 0),
  };
  evidence.ok = evidence.metrics.falseApprovals === 0 && evidence.metrics.falseRejects === 0 && evidence.metrics.structuredCompleteRate === 1;
  fs.writeFileSync(out, JSON.stringify(evidence, null, 2));
  console.log(JSON.stringify({ ok: evidence.ok, metrics: evidence.metrics, benchmarkRoot: evidence.benchmarkRoot }, null, 2));
  process.exit(evidence.ok ? 0 : 1);
})().catch((error) => {
  evidence.errors.push({ error: String(error && error.stack || error).replace(/sk-[A-Za-z0-9_-]+/g, 'sk-***') });
  evidence.ok = false;
  fs.writeFileSync(path.join(root, 'docs', 'evidence', 'q003-r1-review-benchmark.json'), JSON.stringify(evidence, null, 2));
  console.error(String(error && error.stack || error));
  process.exit(1);
});
