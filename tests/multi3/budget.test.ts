import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { BudgetService } from '../../src/core/multi3/budget';
import { openMulti3Db } from '../../src/core/multi3/db';
import { RuntimeSettingsService } from '../../src/core/multi3/settings3';

async function main() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'm3-budget-'));
  const dbPath = path.join(root, 'db.sqlite');
  const db = openMulti3Db(dbPath);
  new RuntimeSettingsService(db).save({ globalBudgetUsd: 100 });
  const budgets = new BudgetService(db);
  const first = budgets.reserve('p1', 'r1', 60);
  assert.ok(first.reservationId);
  assert.throws(() => budgets.reserve('p1', 'r2', 60), /GLOBAL_BUDGET_EXCEEDED/);
  assert.equal(budgets.reserve('p1', 'r1', 60).reservationId, first.reservationId);
  budgets.settle(first.reservationId, 55);
budgets.settle(first.reservationId, 55);
assert.throws(() => budgets.settle(first.reservationId, 66), /RESERVATION_ALREADY_SETTLED/);
  assert.equal(budgets.remaining('p1'), 45);
  assert.throws(() => budgets.reserve('p1', 'r3', 50), /GLOBAL_BUDGET_EXCEEDED/);
  const project = budgets.reserve('p2', 'r4', 40);
  assert.ok(project.reservationId);
  budgets.release(project.reservationId);
budgets.release(project.reservationId);
  assert.equal(budgets.remaining('p2'), 45);
  const pauseDb = openMulti3Db(path.join(root, 'pause.sqlite'));
  const pause = new BudgetService(pauseDb);
  new RuntimeSettingsService(pauseDb).save({ globalBudgetUsd: 100, autoPause: true });
  const full = pause.reserve('pause', 'full', 100);
  pause.settle(full.reservationId, 100);
  assert.equal(pause.status('pause').paused, true);
  assert.throws(() => pause.reserve('pause', 'paused', 1), /BUDGET_PAUSED/);
  new RuntimeSettingsService(pauseDb).save({ globalBudgetUsd: 200, autoPause: true });
  assert.equal(pause.status('pause').paused, false);
  assert.ok(pause.reserve('pause', 'recovered', 1).reservationId);
  pauseDb.close();
  db.close();
  const racePath = path.join(root, 'race.sqlite');
  const raceDb = openMulti3Db(racePath);
  new RuntimeSettingsService(raceDb).save({ globalBudgetUsd: 100 });
  raceDb.close();

  // Two independent OS processes race for the same 100 budget; SQLite immediate transaction must let only one reserve 60.
  const script = `const {openMulti3Db}=require(${JSON.stringify(path.resolve(__dirname, '../../src/core/multi3/db.js'))});const {BudgetService}=require(${JSON.stringify(path.resolve(__dirname, '../../src/core/multi3/budget.js'))});const db=openMulti3Db(${JSON.stringify(racePath)});try{new BudgetService(db).reserve('race','k-'+process.argv[1],60);console.log('OK');process.exit(0)}catch(e){console.error(e.message);process.exit(1)}`;
  const run = (key: string) => new Promise<number>((resolve, reject) => {
    const child = spawn(process.execPath, ['-e', script, key], { stdio: 'pipe', windowsHide: true });
    let err = '';
    child.stderr.on('data', d => err += String(d));
    child.on('close', code => { if (code !== 0 && !/GLOBAL_BUDGET_EXCEEDED/.test(err)) reject(new Error(err)); else resolve(code ?? 1); });
  });
  const codes = await Promise.all([run('a'), run('b')]);
  assert.deepEqual(codes.sort(), [0, 1]);
  const final = openMulti3Db(racePath);
  assert.equal((final.prepare("SELECT COUNT(*) AS n FROM budget_reservations WHERE project_id='race'").get() as any).n, 1);
  final.close();
  console.log(JSON.stringify({ ok: true, firstReserved: 60, blockedSecond: true, settledRemaining: 45, raceCodes: codes }, null, 2));
}
main().catch(error => { console.error(error); process.exit(1); });
