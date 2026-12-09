import http from 'node:http';
import crypto from 'node:crypto';
import { assertHostExecutionDisabled } from './external-execution-policy';
import fs from 'node:fs';

export interface WorkBuddyGateway {
  baseUrl: string;
  token: string;
  close: () => void;
}

const DEFAULT_CLI = 'C:\\Users\\user\\AppData\\Local\\manju-tools\\node20\\codebuddy.cmd';
const MODELS = ['auto', 'glm-5v-turbo', 'glm-5.1', 'glm-5.0-turbo', 'glm-5.0', 'glm-4.7', 'kimi-k2.5', 'minimax-m2.7', 'deepseek-v3-2-volc'];

function cliPath(): string {
  return process.env.MDC_WORKBUDDY_CLI || DEFAULT_CLI;
}

async function runCli(model: string, prompt: string, _taskMode: boolean): Promise<{ content: string; usage?: { input_tokens?: number; output_tokens?: number; total_tokens?: number } }> {
  assertHostExecutionDisabled();
  const exe = cliPath();
  if (!fs.existsSync(exe)) throw new Error('WORKBUDDY_CLI_NOT_FOUND');
  const { spawn } = require('node:child_process') as typeof import('node:child_process');
  const os = require('node:os') as typeof import('node:os');
  // 提示词走 stdin，避免 Windows 命令行长度上限
  const args = ['/c', exe, '-p'];
  if (model && model !== 'auto') args.push('--model', model);
  const content = await new Promise<string>((resolve, reject) => {
    const child = spawn(process.env.ComSpec || 'cmd.exe', args, { cwd: os.tmpdir(), windowsHide: true });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => {
      try { child.kill(); } catch { /* ignore */ }
      reject(new Error('WORKBUDDY_TIMEOUT'));
    }, 180000);
    child.stdout?.on('data', (chunk) => { stdout += String(chunk); });
    child.stderr?.on('data', (chunk) => { stderr += String(chunk); });
    child.on('error', (error) => { clearTimeout(timer); reject(error); });
    child.on('close', () => {
      clearTimeout(timer);
      const text = stdout.trim();
      if (text) resolve(text);
      else reject(new Error(stderr.trim().slice(0, 200) || 'WORKBUDDY_LAUNCH_UNAVAILABLE'));
    });
    child.stdin?.end(prompt);
  });
  return { content };
}

export async function startWorkBuddyGateway(): Promise<WorkBuddyGateway | null> {
  if (!fs.existsSync(cliPath())) return null;
  const token = crypto.randomBytes(24).toString('hex');
  const server = http.createServer((req, res) => {
    const send = (status: number, body: unknown) => {
      res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(body));
    };
    if (req.headers.authorization !== `Bearer ${token}`) return send(401, { error: { message: 'unauthorized' } });
    const url = new URL(req.url || '/', 'http://127.0.0.1');
    if (req.method === 'GET' && url.pathname === '/v1/models') {
      return send(200, { object: 'list', data: MODELS.map((id) => ({ id, object: 'model', owned_by: 'workbuddy' })) });
    }
    if (req.method === 'POST' && (url.pathname === '/v1/chat/completions' || url.pathname === '/chat/completions')) {
      let raw = '';
      req.on('data', (chunk) => { raw += chunk; });
      req.on('end', async () => {
        try {
          const body = JSON.parse(raw || '{}');
          const messages = Array.isArray(body.messages) ? body.messages : [];
          const prompt = messages.map((message: any) => `${message.role || 'user'}: ${String(message.content || '')}`).join('\n\n');
          if (!prompt.trim()) return send(400, { error: { message: 'messages 不能为空' } });
          const taskMode = /返回协议：|只输出严格 JSON|"files"\s*:/.test(prompt);
          const result = await runCli(String(body.model || 'auto'), prompt, taskMode);
          return send(200, {
            id: `chatcmpl-wb-${Date.now().toString(36)}`,
            object: 'chat.completion',
            created: Math.floor(Date.now() / 1000),
            model: body.model || 'auto',
            choices: [{ index: 0, message: { role: 'assistant', content: result.content }, finish_reason: 'stop' }],
            usage: {
              prompt_tokens: result.usage?.input_tokens || 0,
              completion_tokens: result.usage?.output_tokens || 0,
              total_tokens: result.usage?.total_tokens || 0,
            },
          });
        } catch (error) {
          return send(502, { error: { message: (error as Error).message } });
        }
      });
      return;
    }
    return send(404, { error: { message: 'not found' } });
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve());
  });
  const address = server.address();
  if (!address || typeof address === 'string') return null;
  if (process.env.MDC_WORKBUDDY_MODELS === '1') {
    // Model discovery intentionally uses the CLI's fixed supported list.
  }
  return { baseUrl: `http://127.0.0.1:${address.port}/v1`, token, close: () => server.close() };
}
