'use strict';

/**
 * Minimal stdio MCP server for WorkBuddy/CodeBuddy.
 * Exposes ArkCLI media generation + status as MCP tools.
 * No third-party SDK: JSON-RPC 2.0, one JSON object per line.
 */

const fs = require('node:fs');
const path = require('node:path');
const readline = require('node:readline');
const arkcli = require('./arkcli-media');

const SERVER_INFO = { name: 'arkcli-media-bridge', version: '1.0.0' };
const PROTOCOL_VERSION = '2024-11-05';

const TOOLS = [
  {
    name: 'ark_media_status',
    description: '查看本机 ArkCLI 登录状态、默认图片 Endpoint 和免费额度通道是否就绪。',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'ark_generate_media',
    description: '调用本机 ArkCLI 生成图片/视频/音频并保存到指定文件。免费优先：默认走免费图片 Endpoint；付费 Endpoint 必须 allow_paid=true 且用户已确认费用。生成前必须提供大脑审核 prompt_review。',
    inputSchema: {
      type: 'object',
      properties: {
        kind: { type: 'string', enum: ['image', 'video', 'audio'], description: '生成类型' },
        prompt: { type: 'string', description: '生成提示词' },
        output: { type: 'string', description: '输出文件路径，相对当前项目目录或绝对路径' },
        size: { type: 'string', description: '图片尺寸，例如 1K / 2K / 1920x1920' },
        ratio: { type: 'string', description: '视频比例，例如 16:9 / 9:16' },
        resolution: { type: 'string', description: '视频分辨率，例如 480p / 720p' },
        duration: { type: 'integer', description: '视频时长秒数' },
        model: { type: 'string', description: '可选的 Endpoint ID 或模型；不填使用默认免费图片 Endpoint' },
        allow_paid: { type: 'boolean', description: '只有用户明确同意按量费用时才设为 true' },
        prompt_review: {
          type: 'object',
          description: '大脑审核记录；没有审核不允许生成',
          properties: {
            approved: { type: 'boolean' },
            reviewer: { type: 'string' },
            reason: { type: 'string' },
          },
          required: ['approved', 'reviewer', 'reason'],
          additionalProperties: false,
        },
      },
      required: ['kind', 'prompt', 'output', 'prompt_review'],
      additionalProperties: false,
    },
  },
];

function send(payload) {
  process.stdout.write(`${JSON.stringify(payload)}\n`);
}

function result(id, value) {
  send({ jsonrpc: '2.0', id, result: value });
}

function error(id, code, message) {
  send({ jsonrpc: '2.0', id, error: { code, message } });
}

function textContent(value, isError = false) {
  return { content: [{ type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value, null, 2) }], isError };
}

async function callTool(name, args) {
  if (name === 'ark_media_status') {
    return textContent(arkcli.getArkcliStatus());
  }
  if (name === 'ark_generate_media') {
    const output = String(args?.output || '').trim();
    if (!output) return textContent('缺少 output 输出路径', true);
    const absolute = path.isAbsolute(output) ? output : path.resolve(process.cwd(), output);
    const spec = {
      kind: args.kind,
      prompt: args.prompt,
      size: args.size,
      ratio: args.ratio,
      resolution: args.resolution,
      duration: args.duration,
      model: args.model,
      allowPaid: args.allow_paid === true,
      promptReview: args.prompt_review,
    };
    const generated = await arkcli.generateArkcliMedia(spec, absolute);
    if (!generated.ok) return textContent(`生成失败：${generated.error}`, true);
    return textContent({ ok: true, path: absolute, bytes: generated.bytes, model: generated.model, kind: generated.kind, status: generated.status });
  }
  return textContent(`未知工具：${name}`, true);
}

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on('line', async (line) => {
  const raw = String(line || '').trim();
  if (!raw) return;
  let message;
  try {
    message = JSON.parse(raw);
  } catch {
    return error(null, -32700, 'Parse error');
  }
  const { id, method, params } = message;
  if (method === 'notifications/initialized' || method === 'initialized') return;
  if (method === 'initialize') {
    return result(id, {
      protocolVersion: params?.protocolVersion || PROTOCOL_VERSION,
      capabilities: { tools: {} },
      serverInfo: SERVER_INFO,
    });
  }
  if (method === 'ping') return result(id, {});
  if (method === 'tools/list') return result(id, { tools: TOOLS });
  if (method === 'tools/call') {
    try {
      const value = await callTool(String(params?.name || ''), params?.arguments || {});
      return result(id, value);
    } catch (err) {
      return result(id, textContent(`工具执行异常：${err?.message || err}`, true));
    }
  }
  if (method === 'shutdown') {
    result(id, {});
    process.exit(0);
  }
  if (id !== undefined) error(id, -32601, `Method not found: ${method}`);
});
rl.on('close', () => process.exit(0));
