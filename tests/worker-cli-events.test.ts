import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
const { inspectEvents, buildProbeArguments }=require(path.resolve('scripts/verify-windows-node.cjs'));

test('CLI event evidence rejects inner command failure and ignores model PASS messages', () => {
  const command={type:'item.completed',item:{type:'command_execution',exit_code:3,status:'failed',aggregated_output:'PASS'}};
  assert.equal(inspectEvents(JSON.stringify(command)).failed,true);
  assert.equal(inspectEvents(JSON.stringify({...command,item:{...command.item,exit_code:null}})).failed,true);
  const claimed=inspectEvents(JSON.stringify({type:'item.completed',item:{type:'agent_message',text:'PASS'}}));
  assert.equal(claimed.commands.length,0);
  assert.equal(inspectEvents(JSON.stringify({type:'item.failed',item:{type:'command_execution'}})).failed,true);
  assert.throws(()=>inspectEvents('invalid JSON'),SyntaxError);
  const genuine=inspectEvents(JSON.stringify({type:'item.completed',item:{type:'command_execution',exit_code:0,status:'completed',aggregated_output:'output'}}));
  assert.equal(genuine.failed,false);
  assert.equal(genuine.commands.length,1);
});

test('non-interactive probe uses reviewed approvals and retains workspace sandbox on start and resume', () => {
  for(const thread of [undefined,'01234567-89ab-cdef-0123-456789abcdef']) {
    const args:string[]=buildProbeArguments('codex.js','gpt-6.1-sol',thread);
    const settings=args.flatMap((value,index)=>value==='--config'?[args[index+1]]:[]);
    assert.deepEqual(settings,['approval_policy="on-request"','approvals_reviewer="auto_review"']);
    assert.equal(args[args.indexOf('--sandbox')+1],'workspace-write');
    assert.equal(args[args.indexOf('--model')+1],'gpt-6.1-sol');
    assert.equal(args.at(-1),'-');
    if(thread) assert.deepEqual(args.slice(args.indexOf('resume')),['resume',thread,'-']);
    else assert.equal(args.includes('resume'),false);
  }
});
