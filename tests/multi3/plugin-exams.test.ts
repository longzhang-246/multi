import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openMulti3Db } from '../../src/core/multi3/db';
import { PluginExamService } from '../../src/core/multi3/plugin-exams';
import { PluginRegistry } from '../../src/core/multi3/plugins';

async function main() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'm3-pexam-'));
  const db = openMulti3Db(path.join(root, 'db.sqlite'));
  const pkg = path.join(root, 'pkg'); fs.mkdirSync(pkg);
  const entry = path.join(pkg, 'entry.js'); fs.writeFileSync(entry, 'exports.run = async () => 1;');
  const helper = path.join(pkg, 'helper.js'); fs.writeFileSync(helper, 'module.exports = 1;');
  const depDir = path.join(pkg, 'node_modules', 'dep'); fs.mkdirSync(depDir, { recursive: true }); fs.writeFileSync(path.join(depDir, 'index.js'), 'module.exports = 1;');
  const plugins = new PluginRegistry(db);
  plugins.install({ id: 'file-tool', name: 'File', version: '1.0.0', description: 'x', permissions: ['file.read'], entry });
  plugins.enable('file-tool');
  const exams = new PluginExamService(db);
  const checks = [{ name: 'functional', passed: true }, { name: 'file-safety', passed: true }, { name: 'timeout', passed: true, critical: false }];
  const result = exams.run('file-tool', entry, checks);
  assert.equal(result.passed, true); assert.ok(result.score >= 80);
  exams.assertQualified('file-tool', entry);
  fs.writeFileSync(path.join(depDir, 'index.js'), 'module.exports = 2;');
  assert.throws(() => exams.assertQualified('file-tool', entry), /PLUGIN_RE_EXAM_REQUIRED/);
  plugins.update({ id: 'file-tool', name: 'File', version: '1.0.1', description: 'x', permissions: ['file.read', 'file.write'], entry });
  assert.throws(() => exams.assertQualified('file-tool', entry), /PLUGIN_RE_EXAM_REQUIRED/);
  const failed = exams.run('file-tool', entry, [{ name: 'functional', passed: true }, { name: 'file-safety', passed: false, critical: true }]);
  assert.equal(failed.passed, false);
  assert.throws(() => exams.assertQualified('file-tool', entry), /PLUGIN_EXAM_INVALID|PLUGIN_RE_EXAM_REQUIRED/);
  console.log(JSON.stringify({ ok: true, firstScore: result.score, hashChangeInvalid: true, permissionChangeInvalid: true, criticalFailRejected: true }, null, 2));
  db.close();
}
main().catch(error => { console.error(error); process.exit(1); });
