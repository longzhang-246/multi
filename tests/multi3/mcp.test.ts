import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { openMulti3Db } from '../../src/core/multi3/db';
import { McpRegistry } from '../../src/core/multi3/mcp';

async function main() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'm3-mcp-'));
  const db = openMulti3Db(path.join(root, 'db.sqlite'));
  const registry = new McpRegistry(db);
  const server = http.createServer((req, res) => {
    let body = ''; req.on('data', c => body += c); req.on('end', () => {
      const request = JSON.parse(body);
      res.setHeader('content-type', 'application/json');
      if (request.params?.name === 'badid') { res.end(JSON.stringify({ jsonrpc: '2.0', id: 'wrong', result: {} })); return; }
      if (request.method === 'tools/list') { res.end(JSON.stringify({ jsonrpc: '2.0', id: request.id, result: { tools: [{name:'echo',permission:'mcp.echo',inputSchema:{type:'object',required:['value'],properties:{value:{type:'number'},mode:{type:'string',enum:['a','b']}}}}, {name:'slow'}, {name:'badid',permission:'mcp.echo'}] } })); return; }
      if (request.method === 'initialize') { res.end(JSON.stringify({ jsonrpc: '2.0', id: request.id, result: { protocolVersion: '2025-03-26', serverInfo: { name: 'demo' } } })); return; }
      if (request.params?.name === 'slow') { setTimeout(() => res.end(JSON.stringify({ jsonrpc: '2.0', id: request.id, result: { slow: true } })), 2000); return; }
      res.end(JSON.stringify({ jsonrpc: '2.0', id: request.id, result: { echo: request.params?.arguments?.value } }));
    });
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as any).port;
  registry.register({ id: 'demo', name: 'Demo', url: `http://127.0.0.1:${port}`, tools: [{ name: 'echo', permission: 'mcp.echo', inputSchema: { type: 'object', required: ['value'], properties: { value: { type: 'number' }, mode: { type: 'string', enum: ['a','b'] } } } }, { name: 'slow' }] });
  await assert.rejects(() => registry.call('demo', 'echo', { value: 1 }, []), /MCP_SERVER_DISABLED/);
  registry.enable('demo');
  assert.deepEqual(await registry.initialize('demo'), { protocolVersion: '2025-03-26', serverInfo: { name: 'demo' } });
  assert.equal((await registry.discover('demo'))[0].name, 'echo');
  assert.equal(registry.health('demo').tools, 3);
  await assert.rejects(() => registry.call('demo', 'badid', {}, ['mcp.echo']), /MCP_RESPONSE_ID_MISMATCH/);
  await assert.rejects(() => registry.call('demo', 'echo', { value: 1 }, []), /MCP_PERMISSION_DENIED:mcp.echo/);
  await assert.rejects(() => registry.call('demo', 'echo', {}, ['mcp.echo']), /MCP_INVALID_ARGUMENTS:value/);
  await assert.rejects(() => registry.call('demo', 'echo', { value: '42' }, ['mcp.echo']), /MCP_ARGUMENT_TYPE:value:number/);
  await assert.rejects(() => registry.call('demo', 'echo', { value: 1, mode: 'c' }, ['mcp.echo']), /MCP_ARGUMENT_ENUM:mode/);
  const result = await registry.call('demo', 'echo', { value: 42 }, ['mcp.echo']);
  assert.deepEqual(result, { echo: 42 });
  await assert.rejects(() => registry.call('demo', 'slow', {}, [], 200), /MCP_TIMEOUT/);
  let flaky = 0;
  const flakyServer = http.createServer((req, res) => { let raw=''; req.on('data',c=>raw+=c); req.on('end',()=>{ const body=JSON.parse(raw); res.setHeader('content-type','application/json'); if(body.method==='initialize'){res.end(JSON.stringify({jsonrpc:'2.0',id:body.id,result:{protocolVersion:'2025-03-26'}}));return;} flaky += 1; res.statusCode = flaky === 1 ? 500 : 200; res.end(JSON.stringify({ jsonrpc: '2.0', id: body.id, result: { flaky } })); }); });
  await new Promise<void>(resolve => flakyServer.listen(0, '127.0.0.1', resolve));
  registry.register({ id: 'flaky', name: 'Flaky', url: `http://127.0.0.1:${(flakyServer.address() as any).port}`, tools: [{ name: 'ping' }] });
  registry.enable('flaky');
  assert.deepEqual(await registry.callWithRetry('flaky', 'ping', {}, [], 2000, 2), { flaky: 2 });
  db.prepare('DELETE FROM mcp_sessions WHERE server_id=?').run('demo');
  assert.deepEqual(await registry.callWithRetry('demo', 'echo', { value: 7 }, ['mcp.echo'], 2000, 1), { echo: 7 });
  assert.equal(registry.health('demo').session.protocolVersion, '2025-03-26');
  flakyServer.close();
  const health = registry.health('demo');
  assert.equal(health.enabled, true); assert.equal(health.tools, 3); assert.equal(health.lastCallStatus, 'COMPLETED'); assert.equal(health.session.protocolVersion, '2025-03-26');
  registry.disable('demo');
  await assert.rejects(() => registry.call('demo', 'echo', {}, ['mcp.echo']), /MCP_SERVER_DISABLED/);
  server.close();
  console.log(JSON.stringify({ ok: true, echo: result, timeout: true, permissionDenied: true, disabled: true }, null, 2));
  db.close();
}
main().catch(error => { console.error(error); process.exit(1); });
