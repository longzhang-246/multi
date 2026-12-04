import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { HOST_EXECUTION_DENIED } from '../external-execution-policy';
import { Provider, ProviderHealth, ProviderResult, ProviderRunContext } from '../types';

export function listCodexModels(): Array<{ id: string; name: string }> { return []; }

export function findExecutable(): string | null {
  const explicit = process.env.CODEX_EXE;
  if (explicit && fs.existsSync(explicit)) return explicit;

  const base = path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'), 'OpenAI', 'Codex', 'bin');
  if (!fs.existsSync(base)) return null;
  const candidates: string[] = [];
  for (const entry of fs.readdirSync(base, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const candidate = path.join(base, entry.name, 'codex.exe');
    if (fs.existsSync(candidate)) candidates.push(candidate);
  }
  candidates.sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs);
  return candidates[0] || null;
}

export class CodexProvider implements Provider {
  readonly id = 'codex';
  readonly kind = 'codex' as const;

  constructor(_timeoutMs = 300000, _model?: string) {}

  async health(): Promise<ProviderHealth> {
    return {id:this.id,kind:this.kind,available:false,authenticated:false,reason:HOST_EXECUTION_DENIED};
  }

  async run(_ctx:ProviderRunContext): Promise<ProviderResult> {
    return {ok:false,summary:HOST_EXECUTION_DENIED,errorCode:'config',retryable:false};
  }
}
