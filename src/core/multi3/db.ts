import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { M3_SCHEMA } from './schema';

// better-sqlite3 does not currently ship @types in this repo; keep the boundary typed as Database.
const Database = require('better-sqlite3');

export type Multi3Db = any;

export function openMulti3Db(file: string): Multi3Db {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new Database(file);
  db.pragma('foreign_keys = ON');
  db.pragma('journal_mode = WAL');
  db.pragma('busy_timeout = 5000');
  db.exec(M3_SCHEMA);
  const current = Number(db.prepare("SELECT value FROM m3_meta WHERE key='schema_version'").get()?.value || 0);
  if (current !== 1) throw new Error(`M3 schema version mismatch: ${current}`);
  return db;
}

export function canonicalJson(value: unknown): string {
  const sort = (v: any): any => {
    if (Array.isArray(v)) return v.map(sort);
    if (v && typeof v === 'object') {
      const out: Record<string, any> = {};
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
  return db.transaction(fn)();
}

export function now(): number {
  return Date.now();
}
