#!/usr/bin/env node
'use strict';
const fs = require('node:fs');
const path = require('node:path');

const names = {
  openai: ['OPENAI_API_KEY', 'MDC_OPENAI_API_KEY'],
  deepseek: ['DEEPSEEK_API_KEY', 'MDC_DEEPSEEK_API_KEY'],
  qwen: ['DASHSCOPE_API_KEY', 'QWEN_API_KEY', 'MDC_QWEN_API_KEY'],
  codex: ['CODEX_API_KEY', 'OPENAI_API_KEY'],
};
const providers = {};
for (const [provider, keys] of Object.entries(names)) {
  providers[provider] = {
    envKeyPresent: keys.some((key) => Boolean(process.env[key])),
    authorizedForPaidCall: false,
    callsMade: 0,
    status: 'BLOCKED_NO_EXPLICIT_PAID_CALL_AUTHORIZATION',
  };
}
const report = {
  at: new Date().toISOString(),
  realCallsMade: 0,
  authorization: 'none in this task',
  reason: 'The task explicitly forbids unauthorized paid model calls; this preflight only checks env key presence and never prints or uses key values.',
  providers,
  localProtocolTests: 'Existing local/mock provider tests are not counted as real AI collaboration.',
};
const out = path.join(__dirname, '..', 'docs', 'evidence', 'q002-r-real-provider-preflight.json');
fs.writeFileSync(out, JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
