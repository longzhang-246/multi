'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { StateStore } = require('../dist/src/core/store');
const { BudgetManager } = require('../dist/src/core/budget-manager');

const root = path.join(__dirname, '..');
const reportPath = path.join(root, 'docs', 'evidence', 'qwen-preflight-report.json');
const apiKey = process.env.DASHSCOPE_API_KEY || '';
const baseUrl = (process.env.QWEN_BASE_URL || 'https://dashscope.aliyuncs.com/compatible-mode/v1').replace(/\/+$/, '');
const model = process.env.QWEN_MODEL || 'qwen-max';
const environmentDetected = process.env.PREFLIGHT_ENVIRONMENT_DETECTED === 'true';
const supervisorReloaded = process.env.PREFLIGHT_SUPERVISOR_RELOADED === 'true';

function sanitize(value) {
  const text = typeof value === 'string' ? value : JSON.stringify(value);
  return apiKey ? text.split(apiKey).join('[REDACTED]') : text;
}

function budgetCheck() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mdc-qwen-preflight-'));
  try {
    const store = new StateStore(path.join(dir, 'data'));
    store.load();
    const manager = new BudgetManager(store, {
      enabled: true, dailyCalls: 100, dailyCostUsd: 5, maxCallsPerTask: 10, maxCostPerTask: 2,
    });
    manager.preflightCall({ provider: 'qwen', taskId: 'qwen-preflight' });
    const enforced = (() => {
      const second = new BudgetManager(store, {
        enabled: true, dailyCalls: 100, dailyCostUsd: 5, maxCallsPerTask: 0, maxCostPerTask: 0,
      });
      try {
        second.preflightCall({ provider: 'qwen', taskId: 'qwen-preflight' });
        return false;
      } catch { return true; }
    })();
    return { passed: true, enforced };
  } catch (error) {
    return { passed: false, enforced: false, error: sanitize(error.message) };
  } finally {
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
}

async function main() {
  const budget = budgetCheck();
  const report = {
    checkedAt: new Date().toISOString(),
    environmentDetected,
    supervisorReloaded,
    provider: { id: 'qwen', baseUrl, model, requestFormat: 'OpenAI compatible POST /chat/completions' },
    apiConnected: false,
    realModelResponse: false,
    usageAvailable: false,
    budgetPreflightPassed: budget.passed,
    budgetEnforced: budget.enforced,
    overallPassed: false,
    httpStatus: null,
    modelIdentity: null,
    content: null,
    usage: null,
    errorType: null,
    errorMessage: null,
    budgetError: budget.error || null,
  };
  if (!apiKey) {
    report.errorType = 'missing_api_key';
    report.errorMessage = 'DASHSCOPE_API_KEY is not present in this process environment';
  } else {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 30000);
    try {
      const response = await fetch(`${baseUrl}/chat/completions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${apiKey}` },
        body: JSON.stringify({
          model,
          messages: [{ role: 'user', content: 'Return exactly QWEN_PREFLIGHT_OK and nothing else.' }],
          temperature: 0,
          max_tokens: 32,
        }),
        signal: controller.signal,
      });
      report.httpStatus = response.status;
      const raw = await response.text();
      let parsed = null;
      try { parsed = JSON.parse(raw); } catch { /* ignore */ }
      if (!response.ok) {
        report.errorType = response.status === 401 || response.status === 403 ? 'auth' : response.status === 429 ? 'rate_limit' : 'http';
        report.errorMessage = sanitize(parsed?.error?.message || raw.slice(0, 500));
      } else {
        report.apiConnected = true;
        const content = parsed?.choices?.[0]?.message?.content || '';
        report.content = content;
        report.modelIdentity = parsed?.model || model;
        report.realModelResponse = content.includes('QWEN_PREFLIGHT_OK');
        const input = parsed?.usage?.prompt_tokens;
        const output = parsed?.usage?.completion_tokens;
        report.usageAvailable = typeof input === 'number' && typeof output === 'number';
        report.usage = report.usageAvailable ? { inputTokens: input, outputTokens: output, totalTokens: input + output } : null;
      }
    } catch (error) {
      report.errorType = error?.name === 'AbortError' ? 'timeout' : 'network';
      report.errorMessage = sanitize(error?.message || String(error));
    } finally {
      clearTimeout(timer);
    }
  }
  report.overallPassed = Boolean(
    report.environmentDetected && report.supervisorReloaded && report.apiConnected &&
    report.realModelResponse && report.usageAvailable && report.budgetPreflightPassed && report.budgetEnforced
  );
  report.finishedAt = new Date().toISOString();
  fs.mkdirSync(path.dirname(reportPath), { recursive: true });
  fs.writeFileSync(reportPath, JSON.stringify(report, null, 2), 'utf8');
  console.log(JSON.stringify(report, null, 2));
  process.exitCode = report.overallPassed ? 0 : 2;
}

main().catch((error) => {
  console.error(JSON.stringify({ overallPassed: false, error: sanitize(error.message) }));
  process.exit(1);
});
