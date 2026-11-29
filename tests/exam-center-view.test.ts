import assert from 'node:assert/strict';
import test from 'node:test';
import { buildExamCenterView } from '../src/core/exam-center-view';

test('exam center groups latest attempts without auto-assigning BOSS decisions', () => {
  const inventory = {
    examUnits: [
      { examUnitId: 'p1::m1::api', providerId: 'p1', providerKind: 'openai', modelId: 'm1', executionMode: 'api', agentIds: ['a1'] },
      { examUnitId: 'p1::m2::api', providerId: 'p1', providerKind: 'openai', modelId: 'm2', executionMode: 'api', agentIds: [] },
      { examUnitId: 'p1::m3::api', providerId: 'p1', providerKind: 'openai', modelId: 'm3', executionMode: 'api', agentIds: [] },
    ],
  };
  const records = [
    { candidateId: 'p1::m1::api', status: 'BLOCKED', taskId: 't0', examId: 'e0', scoring: null },
    { candidateId: 'p1::m1::api', status: 'COMPLETED', taskId: 't1', examId: 'e1', scoring: { total: 92.4 }, capabilityProfile: { dimensions: { development: 100 }, strongest: ['development'], weakest: ['review'] } },
    { candidateId: 'p1::m2::api', status: 'FAILED', taskId: 't2', examId: 'e2', scoring: { total: 53.4 } },
  ];
  const view = buildExamCenterView(inventory, records);
  assert.equal(view.summary.total, 3);
  assert.equal(view.summary.completed, 1);
  assert.equal(view.summary.failed, 1);
  assert.equal(view.summary.notExamined, 1);
  assert.equal(view.units[0].status, 'COMPLETED');
  assert.equal(view.units[0].historyCount, 2);
  assert.equal(view.units[0].score, 92.4);
  assert.deepEqual(view.units[0].history, [
    { examId: 'e0', taskId: 't0', completedAt: null, status: 'BLOCKED', score: null, dimensions: {} },
    { examId: 'e1', taskId: 't1', completedAt: null, status: 'COMPLETED', score: 92.4, dimensions: { development: 100 } },
  ]);
  assert.equal(view.units[1].status, 'FAILED');
  assert.equal(view.units[2].status, 'NOT_EXAMINED');
  assert.ok(view.units.every((unit) => unit.bossDecision === 'PENDING' && unit.access === 'UNASSIGNED'));
});
