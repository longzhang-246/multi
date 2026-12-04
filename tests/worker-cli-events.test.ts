import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
const { inspectEvents }=require(path.resolve('scripts/verify-windows-node.cjs'));

test('CLI event evidence rejects inner command failure and ignores model PASS messages', () => {
  const command={type:'item.completed',item:{type:'command_execution',exit_code:3,status:'failed',aggregated_output:'PASS'}};
  assert.equal(inspectEvents(JSON.stringify(command)).failed,true);
  const claimed=inspectEvents(JSON.stringify({type:'item.completed',item:{type:'agent_message',text:'PASS'}}));
  assert.equal(claimed.commands.length,0);
  assert.equal(inspectEvents(JSON.stringify({type:'item.failed',item:{type:'command_execution'}})).failed,true);
  assert.throws(()=>inspectEvents('invalid JSON'),SyntaxError);
  const genuine=inspectEvents(JSON.stringify({type:'item.completed',item:{type:'command_execution',exit_code:0,status:'completed',aggregated_output:'output'}}));
  assert.equal(genuine.failed,false);
  assert.equal(genuine.commands.length,1);
});
