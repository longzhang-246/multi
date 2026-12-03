import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import net from 'node:net';
import http from 'node:http';
import https from 'node:https';
import { Multi3Db, now } from './db';


function isPrivateIp(address: string): boolean {
  const ip = net.isIP(address);
  if (ip === 4) {
    const parts = address.split('.').map(Number);
    return parts[0] === 10 || parts[0] === 127 || parts[0] === 0 ||
      (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) ||
      (parts[0] === 192 && parts[1] === 168) ||
      (parts[0] === 169 && parts[1] === 254) ||
      (parts[0] === 100 && parts[1] >= 64 && parts[1] <= 127) ||
      (parts[0] === 198 && (parts[1] === 18 || parts[1] === 19));
  }
  if (ip === 6) {
    const value = address.toLowerCase();
    if (value.startsWith('::ffff:')) return true; // reject IPv4-mapped IPv6 fail-closed
    return value === '::1' || value === '::' || value.startsWith('fc') || value.startsWith('fd') || value.startsWith('fe8') || value.startsWith('fe9') || value.startsWith('fea') || value.startsWith('feb');
  }
  return false;
}
function allowLoopback(): boolean { return process.env.M3_MCP_ALLOW_LOOPBACK === '1'; }
export function assertMcpUrl(value: string): URL {
  let url: URL;
  try { url = new URL(value); } catch { throw new Error('MCP_URL_INVALID'); }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw new Error('MCP_URL_INVALID');
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host === 'metadata.google.internal') {
    if (!(allowLoopback() && host === 'localhost')) throw new Error('MCP_SSRF_BLOCKED');
  }
  if (net.isIP(host) && isPrivateIp(host)) {
    const loopback = host === '127.0.0.1' || host === '::1';
    if (!(allowLoopback() && loopback)) throw new Error('MCP_SSRF_BLOCKED');
  }
  return url;
}
export async function assertResolvedSafe(value: string): Promise<void> {
  const url = assertMcpUrl(value);
  if (net.isIP(url.hostname)) return;
  const resolved = await dns.lookup(url.hostname, { all: true, verbatim: true });
  if (!resolved.length) throw new Error('MCP_DNS_EMPTY');
  for (const item of resolved) {
    if (isPrivateIp(item.address) && !(allowLoopback() && (item.address === '127.0.0.1' || item.address === '::1'))) throw new Error('MCP_SSRF_BLOCKED');
  }
}


async function pinnedRequest(value: string, body: string, timeoutMs: number, signal?: AbortSignal): Promise<{ status: number; body: string }> {
  const url = assertMcpUrl(value);
  const resolved = await dns.lookup(url.hostname, { all: true, verbatim: true });
  if (!resolved.length) throw new Error('MCP_DNS_EMPTY');
  for (const item of resolved) if (isPrivateIp(item.address) && !(allowLoopback() && (item.address === '127.0.0.1' || item.address === '::1'))) throw new Error('MCP_SSRF_BLOCKED');
  const target = resolved[0];
  const client = url.protocol === 'https:' ? https : http;
  return await new Promise((resolve, reject) => {
    const request = client.request({
      protocol: url.protocol,
      hostname: target.address,
      family: target.family,
      port: url.port || (url.protocol === 'https:' ? 443 : 80),
      path: url.pathname + url.search,
      method: 'POST',
      headers: { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body), host: url.host },
      servername: url.hostname,
      signal,
      timeout: Math.max(100, timeoutMs)
    }, response => {
      if ((response.statusCode || 0) >= 300 && (response.statusCode || 0) < 400) { reject(new Error('MCP_REDIRECT_BLOCKED')); response.resume(); return; }
      let text = ''; response.setEncoding('utf8');
      response.on('data', chunk => { text += chunk; if (text.length > 4 * 1024 * 1024) request.destroy(new Error('MCP_RESPONSE_TOO_LARGE')); });
      response.on('end', () => resolve({ status: response.statusCode || 0, body: text }));
    });
    request.on('timeout', () => request.destroy(new Error('MCP_TIMEOUT')));
    request.on('error', reject);
    request.write(body); request.end();
  });
}

export interface McpServerInput { id: string; name: string; url: string; tools: Array<{ name: string; permission?: string; inputSchema?: unknown }>; permissions?: string[]; }

export class McpRegistry {
  private readonly runtimeEnabled: boolean;
  constructor(private readonly db: Multi3Db, options: { runtimeEnabled?: boolean } = {}) { this.runtimeEnabled = options.runtimeEnabled === true; }
  private assertRuntimeEnabled(): void { if (!this.runtimeEnabled) throw new Error('MCP_RUNTIME_DISABLED'); }

  register(input: McpServerInput): void {
    if (!input.id || !input.name) throw new Error('MCP_SERVER_INVALID');
    assertMcpUrl(input.url);
    if (!Array.isArray(input.tools) || !input.tools.length) throw new Error('MCP_TOOLS_REQUIRED');
    this.db.prepare('INSERT INTO mcp_servers (id,name,url,tools_json,permissions_json,enabled,created_at) VALUES (?,?,?,?,?,0,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name,url=excluded.url,tools_json=excluded.tools_json,permissions_json=excluded.permissions_json')
      .run(input.id, input.name, input.url, JSON.stringify(input.tools), JSON.stringify(input.permissions || []), now());
  }

