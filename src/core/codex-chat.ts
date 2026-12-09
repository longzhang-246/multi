import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { assertHostExecutionDisabled } from './external-execution-policy';

export interface CodexChatResult {
  ok: boolean;
  content?: string;
  reason?: string;
  requestId: string;
  usage?: { inputTokens?: number; outputTokens?: number; calls?: number };
}

function findCodexExe(): string {
  try {
    const root = path.join(process.env.LOCALAPPDATA || '', 'OpenAI', 'Codex', 'bin');
    if (!fs.existsSync(root)) return '';
    let exe = '';
    let newest = 0;
    for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const candidate = path.join(root, entry.name, 'codex.exe');
      if (!fs.existsSync(candidate)) continue;
      const mtime = fs.statSync(candidate).mtimeMs;
      if (mtime > newest) { newest = mtime; exe = candidate; }
    }
    return exe;
  } catch {
    return '';
  }
}

/** Read-only Codex CLI call for group chat; never writes to the project. */
export async function chatWithCodex(input: {
  messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>;
  cwd: string;
  timeoutMs?: number;
  model?: string;
}): Promise<CodexChatResult> {
  const requestId = `codex_chat_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  try {
    assertHostExecutionDisabled();
  } catch (error) {
    return { ok: false, reason: (error as Error).message, requestId };
  }
  const exe = findCodexExe();
  if (!exe) return { ok: false, reason: 'Codex CLI 未安装', requestId };
  const prompt = input.messages
    .map((message) => (message.role === 'system' ? '要求：' + message.content : message.content))
    .join('\n\n');
  let workDir = '';
  try {
    workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mdc-codex-chat-'));
    const { stdout, stderr } = await new Promise<{ stdout: string; stderr: string }>((resolve, reject) => {
      const child = spawn(
        exe,
        ['exec', '--ephemeral', '--json', '--sandbox', 'read-only', '--skip-git-repo-check', '-C', workDir],
        { windowsHide: true },
      );
      let out = '';
      let err = '';
      const timer = setTimeout(() => {
        try { child.kill(); } catch { /* ignore */ }
        reject(new Error('CODEX_TIMEOUT'));
      }, input.timeoutMs || 120000);
      child.stdout?.on('data', (chunk) => { out += String(chunk); });
      child.stderr?.on('data', (chunk) => { err += String(chunk); });
      child.on('error', (error) => { clearTimeout(timer); reject(error); });
      child.on('close', () => { clearTimeout(timer); resolve({ stdout: out, stderr: err }); });
      child.stdin?.end(prompt);
    });
    const texts: string[] = [];
    for (const line of stdout.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed.startsWith('{')) continue;
      try {
        const event = JSON.parse(trimmed);
        if (event?.type === 'item.completed' && event?.item?.text) texts.push(String(event.item.text));
      } catch { /* ignore */ }
    }
    const content = texts.join('\n').trim();
    if (!content) {
      const reason = String(stderr || '').trim().slice(0, 200) || 'Codex 没有返回内容';
      return { ok: false, reason, requestId };
    }
    return { ok: true, content, requestId, usage: { calls: 1 } };
  } catch (error) {
    return { ok: false, reason: (error as Error).message, requestId };
  } finally {
    if (workDir) { try { fs.rmSync(workDir, { recursive: true, force: true }); } catch { /* ignore */ } }
  }
}
