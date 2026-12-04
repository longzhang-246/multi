import fs from 'node:fs';
import path from 'node:path';
export { canonicalJson, sha256 } from './json-hash';
import { M3_SCHEMA, M3_SCHEMA_VERSION } from './schema';

// better-sqlite3 does not currently ship @types in this repo; keep the boundary typed as Database.
const Database = require('better-sqlite3');

export type Multi3Db = any;

export function openMulti3Db(file: string): Multi3Db {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new Database(file);
  try {
    db.pragma('busy_timeout = 5000');
    db.pragma('foreign_keys = ON');
    db.transaction(() => {
      const metadata = db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='m3_meta'").get();
      if (metadata) {
        const version = db.prepare("SELECT value FROM m3_meta WHERE key='schema_version'").get();
        if (version && Number(version.value) !== M3_SCHEMA_VERSION) {
          throw new Error(`M3 schema version mismatch: ${Number(version.value)}`);
        }
      }
      db.exec(M3_SCHEMA);
      const assignmentColumns = db.prepare('PRAGMA table_info(reviewer_assignments)').all() as any[];
      if (!assignmentColumns.some(column => column.name === 'task_run_id')) db.exec('ALTER TABLE reviewer_assignments ADD COLUMN task_run_id TEXT REFERENCES task_runs(id)');
    }).immediate();
    db.pragma('journal_mode = WAL');
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}

export function transaction<T>(db: Multi3Db, fn: () => T): T {
  return db.transaction(fn).immediate();
}

export function now(): number {
  return Date.now();
}
