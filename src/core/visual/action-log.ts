import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { VisualAction, VisualActionType } from './types';
import { redactSecrets } from '../security';

function hashAction(prevHash: string, body: Omit<VisualAction, 'hash'>): string {
  return createHash('sha256')
    .update(prevHash)
    .update(JSON.stringify(body))
    .digest('hex');
}

/**
 * 追加式可视化操作日志。每条记录带 seq + prevHash + hash，可验证链式完整性。
 * 所有 data 在落盘前脱敏。
 */
export class VisualActionLog extends EventEmitter {
  readonly filePath: string;
  readonly sessionId: string;
  readonly agentId: string;
  private seq = 0;
  private prevHash = 'genesis';

  constructor(filePath: string, sessionId: string, agentId: string) {
    super();
    this.filePath = filePath;
    this.sessionId = sessionId;
    this.agentId = agentId;
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    this.loadTail();
  }

  private loadTail(): void {
    if (!fs.existsSync(this.filePath)) return;
    const lines = fs.readFileSync(this.filePath, 'utf8').split('\n').filter(Boolean);
    for (const line of lines) {
      try {
        const action = JSON.parse(line) as VisualAction;
        if (action.seq > this.seq) {
          this.seq = action.seq;
          this.prevHash = action.hash;
        }
      } catch {
        /* 丢弃损坏行 */
      }
    }
  }

  record(type: VisualActionType, data: unknown = {}): VisualAction {
    let safeData: unknown = {};
    try {
      safeData = JSON.parse(redactSecrets(JSON.stringify(data ?? {})));
    } catch {
      safeData = { redacted: 'unserializable' };
    }
    const body: Omit<VisualAction, 'hash'> = {
      seq: ++this.seq,
      sessionId: this.sessionId,
      agentId: this.agentId,
      type,
      at: new Date().toISOString(),
      data: safeData,
      prevHash: this.prevHash,
    };
    const action: VisualAction = { ...body, hash: hashAction(this.prevHash, body) };
    this.prevHash = action.hash;
    fs.appendFileSync(this.filePath, `${JSON.stringify(action)}\n`, 'utf8');
    this.emit('action', action);
    return action;
  }

  read(): VisualAction[] {
    if (!fs.existsSync(this.filePath)) return [];
    const result: VisualAction[] = [];
    for (const line of fs.readFileSync(this.filePath, 'utf8').split('\n')) {
      if (!line.trim()) continue;
      try {
        result.push(JSON.parse(line) as VisualAction);
      } catch {
        /* ignore */
      }
    }
    return result;
  }

  verify(): boolean {
    let prev = 'genesis';
    for (const action of this.read()) {
      const { hash, ...body } = action;
      if (body.prevHash !== prev) return false;
      if (hashAction(prev, body) !== hash) return false;
      prev = hash;
    }
    return true;
  }
}
