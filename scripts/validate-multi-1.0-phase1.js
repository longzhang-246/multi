#!/usr/bin/env node
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const cp = require('node:child_process');
const root = path.resolve(__dirname, '..');
const backlogPath = path.join(root, 'docs', 'evidence', 'MULTI-1.0-PHASE1-BACKLOG.json');
const requirementsPath = path.join(root, 'docs', 'evidence', 'MULTI-REQ-001-requirements.json');
const backlog = JSON.parse(fs.readFileSync(backlogPath, 'utf8'));
const original = JSON.parse(fs.readFileSync(requirementsPath, 'utf8'));
const supplements = backlog.packages.flatMap((p) => p.reqIds).filter((id) => id.startsWith('REQ-M01-007') || id === 'REQ-M01-008' || id === 'REQ-M03-009' || id === 'REQ-M03-010' || id === 'REQ-M04-007' || id === 'REQ-M05-007' || id === 'REQ-M08-010' || id === 'REQ-M12-007' || id === 'REQ-M12-008' || id === 'REQ-M13-006');
const allIds = [...original.requirements.map((r) => r.id), ...new Set(supplements)];
const checks = [];
const check = (name, ok, detail) => checks.push({ name, ok: Boolean(ok), detail });
check('backlog schemaVersion=1', backlog.schemaVersion === 1, backlog.schemaVersion);
const accepted = backlog.stage1Status === 'ACCEPTED';
check('stage1 status is recognized', ['ACCEPTED', 'AWAITING_BOSS', 'BLOCKED'].includes(backlog.stage1Status), backlog.stage1Status);
if (accepted) {
  const freeze = backlog.gate1Freeze;
  check('accepted stage1 has BOSS freeze evidence', freeze?.status === 'FROZEN' && freeze.approvedBy === 'BOSS' && Boolean(freeze.source) && Boolean(freeze.baseline) && Boolean(freeze.candidateCommit), freeze);
}
check('stage1 records blocking reasons', Array.isArray(backlog.stage1BlockingReasons) && (accepted ? backlog.stage1BlockingReasons.length === 0 : backlog.stage1BlockingReasons.length > 0), backlog.stage1BlockingReasons);
check('requirements total=87', backlog.requirements.total === 87 && allIds.length === 87, { total: backlog.requirements.total, uniqueIds: allIds.length });
check('five stages present', Object.keys(backlog.stages).sort().join(',') === '1,2,3,4,5', Object.keys(backlog.stages));
check('package count=15', backlog.packages.length === 15, backlog.packages.length);
check('package ids unique', new Set(backlog.packages.map((p) => p.id)).size === backlog.packages.length, backlog.packages.map((p) => p.id));
const assigned = new Map();
for (const p of backlog.packages) {
  check(`package ${p.id} stage 1..5`, Number.isInteger(p.stage) && p.stage >= 1 && p.stage <= 5, p.stage);
  check(`package ${p.id} non-empty`, Array.isArray(p.reqIds) && p.reqIds.length > 0, p.reqIds.length);
  for (const id of p.reqIds) {
    check(`requirement ${id} assigned once`, !assigned.has(id), assigned.get(id) || p.id);
    assigned.set(id, p.id);
  }
}
check('every requirement mapped', allIds.every((id) => assigned.has(id)), allIds.filter((id) => !assigned.has(id)));
check('no unknown requirement mapped', [...assigned.keys()].every((id) => allIds.includes(id)), [...assigned.keys()].filter((id) => !allIds.includes(id)));
check('87 unique assignments', assigned.size === 87, assigned.size);
const pkgIds = new Set(backlog.packages.map((p) => p.id));
for (const p of backlog.packages) {
  for (const d of p.deps || []) check(`dep ${p.id} -> ${d} exists`, pkgIds.has(d), d);
}
const visiting = new Set(), visited = new Set(), order = [];
const byPkg = new Map(backlog.packages.map((p) => [p.id, p]));
function visit(id) {
  if (visiting.has(id)) throw new Error(`package cycle at ${id}`);
  if (visited.has(id)) return;
  visiting.add(id);
  for (const d of byPkg.get(id)?.deps || []) visit(d);
  visiting.delete(id); visited.add(id); order.push(id);
}
let cycleError = '';
try { for (const id of pkgIds) visit(id); } catch (e) { cycleError = e.message; }
check('package DAG acyclic', !cycleError, cycleError || order.join(' -> '));
check('13 systems represented', new Set(original.requirements.map((r) => r.system).concat(['M01'])).size === 13, [...new Set(original.requirements.map((r) => r.system))]);
check('13 BOSS decisions unique', backlog.bossDecisions.length === 13 && new Set(backlog.bossDecisions.map((x) => x.id)).size === 13, backlog.bossDecisions.length);
check('7 BOSS decision groups cover 13 decisions', backlog.bossDecisionGroups?.length === 7 && new Set(backlog.bossDecisionGroups.flatMap((g) => g.decisionIds)).size === 13, backlog.bossDecisionGroups?.length);

