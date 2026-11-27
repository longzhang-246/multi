'use strict';
Object.defineProperty(exports, '__esModule', { value: true });
exports.callMcpTool = callMcpTool;
exports.listMcpTools = listMcpTools;

const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawn } = require('node:child_process');

const ALLOWED = {
  'ppt-skill-bridge': ['generate_ppt'],
  arkcli: ['ark_media_status', 'ark_generate_media'],
};

function configCandidates() {
  return [
    path.join(process.env.USERPROFILE || '', '.workbuddy', 'mcp.json'),
    path.join(process.env.USERPROFILE || '', '.codebuddy', '.mcp.json'),
  ];
}

function loadServers() {
  const servers = {};
  for (const file of configCandidates()) {
    try {
      if (!fs.existsSync(file)) continue;
      const data = JSON.parse(fs.readFileSync(file, 'utf8'));
      Object.assign(servers, data.mcpServers || {});
    } catch { /* ignore */ }
  }
  return servers;
}

function commandFor(server) {
  if (server.command === 'node') return process.execPath;
  return server.command;
}

function parseResponses(text) {
  const lines = String(text || '').trim().split(/\r?\n/).filter(Boolean);
  const responses = [];
  for (const line of lines) {
    try { responses.push(JSON.parse(line)); } catch { /* next */ }
  }
  return responses;
}

async function listMcpTools(serverName) {
  const server = loadServers()[serverName];
  if (!server) throw new Error(`MCP server 未配置：${serverName}`);
  const output = await new Promise((resolve, reject) => {
    const child = spawn(commandFor(server), Array.isArray(server.args) ? server.args : [], {
      cwd: process.cwd(), windowsHide: true, shell: true,
      env: { ...process.env, ...(server.env || {}) },
    });
    let stdout = '';
    let stderr = '';
    let done = false;
    const timer = setTimeout(() => { if (!done) { done = true; child.kill(); reject(new Error('MCP 超时')); } }, 30000);
    child.stdout.on('data', (chunk) => { stdout += chunk.toString(); });
    child.stderr.on('data', (chunk) => { stderr += chunk.toString(); });
    child.on('error', (err) => { if (!done) { done = true; clearTimeout(timer); reject(err); } });
    child.on('close', () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      const responses = parseResponses(stdout);
      if (!responses.length) return reject(new Error(stderr || 'MCP 无响应'));
      const target = responses.find((item) => item.id === 2);
      if (!target) return reject(new Error(stderr || 'MCP tools/list 无响应'));
      resolve(target);
    });
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2024-11-05' } }) + '\n');
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} }) + '\n');
    child.stdin.end();
  });
  return output?.result?.tools || [];
}

async function callMcpTool(serverName, toolName, args, timeoutMs = 180000, cwd = process.cwd()) {
  if (!ALLOWED[serverName]?.includes(toolName)) {
    throw new Error(`不允许的 MCP 工具：${serverName}.${toolName}`);
  }
  const server = loadServers()[serverName];
  if (!server) throw new Error(`MCP server 未配置：${serverName}`);
  return await new Promise((resolve, reject) => {
    const child = spawn(commandFor(server), Array.isArray(server.args) ? server.args : [], {
      cwd, windowsHide: true, shell: true,
      env: { ...process.env, ...(server.env || {}) },
    });
    let stdout = '';
    let stderr = '';
    let done = false;
    const timer = setTimeout(() => {
      if (done) return;
      done = true;
      child.kill();
      reject(new Error('MCP 工具调用超时'));
    }, timeoutMs);
    child.stdout.on('data', (chunk) => { stdout += chunk.toString(); });
    child.stderr.on('data', (chunk) => { stderr += chunk.toString(); });
    child.on('error', (err) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      reject(new Error(`MCP 启动失败：${err.message}`));
    });
    child.on('close', (code) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      const responses = parseResponses(stdout);
      const parsed = responses.find((item) => item.id === 2) || responses[responses.length - 1];
      if (!parsed) return reject(new Error((stderr || stdout || `MCP 退出码 ${code}`).slice(0, 1000)));
      if (parsed.error) return reject(new Error(parsed.error.message || 'MCP 返回错误'));
      const content = parsed.result?.content?.[0]?.text;
      if (parsed.result?.isError) return reject(new Error(String(content || 'MCP 工具返回错误')));
      if (content == null) return reject(new Error('MCP 工具没有返回内容'));
      const data = (() => { try { return JSON.parse(content); } catch { return null; } })();
      resolve(data || { text: content });
    });
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2024-11-05' } }) + '\n');
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: toolName, arguments: args || {} } }) + '\n');
    child.stdin.end();
  });
}
