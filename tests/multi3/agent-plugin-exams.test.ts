import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fixture} from './plugin-fixture';

async function main(){const f=fixture('joint',['file-tool']);const c=f.gate.challenge(f.token,f.projectId,'file-tool'); const q={op:c.prompt.startsWith('Read')?'read':'hash',path:c.path};assert.equal(f.gate.answer(f.token,f.projectId,'file-tool',c.id,q).passed,true);assert.throws(()=>f.gate.answer(f.token,f.projectId,'file-tool',c.id,q),/CHALLENGE_INVALID/);
  assert.ok(fs.existsSync(path.join(f.base,'keys','agent-plugin-exam.key')),'joint key outside db');
  assert.equal((f.db.prepare("SELECT COUNT(*) AS n FROM m3_meta WHERE key='agent_plugin_exam_secret'").get() as any).n,0);
  f.db.prepare("UPDATE agent_plugin_exams SET credential=? WHERE plugin_id='file-tool'").run('00'.repeat(32));
  f.registry.disable('file-tool');f.registry.enable('file-tool');
  f.db.close();}
main().catch(e=>{console.error(e);process.exitCode=1;});
