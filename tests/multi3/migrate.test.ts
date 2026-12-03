import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openMulti3Db } from '../../src/core/multi3/db';
import { LegacyMigrator } from '../../src/core/multi3/migrate';

const sourceRepo = path.resolve(__dirname, '../../..');
const source = path.join(sourceRepo, 'tests', 'fixtures', 'legacy-state.json');
assert.equal(fs.existsSync(source), true, 'legacy sample missing');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'm3-migrate-'));
const sample = path.join(root, 'state.json');
fs.copyFileSync(source, sample);
const state = JSON.parse(fs.readFileSync(sample, 'utf8'));
const firstProject = state.projects[0].id;
state.events = [{ id: 'evt-1', type: 'project.created', data: { projectId: firstProject }, createdAt: new Date().toISOString() }];
state.messages = [{ id: 'msg-ui-1', projectId: firstProject, senderType: 'AI', senderId: 'ai-1', content: 'legacy hello', createdAt: new Date().toISOString() }];
fs.writeFileSync(sample, JSON.stringify(state));
const before = fs.readFileSync(sample);
const dbPath = path.join(root, 'multi3.db');
let db = openMulti3Db(dbPath);
const migrator = new LegacyMigrator(db, dbPath);
const dry = migrator.dryRun(sample);
assert.equal(dry.status, 'DRY_RUN');
assert.equal(dry.counts.projects, 15);
assert.equal(dry.counts.tasks, 128);
assert.equal(dry.counts.messages, 1);
assert.equal(dry.counts.usage, 679);
assert.equal(dry.counts.events, 1);
const report = migrator.migrate(sample);
assert.equal(report.status, 'MIGRATED', JSON.stringify(report));
assert.ok(report.backupPath && fs.existsSync(report.backupPath));
assert.equal((db.prepare("SELECT COUNT(*) AS n FROM chat_messages WHERE content='legacy hello'").get() as any).n, 1);
assert.equal((db.prepare('SELECT COUNT(*) AS n FROM legacy_usage').get() as any).n, 679);
assert.equal((db.prepare("SELECT COUNT(*) AS n FROM legacy_events WHERE id='evt-1'").get() as any).n, 1);
const history = { runs: (db.prepare('SELECT COUNT(*) AS n FROM task_runs').get() as any).n, tests: (db.prepare('SELECT COUNT(*) AS n FROM test_results').get() as any).n, reviews: (db.prepare('SELECT COUNT(*) AS n FROM reviews').get() as any).n };
assert.ok(history.runs > 0); assert.ok(history.tests > 0); assert.ok(history.reviews > 0);
const counts = {
  projects: (db.prepare('SELECT COUNT(*) AS n FROM projects').get() as any).n,
  tasks: (db.prepare('SELECT COUNT(*) AS n FROM plan_tasks').get() as any).n,
  legacyPlans: (db.prepare("SELECT COUNT(*) AS n FROM plan_versions WHERE status='DRAFT'").get() as any).n,
  fakeApprovals: (db.prepare('SELECT COUNT(*) AS n FROM plan_approvals').get() as any).n,
};
assert.equal(counts.projects, 15);
assert.ok(counts.tasks > 0);
assert.equal(counts.fakeApprovals, 0);
assert.equal(fs.readFileSync(sample).equals(before), true);
const second = migrator.migrate(sample);
assert.equal(second.status, 'MIGRATED');
assert.ok(second.issues.includes('DUPLICATE_SOURCE_ALREADY_MIGRATED'));
assert.equal((db.prepare('SELECT COUNT(*) AS n FROM legacy_usage').get() as any).n, 679);
assert.equal((db.prepare('SELECT COUNT(*) AS n FROM legacy_events').get() as any).n, 1);
db.close();
fs.copyFileSync(report.backupPath!, dbPath);
db = openMulti3Db(dbPath);
assert.equal((db.prepare('SELECT COUNT(*) AS n FROM projects').get() as any).n, 0);
console.log(JSON.stringify({ ok: true, dry: dry.counts, migrated: { ...counts, ...history }, rollbackProjects: 0, sourceUnchanged: true }, null, 2));
