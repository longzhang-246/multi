import { test } from 'node:test';
import assert from 'node:assert/strict';
import { QwenCommander } from '../src/core/supervisor/qwen-commander';
import { DeepSeekReviewer } from '../src/core/ai-planner';
import { Task } from '../src/core/types';
import { ReviewOutputError } from '../src/core/review-schema';

function task(): Task {
  return {
    id: 'task-r', projectId: 'p', taskKey: 'r', inputHash: 'h', title: 'review task', description: 'd',
    role: 'worker', status: 'Completed', priority: 0, dependsOn: [], fileClaims: ['src/a.js'],
    acceptance: { file: 'node', args: ['--test'], display: 'node --test' },
    provider: 'qwen', attempts: 0, maxAttempts: 2, repairCycles: 0, maxRepairCycles: 2,
    timeoutMs: 1000, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
  };
}

test('Qwen Reviewer：非法 JSON 有限重试一次后通过，保留原始响应/重试次数', async () => {
  let calls = 0;
  const qwen = new QwenCommander({
    model: 'qwen-max',
    chat: async () => {
      calls += 1;
      if (calls === 1) return { content: 'not-json', usage: { inputTokens: 3, outputTokens: 2, calls: 1 } };
      return {
        content: '{"approved":false,"findings":[{"severity":"Medium","explanation":"minor"}]}',
        usage: { inputTokens: 4, outputTokens: 3, calls: 1 },
      };
    },
  } as never);
  const result = await qwen.review({ task: task(), diff: 'diff', testPassed: true });
  assert.equal(calls, 2);
  assert.equal(result.approved, true);
  assert.equal(result.repairAttempts, 1);
  assert.match(result.rawResponse || '', /approved/);
  assert.equal(qwen.lastUsage?.calls, 2);
});

test('Qwen Reviewer：两次非法 JSON 后抛出 ReviewOutputError，不默认 approved', async () => {
  const qwen = new QwenCommander({
    model: 'qwen-max',
    chat: async () => ({ content: 'not-json', usage: { inputTokens: 1, outputTokens: 1 } }),
  } as never);
  await assert.rejects(
    () => qwen.review({ task: task(), diff: 'diff', testPassed: true }),
    (error: unknown) => error instanceof ReviewOutputError && (error as ReviewOutputError).repairAttempts === 1,
  );
});

test('DeepSeek Reviewer：非法 JSON 重试并返回结构化 findings', async () => {
  let calls = 0;
  const reviewer = new DeepSeekReviewer({
    complete: async () => {
      calls += 1;
      if (calls === 1) return { content: '{"approved":', inputTokens: 2, outputTokens: 1 };
      return {
        content: '{"approved":true,"findings":[{"severity":"High","explanation":"测试失败","issueType":"test"}]}',
        inputTokens: 5,
        outputTokens: 2,
      };
    },
  } as never);
  const result = await reviewer.review({ task: task(), diff: 'diff', testPassed: false });
  assert.equal(calls, 2);
  assert.equal(result.approved, false);
  assert.equal(result.findings?.[0].severity, 'High');
  assert.equal(result.repairAttempts, 1);
  assert.equal(reviewer.lastUsage?.calls, 2);
});
