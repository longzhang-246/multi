import assert from 'node:assert/strict';
import {fixture} from './plugin-fixture';

async function main(){const f=fixture('joint',['file-tool']);const c=f.gate.challenge(f.token,f.projectId,'file-tool'); const q={op:c.prompt.startsWith('Read')?'read':'hash',path:c.path};assert.equal(f.gate.answer(f.token,f.projectId,'file-tool',c.id,q).passed,true);assert.throws(()=>f.gate.answer(f.token,f.projectId,'file-tool',c.id,q),/CHALLENGE_INVALID/); f.db.close();}
main().catch(e=>{console.error(e);process.exitCode=1;});
