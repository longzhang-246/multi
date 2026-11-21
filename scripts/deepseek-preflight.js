'use strict';

/**
 * 最小真实 DeepSeek 预检。
 * 只从进程环境读取 Key；不打印、不写报告、不写 Git。
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { StateStore } = require('../dist/src/core/store');
const { BudgetManager } = require('../dist/src/core/budget-manager');

const root = path.join(__dirname, '..');
const reportPath = path.join(root, 'docs', 'evidence', 'deepseek-preflight-report.json');
const apiKey = process.env.DEEPSEEK_API_KEY || '';
const baseUrl = (process.env.DEEPSEEK_BASE_URL || 'https://api.deepseek.com').replace(/\/+$/, '');
const model = process.env.DEEPSEEK_MODEL || 'deepseek-chat';
const environmentDetected = process.env.PREFLIGHT_ENVIRONMENT_DETECTED === 'true';
const supervisorReloaded = process.env.PREFLIGHT_SUPERVISOR_RELOADED === 'true';
const startedAt = new Date().toISOString();

function sanitize(value) {
  const text = typeof value === 'string' ? value : JSON.stringify(value);
  return apiKey ? text.split(apiKey).join('[REDACTED]') : text;
}

function budgetCheck() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mdc-deepseek-preflight-'));
  try {
    const store = new StateStore(path.join(dir, 'data'));
    store.load();
    const manager = new BudgetManager(store, {
      enabled: true,
      dailyCalls: 100,
      dailyCostUsd: 5,
      maxCallsPerTask: 10,
      maxCostPerTask: 2,
    });
    manager.preflightCall({ provider: 'deepseek', taskId: 'deepseek-preflight' });
    const enforced = (() => {
      const second = new BudgetManager(store, {
        enabled: true,
        dailyCalls: 100,
        dailyCostUsd: 5,
        maxCallsPerTask: 0,
        maxCostPerTask: 0,
      });
      try {
        second.preflightCall({ provider: 'deepseek', taskId: 'deepseek-preflight' });
        return false;
      } catch {
        return true;
      }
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
    checkedAt: startedAt,
    environmentDetected,
    supervisorReloaded,
    provider: {
      baseUrl,
      model,
      requestFormat: 'POST /chat/completions, Bearer auth, JSON body, no streaming',
    },
    apiConnected: false,
    realModelResponse: false,
    usageAvailable: false,
    budgetPreflightPassed: budget.passed,
    budgetEnforced: budget.enforced,
    overallPassed: false,
    httpStatus: null,
    errorType: null,
    errorMessage: null,
    usage: null,
    content: null,
    budgetError: budget.error || null,
  };

  if (!apiKey) {
    report.errorType = 'missing_api_key';
    report.errorMessage = 'DEEPSEEK_API_KEY is not present in this process environment';
  } else {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 30000);
    try {
      const prompt = 'Return exactly this JSON and nothing else: {"marker":"DEEPSEEK_PREFLIGHT_OK","ok":true}';
      const response = await fetch(`${baseUrl}/chat/completions`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          model,
          messages: [
            { role: 'system', content: 'You are a preflight probe. Output strict JSON only.' },
            { role: 'user', content: prompt },
          ],
          temperature: 0,
          max_tokens: 64,
          response_format: { type: 'json_object' },
          stream: false,
        }),
        signal: controller.signal,
      });
      report.httpStatus = response.status;
      const raw = await response.text();
      let parsed;
      try { parsed = JSON.parse(raw); } catch { parsed = null; }
      if (!response.ok) {
        report.errorType = response.status === 401 || response.status === 403 ? 'auth' : 'http';
        report.errorMessage = sanitize(parsed?.error?.message || raw.slice(0, 500));
      } else {
        report.apiConnected = true;
        const content = parsed?.choices?.[0]?.message?.content || '';
        report.content = content;
        report.realModelResponse = content.includes('DEEPSEEK_PREFLIGHT_OK');
        const input = parsed?.usage?.prompt_tokens;
        const output = parsed?.usage?.completion_tokens;
        report.usageAvailable = typeof input === 'number' && typeof output === 'number';
        report.usage = report.usageAvailable
          ? { inputTokens: input, outputTokens: output, totalTokens: input + output }
          : null;
      }
    } catch (error) {
      report.errorType = error?.name === 'AbortError' ? 'timeout' : 'network';
      report.errorMessage = sanitize(error?.message || String(error));
    } finally {
      clearTimeout(timer);
    }
  }

  report.overallPassed = Boolean(
    report.environmentDetected &&
    report.supervisorReloaded &&
    report.apiConnected &&
    report.realModelResponse &&
    report.usageAvailable &&
    report.budgetPreflightPassed &&
    report.budgetEnforced
  );
  report.finishedAt = new Date().toISOString();
  fs.mkdirSync(path.dirname(reportPath), { recursive: true });
  fs.writeFileSync(reportPath, JSON.stringify(report, null, 2), 'utf8');
  console.log(JSON.stringify({
    environmentDetected: report.environmentDetected,
    supervisorReloaded: report.supervisorReloaded,
    apiConnected: report.apiConnected,
    realModelResponse: report.realModelResponse,
    usageAvailable: report.usageAvailable,
    budgetPreflightPassed: report.budgetPreflightPassed,
    budgetEnforced: report.budgetEnforced,
    overallPassed: report.overallPassed,
    httpStatus: report.httpStatus,
    errorType: report.errorType,
    errorMessage: report.errorMessage,
    usage: report.usage,
  }, null, 2));
  process.exitCode = report.overallPassed ? 0 : 2;
}

main().catch((error) => {
  const fallback = {
    environmentDetected,
    supervisorReloaded,
    apiConnected: false,
    realModelResponse: false,
    usageAvailable: false,
    budgetPreflightPassed: false,
    overallPassed: false,
    errorType: 'script_error',
    errorMessage: sanitize(error?.message || String(error)),
  };
  fs.mkdirSync(path.dirname(reportPath), { recursive: true });
  fs.writeFileSync(reportPath, JSON.stringify(fallback, null, 2), 'utf8');
  console.error(JSON.stringify(fallback, null, 2));
  process.exit(1);
});