  enable(id: string): void { this.setEnabled(id, true); }
  disable(id: string): void { this.setEnabled(id, false); }
  private setEnabled(id: string, enabled: boolean): void {
    const result = this.db.prepare('UPDATE mcp_servers SET enabled=? WHERE id=?').run(enabled ? 1 : 0, id);
    if (result.changes !== 1) throw new Error('MCP_SERVER_NOT_FOUND');
  }

  async discover(serverId: string, timeoutMs = 5000): Promise<any[]> {
    this.assertRuntimeEnabled();
    const server = this.db.prepare('SELECT * FROM mcp_servers WHERE id=?').get(serverId) as any;
    if (!server) throw new Error('MCP_SERVER_NOT_FOUND');
    if (!server.enabled) throw new Error('MCP_SERVER_DISABLED');
    if (!this.health(serverId).session) await this.initialize(serverId, timeoutMs);
    const controller = new AbortController(); const timer = setTimeout(() => controller.abort(), Math.max(100, timeoutMs));
    try {
      const response = await pinnedRequest(server.url, JSON.stringify({ jsonrpc: '2.0', id: crypto.randomUUID(), method: 'tools/list', params: {} }), timeoutMs, controller.signal);
      if (response.status < 200 || response.status >= 300) throw new Error(`MCP_HTTP_${response.status}`);
      const body = JSON.parse(response.body) as any;
      if (body.error) throw new Error(`MCP_ERROR:${body.error.message || 'tools/list'}`);
      const tools = Array.isArray(body.result?.tools) ? body.result.tools : [];
      this.db.prepare('UPDATE mcp_servers SET tools_json=? WHERE id=?').run(JSON.stringify(tools), serverId);
      return tools;
    } catch (error) { throw new Error(controller.signal.aborted ? 'MCP_TIMEOUT' : (error as Error).message); }
    finally { clearTimeout(timer); }
  }

