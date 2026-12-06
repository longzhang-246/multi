import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ConPtyTerminal } from '../src/core/visual/terminal';

test('direct terminal construction denies host execution before log directory creation', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'multi3-terminal-denial-'));
  const historyPath = path.join(root, 'must-not-exist', 'terminal.log');
  try {
    assert.throws(() => new ConPtyTerminal({
      cwd: root,
      shell: process.execPath,
      shellArgs: ['-e', 'require("fs").writeFileSync("escaped.txt","unsafe")'],
      historyPath,
    }), /EXTERNAL_EXECUTION_REQUIRES_OS_ISOLATION/);
    assert.deepEqual(fs.readdirSync(root), []);
  } finally {
    fs.rmdirSync(root);
  }
});
