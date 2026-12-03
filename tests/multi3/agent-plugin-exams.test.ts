import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { AuditLog } from '../../src/core/multi3/audit';
import { AgentPluginExamService } from '../../src/core/multi3/agent-plugin-exams';
import { openMulti3Db } from '../../src/core/multi3/db';
import { ExamService } from '../../src/core/multi3/governance';
import { PluginExamService } from '../../src/core/multi3/plugin-exams';
import { PluginRegistry } from '../../src/core/multi3/plugins';

async function main() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'm3-joint-'));
  const db = openMulti3Db(path.join(root, 'db.sqlite'));
  const audit = new AuditLog(db, path.join(root, 'anchor.json'));
  const pkg = path.join(root, 'pkg'); fs.mkdirSync(pkg);
  const entry = path.join(pkg, 'entry.js'); fs.writeFileSync(entry, 'exports.run = async () => 1;');
  const plugins = new PluginRegistry(db);
  plugins.install({ id: 'file-tool', name: 'File', version: '1.0.0', description: 'x', permissions: ['file.read'], entry });
  plugins.enable('file-tool');
  new PluginExamService(db).run('file-tool', entry, [{ name: 'security', passed: true }]);
  db.prepare("INSERT INTO agents VALUES ('a','A','developer','PASSED','[]')").run();
  const cred = new ExamService(db, audit).record('a', 'developer', 90, {}, { provider: 'scripted', model: 'm', modelVersion: 'v1' }).credentialId!;
  const joint = new AgentPluginExamService(db);
  const result = joint.run({ agentId: 'a', provider: 'scripted', model: 'm', modelVersion: 'v1', credentialId: cred, pluginId: 'file-tool', entryPath: entry, checks: [{ name: 'select', passed: true }, { name: 'permissions', passed: true }] });
  assert.equal(result.passed, true); assert.equal(result.scripted, true);
  joint.assertQualified({ agentId: 'a', provider: 'scripted', model: 'm', modelVersion: 'v1', credentialId: cred, pluginId: 'file-tool', entryPath: entry });
  assert.throws(() => joint.assertQualified({ agentId: 'a', provider: 'scripted', model: 'm', modelVersion: 'v2', credentialId: cred, pluginId: 'file-tool', entryPath: entry }), /JOINT_EXAM_REQUIRED|AGENT_CREDENTIAL_INVALID/);
  fs.writeFileSync(entry, 'exports.run = async () => 2;');
  assert.throws(() => joint.assertQualified({ agentId: 'a', provider: 'scripted', model: 'm', modelVersion: 'v1', credentialId: cred, pluginId: 'file-tool', entryPath: entry }), /PLUGIN_EXAM_INVALID|JOINT_RE_EXAM_REQUIRED/);
  console.log(JSON.stringify({ ok: true, exam: result, modelVersionIsolation: true, pluginHashInvalidation: true }, null, 2));
  db.close();
}
main().catch(error => { console.error(error); process.exit(1); });
