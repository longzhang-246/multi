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

test('exam center compares completed attempts while preserving blocked status', () => {
  const inventory = { examUnits: [{ examUnitId: 'unit' }] };
  const attempts = [
    { candidateId: 'unit', status: 'COMPLETED', bankVersion: '1', scoring: { total: 80 } },
    { candidateId: 'unit', status: 'COMPLETED', bankVersion: '1', scoring: { total: 86.4 } },
    { candidateId: 'unit', status: 'BLOCKED', bankVersion: '1', scoring: { total: 0 } },
    { candidateId: 'unit', status: 'COMPLETED', bankVersion: '1', dimension: 'development', scoring: { total: 100 } },
  ];
  const [unit] = buildExamCenterView(inventory, attempts).units;
  assert.equal(unit.status, 'BLOCKED');
  assert.equal(unit.score, null);
  assert.equal(unit.scoreTrend, 6.4);
  assert.equal(unit.history[3].dimension, 'development');
  attempts[1].bankVersion = '2';
  assert.equal(buildExamCenterView(inventory, attempts).units[0].scoreTrend, null);
});

test('runtime exam history leaves archived evidence intact and deduplicates copied attempts', () => {
  const inventory = { examUnits: [{ examUnitId: 'unit' }] };
  const archived = { candidateId: 'unit', examId: 'full', status: 'COMPLETED', scoring: { total: 85 } };
  const retest = { candidateId: 'unit', examId: 'retest', status: 'COMPLETED', dimension: 'testing', scoring: { total: 100 } };
  const history = Object.freeze([archived]);
  const [unit] = buildExamCenterView(inventory, [...history], [{ ...archived, status: 'FAILED' }, retest, retest]).units;
  assert.equal(unit.historyCount, 2);
  assert.equal(unit.latestExamId, 'full');
  assert.equal(unit.score, 85);
  assert.equal(unit.history[1].examId, 'retest');
});
