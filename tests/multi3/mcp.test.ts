import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { openMulti3Db } from '../../src/core/multi3/db';
import { assertMcpUrl, assertResolvedSafe, McpRegistry } from '../../src/core/multi3/mcp';
process.env.M3_MCP_ALLOW_LOOPBACK = '1';

async function main() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'm3-mcp-'));
  const db = openMulti3Db(path.join(root, 'db.sqlite'));
  const registry = new McpRegistry(db, { runtimeEnabled: true });
  const disabled = new McpRegistry(db);
  await assert.rejects(() => disabled.discover('demo'), /MCP_RUNTIME_DISABLED/);
  for (const [id, permissions] of [['mcp-agent', ['mcp.echo']], ['mcp-denied', []]]) {
    db.prepare("INSERT INTO agents VALUES (?,?,?,'PASSED','[]')").run(id, id, 'developer');
    db.prepare("INSERT INTO agent_profiles (agent_id,provider,model,model_version,developer_score,tester_score,reviewer_score,documenter_score,role,permissions_json,exam_status,updated_at) VALUES (?,?,?,?,0,0,0,0,'developer',?,'PASSED',?)").run(id, 'scripted', 'fixture', '1', JSON.stringify(permissions), Date.now());
  }
  const server = http.createServer((req, res) => {
    let body = ''; req.on('data', c => body += c); req.on('end', () => {
      const request = JSON.parse(body);
      res.setHeader('content-type', 'application/json');
      if (request.params?.name === 'redirect') { res.statusCode=302; res.setHeader('location','http://169.254.169.254/latest/meta-data'); res.end(); return; }
      if (request.params?.name === 'badid') { res.end(JSON.stringify({ jsonrpc: '2.0', id: 'wrong', result: {} })); return; }
      if (request.method === 'tools/list') { res.end(JSON.stringify({ jsonrpc: '2.0', id: request.id, result: { tools: [{name:'redirect',permission:'mcp.echo'},{name:'echo',permission:'mcp.echo',inputSchema:{type:'object',required:['value'],properties:{value:{type:'number'},mode:{type:'string',enum:['a','b']}}}}, {name:'slow',permission:'mcp.echo'}, {name:'badid',permission:'mcp.echo'}, {name:'nodecl'}] } })); return; }
      if (request.method === 'initialize') { res.end(JSON.stringify({ jsonrpc: '2.0', id: request.id, result: { protocolVersion: '2025-03-26', serverInfo: { name: 'demo' } } })); return; }
      if (request.params?.name === 'slow') { setTimeout(() => res.end(JSON.stringify({ jsonrpc: '2.0', id: request.id, result: { slow: true } })), 2000); return; }
      res.end(JSON.stringify({ jsonrpc: '2.0', id: request.id, result: { echo: request.params?.arguments?.value } }));
    });
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as any).port;
  registry.register({ id: 'demo', name: 'Demo', url: `http://127.0.0.1:${port}`, permissions: ['mcp.echo'], tools: [{ name: 'redirect', permission: 'mcp.echo' }, { name: 'echo', permission: 'mcp.echo', inputSchema: { type: 'object', required: ['value'], properties: { value: { type: 'number' }, mode: { type: 'string', enum: ['a','b'] } } } }, { name: 'slow', permission: 'mcp.echo' }, { name: 'nodecl' }] });
  await assert.rejects(() => registry.call('demo', 'echo', { value: 1 }, 'mcp-agent'), /MCP_SERVER_DISABLED/);
  registry.enable('demo');
  assert.deepEqual(await registry.initialize('demo'), { protocolVersion: '2025-03-26', serverInfo: { name: 'demo' } });
  assert.ok((await registry.discover('demo')).some(tool => tool.name === 'echo'));
  assert.equal(registry.health('demo').tools, 5);
  await assert.rejects(() => registry.call('demo', 'badid', {}, 'mcp-agent'), /MCP_RESPONSE_ID_MISMATCH/);
  await assert.rejects(() => registry.call('demo', 'echo', { value: 1 }, 'mcp-denied'), /MCP_PERMISSION_DENIED:mcp.echo/);
  await assert.rejects(() => registry.call('demo', 'echo', {}, 'mcp-agent'), /MCP_INVALID_ARGUMENTS:value/);
  await assert.rejects(() => registry.call('demo', 'echo', { value: '42' }, 'mcp-agent'), /MCP_ARGUMENT_TYPE:value:number/);
  await assert.rejects(() => registry.call('demo', 'echo', { value: 1, mode: 'c' }, 'mcp-agent'), /MCP_ARGUMENT_ENUM:mode/);
  delete process.env.M3_MCP_ALLOW_LOOPBACK;
  assert.throws(() => assertMcpUrl('http://127.0.0.1'), /MCP_SSRF_BLOCKED/);
  assert.throws(() => assertMcpUrl('http://localhost'), /MCP_SSRF_BLOCKED/);
  assert.throws(() => assertMcpUrl('http://169.254.169.254/latest/meta-data'), /MCP_SSRF_BLOCKED/);
  assert.throws(() => assertMcpUrl('http://10.0.0.5'), /MCP_SSRF_BLOCKED/);
  assert.throws(() => assertMcpUrl('http://[::1]:8080'), /MCP_SSRF_BLOCKED/);
  assert.throws(() => assertMcpUrl('http://[::ffff:127.0.0.1]:8080'), /MCP_SSRF_BLOCKED/);
  assert.throws(() => assertMcpUrl('http://[::ffff:10.0.0.5]:8080'), /MCP_SSRF_BLOCKED/);
  await assert.rejects(() => assertResolvedSafe('http://127.0.0.1'), /MCP_SSRF_BLOCKED/);
  process.env.M3_MCP_ALLOW_LOOPBACK = '1';
  await assert.rejects(() => registry.call('demo', 'nodecl', {}, 'mcp-agent'), /MCP_TOOL_PERMISSION_UNDECLARED/);
  await assert.rejects(() => registry.call('demo', 'redirect', {}, 'mcp-agent'), /MCP_HTTP_302|fetch failed|redirect/i);
  const result = await registry.call('demo', 'echo', { value: 42 }, 'mcp-agent');
  assert.deepEqual(result, { echo: 42 });
  await assert.rejects(() => registry.call('demo', 'slow', {}, 'mcp-agent', 200), /MCP_TIMEOUT/);
  let flaky = 0;
  const flakyServer = http.createServer((req, res) => { let raw=''; req.on('data',c=>raw+=c); req.on('end',()=>{ const body=JSON.parse(raw); res.setHeader('content-type','application/json'); if(body.method==='initialize'){res.end(JSON.stringify({jsonrpc:'2.0',id:body.id,result:{protocolVersion:'2025-03-26'}}));return;} flaky += 1; res.statusCode = flaky === 1 ? 500 : 200; res.end(JSON.stringify({ jsonrpc: '2.0', id: body.id, result: { flaky } })); }); });
  await new Promise<void>(resolve => flakyServer.listen(0, '127.0.0.1', resolve));
  registry.register({ id: 'flaky', name: 'Flaky', url: `http://127.0.0.1:${(flakyServer.address() as any).port}`, permissions: ['mcp.echo'], tools: [{ name: 'ping', permission: 'mcp.echo' }] });
  registry.enable('flaky');
  assert.deepEqual(await registry.callWithRetry('flaky', 'ping', {}, 'mcp-agent', 2000, 2), { flaky: 2 });
  db.prepare('DELETE FROM mcp_sessions WHERE server_id=?').run('demo');
  assert.deepEqual(await registry.callWithRetry('demo', 'echo', { value: 7 }, 'mcp-agent', 2000, 1), { echo: 7 });
  assert.equal(registry.health('demo').session.protocolVersion, '2025-03-26');
  flakyServer.close();
  const health = registry.health('demo');
  assert.equal(health.enabled, true); assert.equal(health.tools, 5); assert.equal(health.lastCallStatus, 'COMPLETED'); assert.equal(health.session.protocolVersion, '2025-03-26');
  registry.disable('demo');
  await assert.rejects(() => registry.call('demo', 'echo', {}, 'mcp-agent'), /MCP_SERVER_DISABLED/);
  server.close();
  console.log(JSON.stringify({ ok: true, echo: result, timeout: true, permissionDenied: true, disabled: true }, null, 2));
  db.close();
}
main().catch(error => { console.error(error); process.exit(1); });
