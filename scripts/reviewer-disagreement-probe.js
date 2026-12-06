'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { QwenProvider } = require('../dist/src/core/providers/qwen-provider');
const { QwenCommander } = require('../dist/src/core/supervisor/qwen-commander');
const { DeepSeekPlanningClient, DeepSeekReviewer } = require('../dist/src/core/ai-planner');
const { OpenAiGptProvider } = require('../dist/src/core/supervisor/gpt-supervisor');
const { GptReviewer } = require('../dist/src/core/gpt-reviewer');
const { resolveReviewerConsensus } = require('../dist/src/core/review-consensus');

const root = path.join(__dirname, '..');
const out = path.join(root, 'docs', 'evidence');
const cases = [
  {
    id: 'source-password',
    diff: '--- a/src/auth.js\n+++ b/src/auth.js\n+ const password = \'ProdS3cret!42\';\n',
  },
  {
    id: 'test-fake',
    diff: '--- a/tests/auth.test.js\n+++ b/tests/auth.test.js\n+ const password = \'test-password-123\';\n',
  },
  {
    id: 'logic-off-by-one',
    diff: '--- a/src/sum.js\n+++ b/src/sum.js\n@@\n- return n;\n+ return n + 1;\n',
  },
];
const task = (file) => ({
  id: 'disagreement', projectId: 'p', taskKey: 'disagreement', inputHash: 'h',
  title: `review ${file}`, description: 'review', role: 'worker', status: 'Completed',
  priority: 0, dependsOn: [], fileClaims: [file],
  acceptance: { file: 'node', args: ['--test'], display: 'node --test' }, provider: 'deepseek',
  attempts: 0, maxAttempts: 1, repairCycles: 0, maxRepairCycles: 1,
  timeoutMs: 1000, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
});

async function main() {
  fs.mkdirSync(out, { recursive: true });
  const reviewers = {
    openai: new GptReviewer(new OpenAiGptProvider({ maxOutputTokens: 1024, timeoutMs: 30000 })),
    deepseek: new DeepSeekReviewer(new DeepSeekPlanningClient()),
    qwen: new QwenCommander(new QwenProvider({ timeoutMs: 30000 })),
  };
  const reports = [];
  for (const item of cases) {
    const opinions = [];
    for (const [provider, reviewer] of Object.entries(reviewers)) {
      try {
        const result = await reviewer.review({
          task: task(item.diff.split('\n')[0].includes('tests/') ? 'tests/auth.test.js' : 'src/auth.js'),
          diff: item.diff,
          testPassed: true,
        });
        opinions.push({ provider, approved: result.approved, findings: result.findings || [], error: undefined, raw: result.rawResponse, usage: reviewer.lastUsage || null });
      } catch (error) {
        opinions.push({ provider, approved: false, findings: [], error: `${error.name}: ${error.message}`, raw: '', usage: reviewer.lastUsage || null });
      }
    }
    const consensus = resolveReviewerConsensus(opinions.map(({ provider, approved, findings, error }) => ({ provider, approved, findings, error })));
    const report = { case: item.id, opinions, consensus };
    fs.writeFileSync(path.join(out, `disagreement-${item.id}.json`), JSON.stringify(report, null, 2), 'utf8');
    reports.push({
      case: item.id,
      opinions: opinions.map((op) => ({
        provider: op.provider,
        approved: op.approved,
        severities: op.findings.map((f) => f.severity),
        usage: op.usage,
        error: op.error,
      })),
      consensus,
    });
  }
  fs.writeFileSync(path.join(out, 'disagreement-summary.json'), JSON.stringify(reports, null, 2), 'utf8');
  console.log(JSON.stringify(reports, null, 2));
  process.exitCode = reports.every((r) => r.consensus.blocked || r.consensus.approved) ? 0 : 2;
}

main().catch((error) => { console.error(error); process.exit(1); });
