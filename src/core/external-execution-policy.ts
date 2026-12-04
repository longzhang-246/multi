import fs from 'node:fs';
import path from 'node:path';

export function assertNoProtectedProjects(db: any, excludedProjectId = ''): void {
  if (db.prepare('SELECT 1 FROM projects WHERE id<>? LIMIT 1').get(excludedProjectId)) {
    throw new Error('EXTERNAL_EXECUTION_REQUIRES_OS_ISOLATION');
  }
}

/** Unrestricted legacy programs cannot be bounded by their working directory. */
export function assertLegacyExternalExecution(dataDir: string): void {
  const file=path.join(dataDir,'multi3.db');
  if (!fs.existsSync(file)) return;
  const Database=require('better-sqlite3');
  const db=new Database(file,{readonly:true,fileMustExist:true});
  try { assertNoProtectedProjects(db); } finally { db.close(); }
}
