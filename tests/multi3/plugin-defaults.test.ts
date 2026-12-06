import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openMulti3Db } from '../../src/core/multi3/db';
import { PluginRegistry } from '../../src/core/multi3/plugins';

test('default plugins are installed once, disabled, and never override existing state', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'm3-plugin-defaults-'));
  const db = openMulti3Db(path.join(dir, 'db.sqlite'));
  try {
    const registry = new PluginRegistry(db);
    assert.deepEqual(registry.ensureDefaults(), ['file-tool', 'git-tool', 'test-runner']);
    const rows = registry.list();
    assert.deepEqual(rows.map((row) => row.id), ['file-tool', 'git-tool', 'test-runner']);
    assert.ok(rows.every((row) => Number(row.enabled) === 0));
    const fileTool = rows.find((row) => row.id === 'file-tool');
    assert.deepEqual(JSON.parse(fileTool.manifest_json).permissions, ['file.read', 'file.write']);
    registry.enable('file-tool');
    assert.deepEqual(registry.ensureDefaults(), []);
    assert.equal(Number(registry.get('file-tool').enabled), 1);
  } finally {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
