'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { randomUUID } = require('node:crypto');

const root = path.resolve(__dirname, '..');
const git = (...args) => execFileSync('git', ['-C', root, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const backlog = require('../docs/evidence/MULTI-1.0-PHASE1-BACKLOG.json');
const statePath = git('rev-parse', '--path-format=absolute', '--git-path', 'multi-construction.json');
const lockPath = statePath + '.lock';
const [command = 'status', first, second, third] = process.argv.slice(2);
const now = () => new Date().toISOString();

function initialize() {
  if (backlog.gate1Freeze?.status !== 'FROZEN') throw Error('Missing frozen GATE1 baseline');
  return {
    schema: 1,
    branch: git('branch', '--show-current'),
    baseline: backlog.gate1Freeze.baseline,
    frozenCommit: backlog.gate1Freeze.candidateCommit,
    startingCommit: git('rev-parse', 'HEAD'),
    instructions: 'docs/MULTI-1.0-FIVE-STAGE-MASTER-BASELINE.md',
    requirements: 'docs/MULTI-1.0-GATE1-FREEZE-CANDIDATE.md',
    phaseAcceptance: { 1: { status: 'ACCEPTED', commit: backlog.gate1Freeze.candidateCommit } },
    tasks: backlog.canonical.scopes.map(scope => ({
      id: scope.id, requirements: scope.reqIds, package: scope.workPackage,
      baselineStatus: scope.status, status: scope.status === 'DONE' ? 'HISTORICAL_DONE' : 'OPEN',
    })),
  };
}

function save(state) {
  const temporary = statePath + '.' + randomUUID();
  fs.writeFileSync(temporary, JSON.stringify(state, null, 2) + '\n', { flag: 'wx' });
  fs.renameSync(temporary, statePath);
}

function readyTasks(state) {
  const packages = new Map(backlog.packages.map(item => [item.id, item]));
  const accepted = (task) => ['DONE', 'HISTORICAL_DONE'].includes(task.status);
  return state.tasks.filter(task => {
    if (task.status !== 'OPEN') return false;
    const pkg = packages.get(task.package);
    if (!pkg) return false;
    for (let stage = 1; stage < pkg.stage; stage++) {
      if (state.phaseAcceptance[stage]?.status !== 'ACCEPTED') return false;
    }
    return pkg.deps.every(dependency =>
      (packages.get(dependency)?.stage === 1 && state.phaseAcceptance[1]?.status === 'ACCEPTED') ||
      state.tasks.filter(item => item.package === dependency).every(accepted));
  }).sort((a, b) => {
    const stage = task => packages.get(task.package).stage;
    const activePhase = Math.min(5, Object.keys(state.phaseAcceptance).length + 1);
    return Number(stage(b) === activePhase) - Number(stage(a) === activePhase) ||
      stage(a) - stage(b) || a.id.localeCompare(b.id);
  });
}

function committedEvidence(commit, evidence) {
  if (!commit || !evidence || !evidence.startsWith('docs/evidence/')) throw Error('Commit and evidence path are required');
  const hash = git('rev-parse', '--verify', commit + '^{commit}');
  git('merge-base', '--is-ancestor', hash, 'HEAD');
  git('cat-file', '-e', hash + ':' + evidence);
  return hash;
}

function claimNext(state) {
  const active = state.tasks.find(task => task.status === 'ACTIVE');
  if (active) return active;
  const next = readyTasks(state)[0];
  if (!next) return undefined;
  Object.assign(next, { status: 'ACTIVE', baseCommit: git('rev-parse', 'HEAD'), claimedAt: now() });
  return next;
}

function run() {
  if (command === 'status' && !fs.existsSync(statePath)) throw Error('Run init first');
  const state = fs.existsSync(statePath) ? JSON.parse(fs.readFileSync(statePath, 'utf8')) : initialize();
  if (state.branch !== git('branch', '--show-current')) throw Error('Queue belongs to another branch');
  if (state.baseline !== backlog.gate1Freeze?.baseline || state.frozenCommit !== backlog.gate1Freeze?.candidateCommit) {
    throw Error('Frozen baseline changed; reconcile the queue before continuing');
  }
  git('merge-base', '--is-ancestor', state.startingCommit, 'HEAD');
  if (command === 'init') {
    if (!fs.existsSync(statePath)) save(state);
  } else if (command === 'claim') {
    const next = claimNext(state);
    if (next) save(state);
    return next || { outcome: 'NO_READY_TASK' };
  } else if (['checkpoint', 'block', 'close', 'reopen'].includes(command)) {
    const task = state.tasks.find(item => item.id === first);
    if (!task) throw Error('Unknown task');
    if (command === 'reopen') {
      if (task.status !== 'BLOCKED' || !second) throw Error('Blocked task and recovery reason required');
      task.status = 'OPEN';
    } else {
      if (task.status !== 'ACTIVE' || !second) throw Error('Active task and reason or commit required');
      if (command === 'block') task.status = 'BLOCKED';
      if (command === 'close') {
        task.commit = committedEvidence(second, third);
        task.evidence = third;
        task.status = 'DONE';
      }
    }
    task.journal ??= [];
    task.journal.push({ at: now(), action: command, text: second, commit: git('rev-parse', 'HEAD') });
    const next = ['block', 'close'].includes(command) ? claimNext(state) : undefined;
    save(state);
    return { task, ...(next ? { next } : {}) };
  } else if (command === 'accept-phase') {
    const phase = Number(first);
    if (!Number.isInteger(phase) || phase < 2 || phase > 5 || !state.phaseAcceptance[phase - 1]) {
      throw Error('Prior phase acceptance is required');
    }
    const packages = backlog.packages.filter(item => item.stage === phase).map(item => item.id);
    if (state.tasks.some(task => packages.includes(task.package) && !['DONE', 'HISTORICAL_DONE'].includes(task.status))) {
      throw Error('Phase has unresolved requirements');
    }
    state.phaseAcceptance[phase] = { status: 'ACCEPTED', commit: committedEvidence(second, third), evidence: third };
    const next = claimNext(state);
    save(state);
    return { phase: state.phaseAcceptance[phase], next };
  } else if (command !== 'status') {
    throw Error('Unknown command: ' + command);
  }
  return { statePath, ...state, ready: readyTasks(state).map(task => task.id) };
}

let lock;
try {
  if (command !== 'status') lock = fs.openSync(lockPath, 'wx');
  console.log(JSON.stringify(run(), null, 2));
} catch (error) {
  console.error(error.code === 'EEXIST' ? 'Queue write lock exists; verify writer before recovery' : error.message);
  process.exitCode = 1;
} finally {
  if (lock !== undefined) {
    fs.closeSync(lock);
    fs.unlinkSync(lockPath);
  }
}
