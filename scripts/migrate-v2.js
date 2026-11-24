#!/usr/bin/env node
'use strict';
/**
 * Explicit, user-initiated Schema v2 migration/rollback tool.
 * It is never called automatically by the desktop app.
 *
 * Usage:
 *   node scripts/migrate-v2.js <dataDir> [--dry-run]
 *   node scripts/migrate-v2.js <dataDir> --rollback <backupDir>
 */
const { migrateStateV2, rollbackStateV2 } = require('../dist/src/core/migrate-v2');

const args = process.argv.slice(2);
const dataDir = args[0];
if (!dataDir) {
  console.error('usage: node scripts/migrate-v2.js <dataDir> [--dry-run|--rollback <backupDir>]');
  process.exit(2);
}
try {
  if (args.includes('--rollback')) {
    const index = args.indexOf('--rollback');
    const backup = args[index + 1];
    if (!backup) throw new Error('--rollback requires a backupDir');
    rollbackStateV2(dataDir, backup);
    console.log(JSON.stringify({ ok: true, rolledBack: true, dataDir, backup }));
  } else {
    const report = migrateStateV2(dataDir, { dryRun: args.includes('--dry-run') });
    console.log(JSON.stringify({ ok: true, ...report }));
  }
} catch (error) {
  console.error(String(error && error.message || error));
  process.exit(1);
}
