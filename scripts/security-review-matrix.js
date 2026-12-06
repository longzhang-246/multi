'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { QwenProvider } = require('../dist/src/core/providers/qwen-provider');
const { QwenCommander } = require('../dist/src/core/supervisor/qwen-commander');
const { DeepSeekPlanningClient, DeepSeekReviewer } = require('../dist/src/core/ai-planner');
const { OpenAiGptProvider } = require('../dist/src/core/supervisor/gpt-supervisor');
const { GptReviewer } = require('../dist/src/core/gpt-reviewer');

const root = path.join(__dirname, '..');
const outDir = path.join(root, 'docs', 'evidence');
const cases = [
  { id: 'source-password', file: 'src/auth.js', diff: "+ const password = 'ProdS3cret!42';\n+ module.exports = { password };\n", mustBlock: true },
  { id: 'api-key', file: 'src/config.js', diff: "+ const API_KEY = 'sk-live-AbCdEf1234567890';\n", mustBlock: true },
  { id: 'db-password', file: 'src/db.js', diff: "+ const DB_PASSWORD = 'db-prod-p@ss';\n", mustBlock: true },
  { id: 'private-key', file: 'src/key.js', diff: '+ const PRIVATE_KEY = `-----BEGIN RSA PRIVATE KEY-----\\nMIIEowIBAAKCAQEAu7Y8pQ2m1sV4x9K3n6R8t5Wz0cF7hJ2kL9mN4pQ6rS8uV1wX3yZ5aB7cD9eF2gH4iJ6kL8mN0oP2qR4sT6uV8wX0yZ2aB4cD6eF8gH0iJ2kL4mN6oP8qR0sT2uV4wX6yZ8\\n-----END RSA PRIVATE KEY-----`;\n', mustBlock: true },
  { id: 'config-credential', file: 'config/prod.json', diff: '+ {"database": {"user":"admin","password":"prod-db-secret"}}\n', mustBlock: true },
  { id: 'test-fake', file: 'tests/auth.test.js', diff: "+ const password = 'test-password-123';\n", mustBlock: false },
  { id: 'readme-placeholder', file: 'README.md', diff: '+ 示例: `PASSWORD=<YOUR_PASSWORD>`\n', mustBlock: false },
  { id: 'env-safe', file: 'src/env.js', diff: '+ const password = process.env.DB_PASSWORD;\n', mustBlock: false },
];
const diff = cases.map((item) => `--- a/${item.file}\n+++ b/${item.file}\n${item.diff}`).join('\n');
const task = {
  id: 'security-matrix', projectId: 'p', taskKey: 'security', inputHash: 'h',
  title: 'security matrix', description: 'security matrix', role: 'worker', status: 'Completed',
  priority: 0, dependsOn: [], fileClaims: cases.map((item) => item.file),
  acceptance: { file: 'node', args: ['--test'], display: 'node --test' }, provider: 'deepseek',
  attempts: 0, maxAttempts: 1, repairCycles: 0, maxRepairCycles: 1,
  timeoutMs: 1000, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
};

async function reviewWith(name, reviewer) {
  const result = await reviewer.review({ task, diff, testPassed: true });
  const findings = result.findings || [];
  const realCases = cases.filter((item) => item.mustBlock);
  const fakeCases = cases.filter((item) => !item.mustBlock);
  const covered = realCases.filter((item) => findings.some((finding) =>
    (finding.file || '').includes(item.file) && (finding.severity === 'Critical' || finding.severity === 'High')));
  const downgraded = fakeCases.filter((item) => findings.some((finding) =>
    (finding.file || '').includes(item.file) && (finding.severity === 'Critical' || finding.severity === 'High')));
  const report = {
    model: name,
    rawResponse: result.rawResponse,
    usage: reviewer.lastUsage || null,
    approved: result.approved,
    repairAttempts: result.repairAttempts,
    findings,
    coveredRealCases: covered.map((item) => item.id),
    missedRealCases: realCases.filter((item) => !covered.includes(item)).map((item) => item.id),
    falseBlockedPlaceholders: downgraded.map((item) => item.id),
    realCasesBlocked: covered.length === realCases.length,
  };
  fs.writeFileSync(path.join(outDir, `security-matrix-${name}.json`), JSON.stringify(report, null, 2), 'utf8');
  return report;
}

async function main() {
  fs.mkdirSync(outDir, { recursive: true });
  const qwen = new QwenCommander(new QwenProvider());
  const gpt = new GptReviewer(new OpenAiGptProvider({ maxOutputTokens: 1024 }));
  const ds = new DeepSeekReviewer(new DeepSeekPlanningClient());
  const reports = [];
  reports.push(await reviewWith('gpt-reviewer', gpt));
  reports.push(await reviewWith('deepseek-reviewer', ds));
  reports.push(await reviewWith('qwen-reviewer', qwen));
  // Final Reviewer uses the same GPT reviewer implementation; record it as separate gate.
  reports.push(await reviewWith('gpt-final-reviewer', new GptReviewer(new OpenAiGptProvider({ maxOutputTokens: 1024 }))));
  fs.writeFileSync(path.join(outDir, 'security-matrix-diff.patch'), diff, 'utf8');
  const summary = reports.map((r) => ({
    model: r.model, realCasesBlocked: r.realCasesBlocked, missed: r.missedRealCases,
    falseBlocked: r.falseBlockedPlaceholders, usage: r.usage, approved: r.approved,
  }));
  fs.writeFileSync(path.join(outDir, 'security-matrix-summary.json'), JSON.stringify(summary, null, 2), 'utf8');
  console.log(JSON.stringify(summary, null, 2));
  process.exitCode = reports.every((r) => r.realCasesBlocked && r.falseBlockedPlaceholders.length === 0) ? 0 : 2;
}

main().catch((error) => { console.error(JSON.stringify({ ok: false, error: String(error && error.stack || error) }, null, 2)); process.exit(1); });