  async initialize(serverId: string, timeoutMs = 5000): Promise<any> {
    this.assertRuntimeEnabled();
    const server = this.db.prepare('SELECT * FROM mcp_servers WHERE id=?').get(serverId) as any;
    if (!server) throw new Error('MCP_SERVER_NOT_FOUND');
    if (!server.enabled) throw new Error('MCP_SERVER_DISABLED');
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), Math.max(100, timeoutMs));
    try {
      const response = await pinnedRequest(server.url, JSON.stringify({ jsonrpc: '2.0', id: crypto.randomUUID(), method: 'initialize', params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'multi-ai-studio', version: '3.0' } } }), timeoutMs, controller.signal);
      if (response.status < 200 || response.status >= 300) throw new Error(`MCP_HTTP_${response.status}`);
      const body = JSON.parse(response.body) as any;
      if (body.error) throw new Error(`MCP_ERROR:${body.error.message || 'initialize'}`);
      this.db.prepare('INSERT INTO mcp_sessions (server_id,protocol_version,initialized_at) VALUES (?,?,?) ON CONFLICT(server_id) DO UPDATE SET protocol_version=excluded.protocol_version,initialized_at=excluded.initialized_at').run(serverId, String(body.result?.protocolVersion || 'unknown'), now());
      try { await pinnedRequest(server.url, JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }), timeoutMs, controller.signal); } catch { /* notification is best-effort */ }
      return body.result;
    } catch (error) { throw new Error(controller.signal.aborted ? 'MCP_TIMEOUT' : (error as Error).message); }
    finally { clearTimeout(timer); }
  }

  health(serverId: string): { serverId: string; enabled: boolean; tools: number; lastCallStatus: string | null; session: any } {
    const server = this.db.prepare('SELECT * FROM mcp_servers WHERE id=?').get(serverId) as any;
    if (!server) throw new Error('MCP_SERVER_NOT_FOUND');
    const last = this.db.prepare('SELECT status FROM mcp_calls WHERE server_id=? ORDER BY started_at DESC LIMIT 1').get(serverId) as any;
    const session = this.db.prepare('SELECT protocol_version AS protocolVersion,initialized_at AS initializedAt FROM mcp_sessions WHERE server_id=?').get(serverId) as any;
    return { serverId, enabled: Boolean(server.enabled), tools: JSON.parse(server.tools_json).length, lastCallStatus: last?.status || null, session: session || null };
  }

  list(): any[] { return this.db.prepare('SELECT id,name,url,enabled,tools_json,permissions_json FROM mcp_servers ORDER BY id').all().map((r: any) => ({ ...r, tools: JSON.parse(r.tools_json), permissions: JSON.parse(r.permissions_json), enabled: Boolean(r.enabled) })); }

  async callWithRetry(serverId: string, toolName: string, args: unknown, agentId: string, timeoutMs = 10000, attempts = 2): Promise<unknown> {
    if (!this.health(serverId).session) await this.initialize(serverId, timeoutMs);
    let last: Error | null = null;
    for (let attempt = 1; attempt <= Math.max(1, attempts); attempt += 1) {
      try { return await this.call(serverId, toolName, args, agentId, timeoutMs); }
      catch (error) {
        last = error as Error;
        const message = last.message;
        const transient = message.startsWith('MCP_HTTP_5') || message === 'fetch failed' || message.includes('ECONNRESET') || message.includes('ECONNREFUSED');
        if (!transient || attempt >= attempts) throw last;
        this.db.prepare('DELETE FROM mcp_sessions WHERE server_id=?').run(serverId);
        await this.initialize(serverId, timeoutMs);
      }
    }
    throw last || new Error('MCP_CALL_FAILED');
  }

  async call(serverId: string, toolName: string, args: unknown, agentId: string, timeoutMs = 10000, signal?: AbortSignal): Promise<unknown> {
    this.assertRuntimeEnabled();
    const server = this.db.prepare('SELECT * FROM mcp_servers WHERE id=?').get(serverId) as any;
    if (!server) throw new Error('MCP_SERVER_NOT_FOUND');
    if (!server.enabled) throw new Error('MCP_SERVER_DISABLED');
    const tools = JSON.parse(server.tools_json) as Array<{ name: string; permission?: string }>;
    const tool = tools.find(t => t.name === toolName);
    if (!tool) throw new Error('MCP_TOOL_NOT_FOUND');
    const required = Array.isArray((tool as any).inputSchema?.required) ? (tool as any).inputSchema.required : [];
    const missing = required.filter((key: string) => !args || typeof args !== 'object' || !(key in (args as any)));
    if (missing.length) throw new Error(`MCP_INVALID_ARGUMENTS:${missing.join(',')}`);
    const properties = (tool as any).inputSchema?.properties || {};
    for (const [key, schema] of Object.entries<any>(properties)) {
      if (!args || typeof args !== 'object' || !(key in (args as any))) continue;
      const value = (args as any)[key];
      const type = schema?.type;
      const ok = type === 'string' ? typeof value === 'string' : type === 'number' ? typeof value === 'number' : type === 'boolean' ? typeof value === 'boolean' : type === 'array' ? Array.isArray(value) : type === 'object' ? value !== null && typeof value === 'object' && !Array.isArray(value) : true;
      if (!ok) throw new Error(`MCP_ARGUMENT_TYPE:${key}:${type}`);
      if (Array.isArray(schema?.enum) && !schema.enum.includes(value)) throw new Error(`MCP_ARGUMENT_ENUM:${key}`);
    }
    const profile = this.db.prepare("SELECT permissions_json FROM agent_profiles WHERE agent_id=? AND exam_status='PASSED'").get(agentId) as any;
    if (!profile) throw new Error('MCP_IDENTITY_REQUIRED');
    const agentPermissions: string[] = JSON.parse(profile.permissions_json || '[]');
    const serverPermissions: string[] = JSON.parse(server.permissions_json || '[]');
    if (!tool.permission) throw new Error('MCP_TOOL_PERMISSION_UNDECLARED');
    if (!agentPermissions.includes(tool.permission) || !serverPermissions.includes(tool.permission)) throw new Error(`MCP_PERMISSION_DENIED:${tool.permission}`);
    const runId = crypto.randomUUID();
    this.db.prepare('INSERT INTO mcp_calls (id,server_id,tool,status,args_json,started_at) VALUES (?,?,?,?,?,?)').run(runId, serverId, toolName, 'RUNNING', JSON.stringify(args ?? null), now());
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), Math.max(100, timeoutMs));
    const abort = () => controller.abort();
    signal?.addEventListener('abort', abort, { once: true });
    try {
      const response = await pinnedRequest(server.url, JSON.stringify({ jsonrpc: '2.0', id: runId, method: 'tools/call', params: { name: toolName, arguments: args ?? {} } }), timeoutMs, signal);
      if (response.status < 200 || response.status >= 300) throw new Error(`MCP_HTTP_${response.status}`);
      const body = JSON.parse(response.body) as any;
      if (body.error) throw new Error(`MCP_ERROR:${body.error.message || JSON.stringify(body.error)}`);
      if (body.id !== runId) throw new Error('MCP_RESPONSE_ID_MISMATCH');
      this.db.prepare("UPDATE mcp_calls SET status='COMPLETED',result_json=?,ended_at=? WHERE id=?").run(JSON.stringify(body.result ?? null), now(), runId);
      return body.result;
    } catch (error) {
      const message = controller.signal.aborted ? (signal?.aborted ? 'MCP_CANCELLED' : 'MCP_TIMEOUT') : (error as Error).message;
      this.db.prepare('UPDATE mcp_calls SET status=?,error=?,ended_at=? WHERE id=?').run(message === 'MCP_TIMEOUT' ? 'TIMEOUT' : message === 'MCP_CANCELLED' ? 'CANCELLED' : 'FAILED', message, now(), runId);
      throw new Error(message);
    } finally { clearTimeout(timer); signal?.removeEventListener('abort', abort); }
  }
}
