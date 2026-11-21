'use strict';

const path = require('node:path');
const { OpenAiGptProvider } = require('../dist/src/core/supervisor/gpt-supervisor');
const { BudgetManager } = require('../dist/src/core/budget-manager');
const { StateStore } = require('../dist/src/core/store');

function redact(text, key) {
  if (!text) return '';
  return key ? String(text).split(key).join('[redacted]') : String(text);
}

async function main() {
  const key = process.env.OPENAI_API_KEY || process.env.GPT_API_KEY || '';
  const baseDir = path.resolve(__dirname, '..');
  const model = process.env.OPENAI_MODEL || 'gpt-4o-mini';
  if (!key) {
    console.log(JSON.stringify({
      configured: false,
      chatOk: false,
      model,
      reason: '未配置 OPENAI_API_KEY 或 GPT_API_KEY；请在 Windows 用户环境变量中配置 OPENAI_API_KEY，然后重启 Supervisor。',
    }, null, 2));
    process.exitCode = 2;
    return;
  }

  const store = new StateStore(path.join(baseDir, 'data'));
  store.load();
  const budget = BudgetManager.fromStore(store, baseDir);
  budget.preflightCall({ provider: 'openai' });
  const provider = new OpenAiGptProvider({ apiKey: key, model, maxOutputTokens: 32 });

  try {
    const result = await provider.completeWithUsage(
      '你是 GPT 连通性检查器。只输出 JSON。',
      '只返回 {"ok":true,"purpose":"gpt-minimal"}，不要其他文字。',
    );
    const usage = result.usage;
    const record = budget.record({
      provider: 'openai',
      model,
      purpose: 'gpt-minimal',
      usage,
    });
    const capacity = budget.canStartNewRun();
    let parsed = null;
    try { parsed = JSON.parse(result.content); } catch { /* response content is only a preview */ }
    const report = {
      configured: true,
      chatOk: true,
      model,
      responseValidJson: Boolean(parsed && parsed.ok === true),
      responsePreview: redact(result.content, key).slice(0, 200),
      usage: usage || null,
      usageStatus: record.usageStatus,
      costUsd: record.costUsd ?? null,
      budget: {
        dailyCostLimitUsd: budget.config.dailyCostUsd,
        dailyCallsLimit: budget.config.dailyCalls,
        thisRequestCalls: record.calls,
        capacity,
        note: 'calls 有硬上限；costUsd 未由 Provider 返回时保持 null，不伪造费用',
      },
      credentialSource: process.env.OPENAI_API_KEY ? 'OPENAI_API_KEY' : 'GPT_API_KEY',
      baseUrlConfigured: Boolean(process.env.OPENAI_BASE_URL),
    };
    console.log(JSON.stringify(report, null, 2));
    if (!report.responseValidJson) process.exitCode = 2;
  } catch (error) {
    console.log(JSON.stringify({
      configured: true,
      chatOk: false,
      model,
      error: redact((error && error.message) || error, key).slice(0, 800),
    }, null, 2));
    process.exitCode = 2;
  }
}

main().catch((error) => {
  console.log(JSON.stringify({ configured: false, chatOk: false, error: String(error && error.message || error) }, null, 2));
  process.exit(1);
});