check('20 known issues recorded', backlog.knownIssues === 20, backlog.knownIssues);
check('20 known issues mapped to stages', Array.isArray(backlog.issueMapping) && backlog.issueMapping.length === 20 && new Set(backlog.issueMapping.map((x) => x.id)).size === 20, backlog.issueMapping?.length);
check('issue stage ids 1..5', Array.isArray(backlog.issueMapping) && backlog.issueMapping.every((x) => Number.isInteger(x.stage) && x.stage >= 1 && x.stage <= 5), backlog.issueMapping?.map((x) => x.stage));

check('4 known dependency cycles recorded', backlog.cycles === 4, backlog.cycles);
check('phase1 freeze task matches acceptance status', backlog.phase1Tasks.some((t) => t.id === 'P1-T06' && t.status === (accepted ? 'DONE' : 'BLOCKED')), backlog.phase1Tasks);
check('phase1 regression task done', backlog.phase1Tasks.some((t) => t.status === 'DONE' && /回归|测试/i.test(t.title)), backlog.phase1Tasks);
const stageTotals = Object.values(backlog.stages).reduce((n, s) => n + s.requirements, 0);
check('canonical unique scopes=78', backlog.canonical?.total === 78 && backlog.canonical?.scopes?.length === 78, backlog.canonical?.total);
check('canonical maps all 87 raw records', backlog.canonical?.scopes?.flatMap((x) => x.reqIds).length === 87 && new Set(backlog.canonical.scopes.flatMap((x) => x.reqIds)).size === 87, backlog.canonical?.scopes?.flatMap((x) => x.reqIds).length);
check('canonical status counts sum to 78', Object.values(backlog.canonical?.byStatus || {}).reduce((n, x) => n + x, 0) === 78, backlog.canonical?.byStatus);
check('canonical open scopes=62', backlog.canonical?.scopes?.filter((x) => x.status !== 'DONE').length === 62, backlog.canonical?.scopes?.filter((x) => x.status !== 'DONE').length);

check('stage requirement totals=87', stageTotals === 87, stageTotals);
const statusCounts = backlog.requirements.byStatus;
const result = {
  schemaVersion: 1,
  generatedAt: new Date().toISOString(),
  branch: cp.execFileSync('git', ['-C', root, 'rev-parse', '--abbrev-ref', 'HEAD'], { encoding: 'utf8' }).trim(),
  head: cp.execFileSync('git', ['-C', root, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
  checks,
  passed: checks.filter((c) => c.ok).length,
  failed: checks.filter((c) => !c.ok).length,
  total: checks.length,
  statusCounts,
};
fs.writeFileSync(path.join(root, 'docs', 'evidence', 'MULTI-1.0-PHASE1-VALIDATION.json'), JSON.stringify(result, null, 2));
console.log(JSON.stringify({ passed: result.passed, failed: result.failed, total: result.total, failedChecks: checks.filter((c) => !c.ok) }, null, 2));
if (result.failed > 0) process.exitCode = 1;
