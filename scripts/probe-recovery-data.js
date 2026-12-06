'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const [runtime, snapshot] = process.argv.slice(2).map((value) => path.resolve(value));
const { StateStore } = require(path.join(runtime, 'dist/src/core/store'));
const { migrateStateV2, rollbackStateV2 } = require(path.join(runtime, 'dist/src/core/migrate-v2'));
const lines = (file) => fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '').split(/\r?\n/).filter(Boolean);
const raw = lines(path.join(snapshot, 'events.jsonl'));
const state = JSON.parse(lines(path.join(snapshot, 'state.json')).join('\n'));
const tasks = new Map(state.tasks.map((task) => [task.id, task]));
const runs = new Map(state.runs.map((run) => [run.id, run]));
const indexed = new Map();
let unknownTask = 0;
let unknownRun = 0;
let taskLinked = 0;
let runLinked = 0;
for (const line of raw) {
  const event = JSON.parse(line);
  const records = indexed.get(event.seq) || [];
  records.push({ event, line });
  indexed.set(event.seq, records);
  if (event.taskId) {
    taskLinked++;
    if (!tasks.has(event.taskId)) unknownTask++;
  }
  if (event.runId) {
    runLinked++;
    if (!runs.has(event.runId)) unknownRun++;
  }
}
const collisions = [...indexed].filter(([, records]) => records.length > 1).map(([sequence, records]) => ({
  sequence,
  types: records.map(({ event }) => event.type),
  records: records.length,
  uniqueRaw: new Set(records.map(({ line }) => line)).size,
  associatedTasks: new Set(records.map(({ event }) => event.taskId).filter(Boolean)).size,
  associatedRuns: new Set(records.map(({ event }) => event.runId).filter(Boolean)).size,
  linkedTaskStatusHistory: records.map(({ event }) => event.taskId ? tasks.get(event.taskId)?.status || 'missing' : null),
}));
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'multi-migration-depth-'));
const dir = path.join(scratch, 'data');
const store = new StateStore(dir);
store.load();
store.createProject({ name: 'Migration fixture', rootPath: scratch, baseBranch: 'main' });
const statePath = path.join(dir, 'state.json');
const original = fs.readFileSync(statePath);
const rename = fs.renameSync;
let injected = false;
try {
  fs.renameSync = function (source, destination) {
    if (destination === statePath) {
      injected = true;
      throw new Error('Injected state commit failure');
    }
    return rename.call(this, source, destination);
  };
  assert.throws(() => migrateStateV2(dir), /Injected state commit failure/);
} finally {
  fs.renameSync = rename;
}
assert.equal(injected, true);
assert.deepEqual(fs.readFileSync(statePath), original);
const backup = fs.readdirSync(scratch).find((entry) => entry.startsWith('data.v1-backup-'));
assert.ok(backup);
rollbackStateV2(dir, path.join(scratch, backup));
assert.deepEqual(fs.readFileSync(statePath), original);
const afterRollback = fs.readdirSync(dir);
const originalNames = fs.readdirSync(path.join(scratch, backup));
const residualFiles = afterRollback.filter((name) => !originalNames.includes(name)).map((name) => name.replace(/\.\d+\.tmp$/, '.<pid>.tmp'));
const migration = migrateStateV2(dir);
assert.equal(migration.toVersion, 2);
rollbackStateV2(dir, migration.backupDir);
assert.deepEqual(fs.readFileSync(statePath), original);
const result = {
  formalCopyReadOnly: { projects: state.projects.length, tasks: tasks.size, events: raw.length, taskLinked, unknownTask, runLinked, unknownRun, collisions },
  isolatedMigration: { normalMigration: true, failedCommitInjected: injected, stateBytesRestored: true, residualFiles },
};
console.log(JSON.stringify(result, null, 2));
