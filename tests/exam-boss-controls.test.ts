import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { tempDir } from './helpers';
import { ExamDecisionStore } from '../src/core/exam-decision';
import { buildExamCenterView, buildExamTeamView } from '../src/core/exam-center-view';

test('BOSS decision is separate from score and team ability aggregates member units', () => {
  const dir = tempDir();
  try {
    const decisions = new ExamDecisionStore(dir);
    assert.equal(decisions.get('p1::m1::api'), undefined);
    const saved = decisions.set('p1::m1::api', {
      decision: 'APPROVED', access: 'LIMITED', reason: '仅允许受控任务', actor: 'BOSS',
    });
    assert.equal(saved.decision, 'APPROVED');
    assert.equal(decisions.get('p1::m1::api')?.access, 'LIMITED');

    const inventory = { examUnits: [{
      examUnitId: 'p1::m1::api', providerId: 'p1', providerKind: 'deepseek', modelId: 'deepseek-chat',
      executionMode: 'api', agentIds: ['agent-dev'],
    }] };
    const records = [{
      examId: 'exam-1', candidateId: 'p1::m1::api', dimension: undefined, taskId: 'task-1', runId: 'run-1',
      status: 'COMPLETED', completedAt: '2026-11-29T00:00:00.000Z',
      scoring: { total: 88 }, capabilityProfile: { dimensions: { requirements: 90 }, strongest: ['requirements'], weakest: ['testing'] },
    }];
    const view = buildExamCenterView(inventory, records, [], decisions.list());
    assert.equal(view.units[0].score, 88);
    assert.equal(view.units[0].bossDecision, 'APPROVED');
    assert.equal(view.units[0].access, 'LIMITED');
    assert.equal(view.units[0].decisionReason, '仅允许受控任务');
    assert.equal(view.summary.pendingBoss, 0);

    const teams = buildExamTeamView(view.units, [{ id: 'team-1', name: '交付组', members: [{ agentId: 'agent-dev', enabled: true }] }], [{ id: 'agent-dev', name: '开发' }]);
    assert.equal(teams[0].examUnits, 1);
    assert.equal(teams[0].completedUnits, 1);
    assert.equal(teams[0].averageScore, 88);
    assert.equal(teams[0].coverage, 100);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
