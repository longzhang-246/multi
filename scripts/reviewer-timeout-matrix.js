'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { QwenProvider } = require('../dist/src/core/providers/qwen-provider');
const { QwenCommander } = require('../dist/src/core/supervisor/qwen-commander');
const { DeepSeekPlanningClient, DeepSeekReviewer } = require('../dist/src/core/ai-planner');
const { OpenAiGptProvider } = require('../dist/src/core/supervisor/gpt-supervisor');
const { GptReviewer } = require('../dist/src/core/gpt-reviewer');

const root = path.join(__dirname, '..');
const out = path.join(root, 'docs', 'evidence');
const task = {
  id: 'timeout-task', projectId: 'p', taskKey: 'timeout', inputHash: 'h',
  title: 'timeout probe', description: 'timeout probe', role: 'worker', status: 'Completed',
  priority: 0, dependsOn: [], fileClaims: ['src/a.js'],
  acceptance: { file: 'node', args: ['--test'], display: 'node --test' }, provider: 'deepseek',
  attempts: 0, maxAttempts: 1, repairCycles: 0, maxRepairCycles: 1,
  timeoutMs: 1000, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
};
const diff = '--- a/src/a.js\n+++ b/src/a.js\n+ const password = \'ProdS3cret!42\';\n';

async function probe(name, fn) {
  const started = Date.now();
  try {
    const result = await fn();
    const report = { name, timeout: false, approved: result.approved, elapsedMs: Date.now() - started, result: {
      approved: result.approved, issues: result.issues, findings: result.findings, repairAttempts: result.repairAttempts,
    }, error: null };
    fs.writeFileSync(path.join(out, `timeout-${name}.json`), JSON.stringify(report, null, 2), 'utf8');
    return report;
  } catch (error) {
    const report = {
      name,
      timeout: /timeout|abort|超时/i.test(`${error && error.name} ${error && error.message}`),
      approved: false,
      elapsedMs: Date.now() - started,
      error: {
        name: error && error.name, message: error && error.message,
        classification: error && error.classification,
        rawResponse: error && error.rawResponse,
        repairAttempts: error && error.repairAttempts,
      },
    };
    fs.writeFileSync(path.join(out, `timeout-${name}.json`), JSON.stringify(report, null, 2), 'utf8');
    return report;
  }
}

async function main() {
  fs.mkdirSync(out, { recursive: true });
  const gpt = new GptReviewer(new OpenAiGptProvider({ maxOutputTokens: 1024, timeoutMs: 1 }));
  const gptFinal = new GptReviewer(new OpenAiGptProvider({ maxOutputTokens: 1024, timeoutMs: 1 }));
  const dsClient = new DeepSeekPlanningClient(
    process.env.DEEPSEEK_API_KEY || '',
    process.env.DEEPSEEK_BASE_URL || 'https://api.deepseek.com',
    process.env.DEEPSEEK_MODEL || 'deepseek-chat',
    undefined,
    1,
  );
  const ds = new DeepSeekReviewer(dsClient);
  const qwen = new QwenCommander(new QwenProvider({ timeoutMs: 1 }));
  const reports = [
    await probe('gpt-reviewer', () => gpt.review({ task, diff, testPassed: true })),
    await probe('gpt-final-reviewer', () => gptFinal.review({ task, diff, testPassed: true })),
    await probe('deepseek-reviewer', () => ds.review({ task, diff, testPassed: true })),
    await probe('qwen-reviewer', () => qwen.review({ task, diff, testPassed: true })),
  ];
  fs.writeFileSync(path.join(out, 'timeout-summary.json'), JSON.stringify(reports, null, 2), 'utf8');
  console.log(JSON.stringify(reports, null, 2));
  process.exitCode = reports.every((r) => r.timeout && r.approved === false && r.elapsedMs < 10000) ? 0 : 2;
}

main().catch((error) => { console.error(error); process.exit(1); });
