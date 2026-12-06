import test from 'node:test';
import assert from 'node:assert/strict';
import { MODEL_HARD_RULES } from '../src/core/model-rules';
import { repairAndValidatePlan } from '../src/core/plan-validator';
import { ROLE_IDS } from '../src/core/role-catalog';
import type { DevelopmentPlan } from '../src/core/planner';

function plan(provider: DevelopmentPlan['tasks'][number]['provider']): DevelopmentPlan {
  return {
    id: 'p', projectId: 'prj', goal: 'build a page', summary: 's', assumptions: [], risks: [],
    scan: { rootPath: '.', branch: 'main', files: [], languages: [], packageScripts: {}, hasTests: false },
    tasks: [{
      key: 'w', title: 'task', description: 'd', role: 'worker', provider, dependsOn: [],
      fileClaims: ['index.html'], acceptance: { file: process.execPath, args: ['--test'], display: 'test' },
    }],
    createdAt: new Date().toISOString(), aiBacked: false, maxRepairCycles: 1,
  };
}

test('system rules and plan repair are independent of the selected provider', () => {
  const rules = MODEL_HARD_RULES.join('\n').toLowerCase();
  for (const model of ['deepseek', 'qwen', 'gpt', 'doubao', 'claude', 'codex']) {
    assert.equal(rules.includes(model), false, model);
  }
  const results = (['scripted', 'deepseek', 'qwen', 'codex'] as const).map((provider) => repairAndValidatePlan(plan(provider)).plan.tasks.map((task) => task.key));
  assert.deepEqual(results[0], results[1]);
  assert.deepEqual(results[0], results[2]);
  assert.deepEqual(results[0], results[3]);
  assert.equal(new Set(ROLE_IDS).size, ROLE_IDS.length);
});
