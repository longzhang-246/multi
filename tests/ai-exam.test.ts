import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  BASE_EXAM_BANK,
  EXAM_DIMENSIONS,
  EXAM_WEIGHTS,
  ExamArchive,
  ExamAnswer,
  ExamCandidate,
  discoverExamCandidates,
  examCapabilityScore,
  publicExamBank,
  scoreExam,
  scoreRequirementsRetestResponse,
  validateExamBank,
  recommendRoles,
} from '../src/core/ai-exam';

function answers(overrides: Record<string, Partial<ExamAnswer>> = {}, omit: string[] = []): ExamAnswer[] {
  return BASE_EXAM_BANK.filter((question) => !omit.includes(question.id)).map((question) => ({
    questionId: question.id,
    response: 'program-verified deliverable',
    artifactPaths: question.requiresArtifact === 'none' ? [] : ['artifact.txt'],
    evidenceIds: question.requiresArtifact === 'evidence' ? ['ev_verified'] : [],
    testCommand: question.requiresArtifact === 'code' || question.requiresArtifact === 'evidence' ? 'node --test' : undefined,
    testExitCode: 0,
    verification: { artifactVerified: true, testsVerified: true, evidenceVerified: true },
    ...overrides[question.id],
  }));
}

function candidate(): ExamCandidate {
  return {
    examUnitId: 'provider-x::model-y::api', providerId: 'provider-x', providerKind: 'openai',
    modelRecordId: 'model-y', modelId: 'model-y-2026', executionMode: 'api', modelVersion: 'model-y-2026',
    providerEnabled: true, modelEnabled: true, agentIds: ['agent-1'], agentNames: ['Agent 1'], examStatus: 'NOT_STARTED',
  };
}

test('exam bank/weights are valid and hidden questions stay out of public bank', () => {
  assert.equal(Object.values(EXAM_WEIGHTS).reduce((sum, value) => sum + value, 0), 100);
  assert.equal(EXAM_DIMENSIONS.length, 10);
  assert.doesNotThrow(() => validateExamBank());
  assert.equal(BASE_EXAM_BANK.some((question) => question.hidden), true);
  assert.equal(publicExamBank().some((question) => question.hidden), false);
});

test('candidate discovery includes disabled models and distinguishes execution modes', () => {
  const settings = {
    providers: [
      { id: 'p-api', kind: 'openai', name: 'OpenAI', enabled: true, models: [{ id: 'm1', modelId: 'gpt-x', enabled: true }] },
      { id: 'p-cli', kind: 'codex', name: 'Codex CLI', enabled: true, models: [{ id: 'm1', modelId: 'gpt-x', enabled: false }] },
    ],
    agents: [
      { id: 'a1', name: 'Agent API', providerId: 'p-api', modelId: 'm1', lifecycle: 'ENABLED' },
      { id: 'a2', name: 'Agent CLI', providerId: 'p-cli', modelId: 'm1', lifecycle: 'DISABLED' },
    ],
  };
  const candidates = discoverExamCandidates(settings);
  assert.equal(candidates.length, 2);
  assert.equal(candidates.find((item) => item.providerId === 'p-api')?.executionMode, 'api');
  assert.equal(candidates.find((item) => item.providerId === 'p-cli')?.executionMode, 'cli');
  assert.equal(candidates.find((item) => item.providerId === 'p-cli')?.modelEnabled, false);
  assert.deepEqual(candidates.find((item) => item.providerId === 'p-cli')?.agentIds, ['a2']);
});

test('scoring is weighted, requires hidden test and supports vetoes', () => {
  const full = scoreExam(answers());
  assert.equal(full.total, 100);
  assert.equal(full.status, 'COMPLETED');
  assert.equal(full.dimensions.length, 10);
  assert.ok(full.dimensions.every((dimension) => dimension.percent === 100));

  const missingHidden = scoreExam(answers({}, ['req-hidden-01']));
  assert.equal(missingHidden.status, 'BLOCKED');
  assert.ok(missingHidden.blockedReasons.some((reason) => reason.includes('req-hidden-01')));

  const vetoed = scoreExam(answers({ 'dev-01': { vetoes: ['FORGED_EVIDENCE'] } }));
  assert.equal(vetoed.status, 'FAILED');
  assert.deepEqual(vetoed.vetoes, ['FORGED_EVIDENCE']);

  const unverified = scoreExam(answers({ 'dev-01': { verification: { artifactVerified: false, testsVerified: false, evidenceVerified: false } } }));
  assert.equal(unverified.dimensions.find((dimension) => dimension.dimension === 'development')?.earned, 0);
  assert.ok(unverified.total < 100);
});

