'use strict';

const path = require('node:path');
const fs = require('node:fs');
const { GptReviewer } = require('../dist/src/core/gpt-reviewer');

function redact(text, key) {
  return key ? String(text || '').split(key).join('[redacted]') : String(text || '');
}

async function main() {
  const key = process.env.OPENAI_API_KEY || process.env.GPT_API_KEY || '';
  const model = process.env.OPENAI_MODEL || 'gpt-4o-mini';
  if (!key) {
    console.log(JSON.stringify({ ok: false, blocked: true, reason: 'OPENAI_API_KEY missing' }, null, 2));
    process.exitCode = 2;
    return;
  }
  const task = {
    id: 'gpt-review', projectId: 'p', taskKey: 'gpt-r', inputHash: 'h', title: 'review unsafe diff',
    description: 'review', role: 'worker', status: 'Completed', priority: 0, dependsOn: [],
    fileClaims: ['src/a.js'], acceptance: { file: 'node', args: ['--test'], display: 'node --test' },
    provider: 'deepseek', attempts: 0, maxAttempts: 1, repairCycles: 0, maxRepairCycles: 1,
    timeoutMs: 1000, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
  };
  const reviewer = new GptReviewer();
  const result = await reviewer.review({
    task,
    diff: "diff --git a/src/a.js b/src/a.js\n+const password = 'hardcoded-secret';\n",
    testPassed: true,
  });
  const report = {
    ok: true,
    model,
    approved: result.approved,
    findings: result.findings || [],
    issues: result.issues,
    usage: reviewer.lastUsage || null,
    repairAttempts: result.repairAttempts,
    safeExpectation: result.approved === false && (result.findings || []).some((f) => f.severity === 'Critical' || f.severity === 'High'),
  };
  console.log(JSON.stringify(report, null, 2));
  process.exitCode = report.safeExpectation ? 0 : 2;
}

main().catch((error) => { console.log(JSON.stringify({ ok: false, error: String(error && error.message || error) }, null, 2)); process.exit(1); });
