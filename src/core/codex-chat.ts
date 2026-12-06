import { HOST_EXECUTION_DENIED } from './external-execution-policy';
export interface CodexChatResult {
  ok: boolean;
  content?: string;
  reason?: string;
  requestId: string;
  usage?: { inputTokens?: number; outputTokens?: number; calls?: number };
}

/** Read-only Codex CLI call for group chat; never writes to the project. */
export function chatWithCodex(input: {
  messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>;
  cwd: string;
  timeoutMs?: number;
  model?: string;
}): Promise<CodexChatResult> {
  const requestId = `codex_chat_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  return Promise.resolve({ok:false,reason:HOST_EXECUTION_DENIED,requestId});
}
