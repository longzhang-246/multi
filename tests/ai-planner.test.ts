import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { DeepSeekPlanner, DeepSeekReviewer, DeepSeekPlanningClient } from '../src/core/ai-planner';
import { StateStore } from '../src/core/store';
import { tempDir } from './helpers';

function fakeFetch(content: string) {
  return async () => ({
    ok: true,
    status: 200,
    text: async () => JSON.stringify({ choices: [{ message: { content } }], usage: { prompt_tokens: 10, completion_tokens: 5 } }),
    json: async () => ({}),
  });
}

test('AI Planner 只解析真实 LLM JSON；无 Key 明确失败', async () => {
  const dir = tempDir();
  const store = new StateStore(path.join(dir, 'data'));
  store.load();
  const project = store.createProject({ name: 'ai', rootPath: dir, baseBranch: 'main' });
  const scan = {
    rootPath: dir,
    branch: 'main',
    files: ['src/a.js', 'tests/a.test.js'],
    languages: ['.js'],
    packageScripts: { test: 'node --test' },
    testCommand: { file: process.execPath, args: ['--test'], display: 'node --test' },
    hasTests: true,
  };
  const client = new DeepSeekPlanningClient(
    'test-key',
    'https://example.invalid',
    'deepseek-chat',
    fakeFetch('{"summary":"AI plan","assumptions":[],"risks":[],"tasks":[{"key":"work-1","title":"a","description":"a","fileClaims":["src/a.js"],"dependsOn":[],"acceptance":"node --test"}]}') as never,
  );
  const plan = await new DeepSeekPlanner(client).plan({ project, goal: '实现 a', scan });
  assert.equal(plan.aiBacked, true);
  assert.equal(plan.tasks.length, 1);
  assert.deepEqual(plan.tasks[0].fileClaims, ['src/a.js']);

  const noKey = new DeepSeekPlanningClient('', 'https://example.invalid', 'deepseek-chat', fakeFetch('{}') as never);
  await assert.rejects(
    () => new DeepSeekPlanner(noKey).plan({ project, goal: '实现 a', scan }),
    /DEEPSEEK_API_KEY/,
  );
  fs.rmSync(dir, { recursive: true, force: true });
});

test('AI Reviewer 输出结构化 issue，不通过时保持 approved=false', async () => {
  const dir = tempDir();
  const store = new StateStore(path.join(dir, 'data'));
  store.load();
  const project = store.createProject({ name: 'ai-review', rootPath: dir, baseBranch: 'main' });
  const task = store.createTask({
    id: 'task_ai_review',
    projectId: project.id,
    taskKey: 'ai-review',
    inputHash: 'hash',
    title: 'review',
    description: 'review',
    role: 'worker',
    status: 'Running',
    priority: 10,
    dependsOn: [],
    fileClaims: ['src/a.js'],
    acceptance: { file: process.execPath, args: ['--test'], display: 'node --test' },
    provider: 'scripted',
    attempts: 1,
    maxAttempts: 1,
    repairCycles: 0,
    maxRepairCycles: 2,
    timeoutMs: 60000,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  });
  const client = new DeepSeekPlanningClient(
    'test-key',
    'https://example.invalid',
    'deepseek-chat',
    fakeFetch('{"approved":false,"issues":["src/a.js:1: eval"]}') as never,
  );
  const review = await new DeepSeekReviewer(client).review({ task, diff: '+ eval(code)', testPassed: true });
  assert.equal(review.approved, false);
  assert.deepEqual(review.issues, ['src/a.js:1: eval']);
  fs.rmSync(dir, { recursive: true, force: true });
});
