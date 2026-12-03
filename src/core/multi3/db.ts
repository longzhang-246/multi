import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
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

export function canonicalJson(value: unknown): string {
  const sort = (v: any): any => {
    if (Array.isArray(v)) return v.map(sort);
    if (v && typeof v === 'object') {
      const out: Record<string, any> = Object.create(null);
      for (const key of Object.keys(v).sort()) out[key] = sort(v[key]);
      return out;
    }
    return v;
  };
  return JSON.stringify(sort(value));
}

export function sha256(value: string | Buffer): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

export function transaction<T>(db: Multi3Db, fn: () => T): T {
  return db.transaction(fn).immediate();
}

export function now(): number {
  return Date.now();
}
