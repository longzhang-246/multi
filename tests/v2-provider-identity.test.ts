import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { SettingsCenter } from '../src/core/settings-center';

test('selected agent execution carries a concrete providerId', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-v2-provider-id-'));
  try {
    const center = new SettingsCenter(dir);
    const selected = center.selectAgentExecution('planner');
    assert.ok(selected?.providerId);
    assert.ok(selected?.provider);
    assert.ok(selected?.model);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