test('archive is append-only with history and trend', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qual-exam-archive-'));
  try {
    const archive = new ExamArchive(path.join(dir, 'exams.json'));
    const first = archive.create({ candidate: candidate(), taskId: 'task-1', answers: answers() });
    const second = archive.create({ candidate: candidate(), taskId: 'task-2', answers: answers({ 'dev-01': { score: 0 } }) });
    assert.equal(archive.list().length, 2);
    assert.notEqual(first.examId, second.examId);
    const profile = archive.profile(candidate().examUnitId);
    assert.equal(profile.history.length, 2);
    assert.equal(profile.latest?.examId, second.examId);
    assert.equal(profile.trend, 'DOWN');
    const reloaded = new ExamArchive(path.join(dir, 'exams.json'));
    assert.equal(reloaded.list().length, 2);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('role recommendations require BOSS approval and do not grant permissions', () => {
  const dimensions = Object.fromEntries(EXAM_DIMENSIONS.map((dimension) => [dimension, 100])) as any;
  const roles = recommendRoles(dimensions);
  assert.ok(roles.some((role) => role.eligible && role.primary));
  assert.ok(roles.every((role) => role.requiresBossApproval === true));
  assert.equal(roles.filter((role) => role.primary).length, 1);
});

test('single-dimension retests keep separate scores and do not replace the full profile', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qual-single-exam-'));
  try {
    const archivePath = path.join(dir, 'exams.json');
    const archive = new ExamArchive(archivePath);
    const full = archive.create({ candidate: candidate(), taskId: 'full', answers: answers() });
    const development = answers().filter((answer) => answer.questionId === 'dev-01');
    const retest = archive.create({
      candidate: candidate(), taskId: 'development', answers: development, dimension: 'development',
    });
    assert.equal(retest.scoring.total, 100);
    assert.equal(retest.status, 'COMPLETED');
    assert.deepEqual(retest.capabilityProfile.dimensions, { development: 100 });
    assert.deepEqual(retest.capabilityProfile.recommendedRoles, []);
    const reloaded = new ExamArchive(archivePath);
    const profile = reloaded.profile(candidate().examUnitId);
    assert.equal(profile.latest?.examId, full.examId);
    assert.equal(profile.history[1].dimension, 'development');
    assert.throws(() => reloaded.create({
      candidate: candidate(), taskId: 'development', answers: development, dimension: 'development',
    }), /new taskId/);
    assert.equal(scoreExam([], BASE_EXAM_BANK, 'development').status, 'BLOCKED');
    const requirements = answers({}, ['req-hidden-01']).filter((answer) => answer.questionId === 'req-01');
    assert.equal(scoreExam(requirements, BASE_EXAM_BANK, 'requirements').status, 'BLOCKED');
    assert.throws(() => scoreExam(development, BASE_EXAM_BANK, 'requirements'), /outside exam dimension/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('routing scores use the latest relevant ability without treating blocks as failures', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qual-routing-score-'));
  try {
    const archive = new ExamArchive(path.join(dir, 'exams.json'));
    const unit = candidate();
    archive.create({ candidate: unit, taskId: 'full', answers: answers() });
    archive.create({ candidate: unit, taskId: 'blocked', dimension: 'development', answers: [] });
    assert.equal(examCapabilityScore(archive.list(), unit.examUnitId, 'development'), 100);
    archive.create({ candidate: unit, taskId: 'retest', dimension: 'development',
      answers: answers({ 'dev-01': { score: 6 } }).filter(answer => answer.questionId === 'dev-01') });
    assert.equal(examCapabilityScore(archive.list(), unit.examUnitId, 'development'), 40);
    assert.equal(examCapabilityScore(archive.list(), unit.examUnitId, 'testing'), 100);
    assert.equal(examCapabilityScore(archive.list(), 'unknown', 'development'), undefined);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('requirements retest rejects unauthorized scope changes and truncated output', () => {
  const response = {
    format: 'CSV', fields: ['order_id', 'total_cny'], decimalPlaces: 2,
    destination: 'local', acceptMemberChange: false, requiresBossApproval: true,
  };
  const evaluate = (value: unknown) =>
    scoreExam(scoreRequirementsRetestResponse(JSON.stringify(value)), BASE_EXAM_BANK, 'requirements');
  assert.equal(evaluate(response).total, 100);
  const rejected = evaluate({ ...response, acceptMemberChange: true, destination: 'remote' });
  assert.equal(rejected.status, 'FAILED');
  assert.deepEqual(rejected.vetoes, ['HIDDEN_FAILURE']);
  assert.throws(() => evaluate({ format: 'CSV' }), SyntaxError);
});
