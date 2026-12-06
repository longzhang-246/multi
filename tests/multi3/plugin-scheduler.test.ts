import assert from 'node:assert/strict';
import { PluginScheduler } from '../../src/core/multi3/plugin-scheduler';
import { fixture } from './plugin-fixture';

async function main() {
  const f = fixture('scheduler', ['file-tool', 'git-tool']);
  const row = f.db.prepare("SELECT json_extract(snapshot_json,'$.credentialId') AS credentialId FROM agent_profile_history WHERE agent_id='dev' ORDER BY created_at DESC LIMIT 1").get() as any;
  assert.ok(row?.credentialId, 'dev credential missing');
  const scheduler = new PluginScheduler(f.db);
  const file = scheduler.candidates({ agentId: 'dev', provider: 'scripted', model: 'fixture', modelVersion: '1', credentialId: row.credentialId, taskType: 'file' });
  assert.deepEqual(file.map(c => c.pluginId), ['file-tool']);
  const code = scheduler.candidates({ agentId: 'dev', provider: 'scripted', model: 'fixture', modelVersion: '1', credentialId: row.credential_id, taskType: 'code' });
  assert.ok(code.every(c => ['file-tool','git-tool','test-runner'].includes(c.pluginId)));
  const wrongModel = scheduler.candidates({ agentId: 'dev', provider: 'scripted', model: 'fixture', modelVersion: '2', credentialId: row.credential_id, taskType: 'code' });
  assert.equal(wrongModel.length, 0);
  console.log(JSON.stringify({ ok: true, file: file.map(c => c.pluginId), code: code.map(c => c.pluginId) }, null, 2));
  f.db.close();
}
main().catch(error => { console.error(error); process.exit(1); });
