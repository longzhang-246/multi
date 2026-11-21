import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ExecutionRouter, ExecutorProfile } from '../src/core/execution-router';

const profiles: ExecutorProfile[] = [
  { kind: 'deepseek', role: 'executor', available: true, authenticated: true, quota: 'ok', languages: ['javascript', 'typescript'], maxComplexity: 8, costTier: 1, successRate: 4 },
  { kind: 'codex', role: 'executor', available: true, authenticated: true, quota: 'ok', languages: ['javascript', 'typescript', 'rust'], maxComplexity: 10, costTier: 3, successRate: 5 },
];

test('执行路由按语言/复杂度/额度/成本选择模型', () => {
  const router = new ExecutionRouter();
  const deep = router.route(profiles, { taskKey: 't1', language: 'javascript', complexity: 4 });
  assert.equal(deep.executor, 'deepseek');
  const rust = router.route(profiles, { taskKey: 't2', language: 'rust', complexity: 9 });
  assert.equal(rust.executor, 'codex');
  const excluded = router.route(profiles, { taskKey: 't3', language: 'javascript', complexity: 2, requireDifferentFrom: 'deepseek' });
  assert.equal(excluded.executor, 'codex');
});

test('执行路由排除额度耗尽模型；全部不可用则失败，不伪造接手', () => {
  const router = new ExecutionRouter();
  const exhausted = profiles.map((profile) => profile.kind === 'deepseek' ? { ...profile, quota: 'exhausted' as const } : profile);
  assert.equal(router.route(exhausted, { taskKey: 't', language: 'javascript', complexity: 2 }).executor, 'codex');
  assert.throws(
    () => router.route(exhausted.map((profile) => ({ ...profile, available: false })), { taskKey: 't', complexity: 2 }),
    /没有可用/,
  );
});
