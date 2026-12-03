import assert from 'node:assert/strict';
import {fixture} from './plugin-fixture';

async function main(){const f=fixture('gate',['file-tool']);const q={op:'list'};await assert.rejects(()=>f.registry.invokeProcessed('file-tool',q,['file.read']),/AUTHORIZATION_REQUIRED/);await assert.rejects(()=>f.registry.invoke('file-tool',q,async()=>true),/AUTHORIZATION_REQUIRED/);const g=f.gate.authorize(f.token,f.projectId,'file-tool',q);await f.gate.consume(f.token,f.projectId,'file-tool',q,g);await assert.rejects(()=>f.gate.consume(f.token,f.projectId,'file-tool',q,g),/GRANT_INVALID/); f.db.close();}
main().catch(e=>{console.error(e);process.exitCode=1;});
