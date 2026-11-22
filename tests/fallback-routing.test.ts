import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ProviderFailureHandler } from '../src/core/failure-handler';
import { ModelRegistry } from '../src/core/model-registry';
import { StateStore } from '../src/core/store';
import { tempDir } from './helpers';

function registry() {
  const store = new StateStore(tempDir());
  store.load();
  return new ModelRegistry(store, {
    deepseek: { health: { id: 'deepseek', kind: 'deepseek', available: true, authenticated: true }, model: 'deepseek-chat', quota: 'ok' },
    openai: { health: { id: 'openai', kind: 'openai', available: true, authenticated: true }, model: 'gpt-local', quota: 'ok' },
    qwen: { health: { id: 'qwen', kind: 'qwen', available: true, authenticated: true }, model: 'qwen-max', quota: 'ok' },
    codex: { health: { id: 'codex', kind: 'codex', available: true, authenticated: true }, model: 'codex', quota: 'ok' },
  });
}

const classification = {
  type: 'provider_unavailable',
  reason: 'injected provider unavailable',
  sameProviderRetryAllowed: true,
} as any;

test('fallbackOrder 严格白名单：只允许列出的 Provider', () => {
  const handler = new ProviderFailureHandler();
  const fallback = handler.chooseFallback(registry(), 'deepseek', 'developer', classification, ['qwen'], new Set(['deepseek']));
  assert.equal(fallback?.provider, 'qwen');
  assert.equal(fallback?.mode, 'cross_model');
});

test('fallbackOrder 空数组：禁止任何跨模型接管', () => {
  const handler = new ProviderFailureHandler();
  assert.equal(handler.chooseFallback(registry(), 'deepseek', 'developer', classification, [], new Set(['deepseek'])), undefined);
});

test('已尝试 Provider 不得重复选择，也不得同 Provider 重试', () => {
  const handler = new ProviderFailureHandler();
  assert.equal(handler.chooseFallback(registry(), 'deepseek', 'developer', classification, ['qwen'], new Set(['deepseek', 'qwen'])), undefined);
});

test('未配置 fallbackOrder 时仍保持旧的生产选择行为', () => {
  const handler = new ProviderFailureHandler();
  const fallback = handler.chooseFallback(registry(), 'deepseek', 'developer', classification, undefined, new Set(['deepseek']));
  assert.ok(fallback);
  assert.notEqual(fallback?.provider, 'deepseek');
});
