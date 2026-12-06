import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const REQUIRED_PROVIDERS = ['openai.ts', 'deepseek.ts', 'qwen-provider.ts', 'claude.ts', 'codex.ts'];

test('Provider 合同：所有真实模型必须注入统一硬规则与 handoff', () => {
  for (const file of REQUIRED_PROVIDERS) {
    const source = fs.readFileSync(path.join(process.cwd(), 'src', 'core', 'providers', file), 'utf8');
    assert.match(source, /modelRules\(/, `${file} 必须调用 modelRules()`);
    assert.match(source, /handoffPrompt/, `${file} 必须传递 handoffPrompt`);
  }
});

test('Reviewer 合同：审查模型必须注入统一硬规则', () => {
  for (const file of ['gpt-reviewer.ts', 'codex-reviewer.ts']) {
    const source = fs.readFileSync(path.join(process.cwd(), 'src', 'core', file), 'utf8');
    assert.match(source, /modelRules\(/, `${file} 必须调用 modelRules()`);
  }
});
