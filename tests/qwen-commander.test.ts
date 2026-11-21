import { test } from 'node:test';
import assert from 'node:assert/strict';
import { QwenCommander } from '../src/core/supervisor/qwen-commander';
import { QwenProvider } from '../src/core/providers/qwen-provider';

function fake(content: string) {
  return {
    ok: true, status: 200, statusText: 'OK',
    text: async () => JSON.stringify({ model: 'qwen-max', choices: [{ message: { content } }], usage: { prompt_tokens: 12, completion_tokens: 8 } }),
    json: async () => ({}),
  };
}

test('QwenCommander 通过现有 planner 接口生成任务，不直接写文件', async () => {
  const provider = new QwenProvider({
    apiKey: 'test',
    fetchImpl: async () => fake(JSON.stringify({
      summary: 'two modules',
      tasks: [
        { key: 'work-1', title: 'A', description: 'A', fileClaims: ['src/a.js'], dependsOn: [] },
        { key: 'work-2', title: 'B', description: 'B', fileClaims: ['src/b.js'], dependsOn: [] },
      ],
    })),
  });
  const commander = new QwenCommander(provider);
  const plan = await commander.plan({
    project: { id: 'p', rootPath: '.', name: 'p', baseBranch: 'main', createdAt: '', updatedAt: '' } as any,
    goal: '两个模块',
    scan: { rootPath: '.', branch: 'main', files: ['src/a.js', 'tests/a.test.js'], languages: ['javascript'], packageScripts: {}, hasTests: true },
  });
  assert.equal(plan.tasks.length, 2);
  assert.equal(plan.tasks[0].fileClaims[0], 'src/a.js');
  assert.deepEqual(plan.tasks[0].acceptance.args, ['--test', 'tests/a.test.js']);
  assert.equal(plan.tasks[0].acceptance.display, 'node --test tests/a.test.js');
  assert.equal(plan.aiBacked, true);
  assert.deepEqual(commander.lastUsage, { inputTokens: 12, outputTokens: 8, calls: 1 });
});

test('QwenCommander review 将 Critical 视为不通过并保留 findings', async () => {
  const provider = new QwenProvider({
    apiKey: 'test',
    fetchImpl: async () => fake(JSON.stringify({
      approved: true,
      findings: [{ severity: 'Critical', file: 'src/a.js', line: 1, issueType: 'security', explanation: 'eval', suggestedFix: 'remove' }],
    })),
  });
  const commander = new QwenCommander(provider);
  const result = await commander.review({
    task: {
      id: 't', projectId: 'p', taskKey: 'k', inputHash: 'h', title: 't', description: 'd',
      role: 'worker', status: 'Review', priority: 1, dependsOn: [], fileClaims: ['src/a.js'],
      acceptance: { file: 'node', args: [], display: 'node' }, provider: 'deepseek',
      attempts: 1, maxAttempts: 1, repairCycles: 0, maxRepairCycles: 1, timeoutMs: 1000,
      createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
    },
    diff: '+ eval()',
    testPassed: true,
  });
  assert.equal(result.approved, false);
  assert.equal(result.findings?.[0].severity, 'Critical');
});

test('QwenCommander review 将 TODO/BOM/格式降为 Low，不阻止合并', async () => {
  const provider = new QwenProvider({
    apiKey: 'test',
    fetchImpl: async () => fake(JSON.stringify({
      approved: false,
      findings: [
        { severity: 'High', file: 'src/a.js', line: 2, issueType: 'quality', explanation: 'TODO 注释未清理' },
        { severity: 'High', file: 'src/a.js', line: 1, issueType: 'quality', explanation: 'BOM 格式问题' },
      ],
    })),
  });
  const commander = new QwenCommander(provider);
  const result = await commander.review({
    task: {
      id: 't', projectId: 'p', taskKey: 'k', inputHash: 'h', title: 't', description: 'd',
      role: 'worker', status: 'Review', priority: 1, dependsOn: [], fileClaims: ['src/a.js'],
      acceptance: { file: 'node', args: [], display: 'node' }, provider: 'deepseek',
      attempts: 1, maxAttempts: 1, repairCycles: 0, maxRepairCycles: 1, timeoutMs: 1000,
      createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
    },
    diff: '+ // TODO\n+ const x = 1;',
    testPassed: true,
  });
  assert.equal(result.approved, true);
  assert.ok(result.findings?.every((finding) => finding.severity === 'Low'));
});
