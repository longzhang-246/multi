import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { startServer } from '../src/server';
import { tempDir } from './helpers';

test('exam decision API persists BOSS decision and updates capability policy', async () => {
  const dir = tempDir();
  const server = await startServer({ port: 0, baseDir: path.resolve(__dirname, '..', '..'), dataDir: path.join(dir, 'data') });
  try {
    const initial = await fetch(`${server.url}/api/exams`).then((response) => response.json()) as any;
    assert.ok(initial.units.length > 0);
    const unit = initial.units[0];
    const response = await fetch(`${server.url}/api/exams/decision`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ examUnitId: unit.examUnitId, decision: 'APPROVED', access: 'LIMITED', reason: '受控试点', actor: 'BOSS' }),
    });
    assert.equal(response.status, 200);
    assert.equal((await response.json() as any).decision.access, 'LIMITED');
    const after = await fetch(`${server.url}/api/exams`).then((r) => r.json()) as any;
    const changed = after.units.find((item: any) => item.examUnitId === unit.examUnitId);
    assert.equal(changed.bossDecision, 'APPROVED');
    assert.equal(changed.access, 'LIMITED');
    assert.ok(after.teams.length > 0);
    assert.ok(fs.existsSync(path.join(dir, 'data', 'exam-decisions.json')));
  } finally {
    await server.close().catch(() => undefined);
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
