import { test } from 'node:test';
import assert from 'node:assert/strict';
import { GptReviewer } from '../src/core/gpt-reviewer';
import { Task } from '../src/core/types';

function task(): Task {
  return {
    id: 't', projectId: 'p', taskKey: 'k', inputHash: 'h', title: 'GPT review', description: 'd',
    role: 'worker', status: 'Completed', priority: 0, dependsOn: [], fileClaims: ['src/a.js'],
    acceptance: { file: 'node', args: ['--test'], display: 'node --test' },
    provider: 'deepseek', attempts: 0, maxAttempts: 1, repairCycles: 0, maxRepairCycles: 1,
    timeoutMs: 1000, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
  };
}

test('GPT Reviewer：结构化 findings 解析，Medium 不阻止，非法 JSON 有限重试', async () => {
  let calls = 0;
  const reviewer = new GptReviewer({
    model: 'gpt-6.2-sol',
    completeWithUsage: async () => {
      calls += 1;
      if (calls === 1) return { content: 'bad json', usage: { inputTokens: 1, outputTokens: 1 } };
      return {
        content: '{"approved":false,"findings":[{"severity":"Medium","file":"src/a.js","line":1,"issueType":"quality","explanation":"minor"}]}',
        usage: { inputTokens: 10, outputTokens: 5 },
      };
    },
  } as never);
  const result = await reviewer.review({ task: task(), diff: 'diff', testPassed: true });
  assert.equal(calls, 2);
  assert.equal(result.approved, true);
  assert.equal(result.findings?.[0].severity, 'Medium');
  assert.equal(result.repairAttempts, 1);
  assert.equal(reviewer.lastUsage?.calls, 2);
});
