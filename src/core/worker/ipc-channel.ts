export type IpcChannel = 'heartbeat' | 'control' | 'task';

export interface IpcMessage {
  schemaVersion?: number;
  type: string;
  channel?: IpcChannel;
  sequence?: number;
  requestId?: string;
  taskId?: string;
  workerId?: string;
}

export interface IpcAcceptResult {
  accepted: boolean;
  duplicate: boolean;
  stale: boolean;
  reason?: string;
}

/**
 * 每通道独立 sequence；requestId 幂等；终态后拒绝旧 heartbeat/progress。
 */
export class IpcChannelState {
  private readonly lastSequence = new Map<IpcChannel, number>();
  private readonly seenRequestIds = new Set<string>();
  private readonly terminalTasks = new Set<string>();

  accept(message: IpcMessage): IpcAcceptResult {
    const channel = message.channel || (message.type === 'heartbeat' ? 'heartbeat' : message.type.startsWith('task.') ? 'task' : 'control');
    const sequence = Number(message.sequence);
    const last = this.lastSequence.get(channel) || 0;
    if (Number.isFinite(sequence) && sequence > 0 && sequence <= last) {
      return { accepted: false, duplicate: true, stale: true, reason: `old ${channel} sequence ${sequence} <= ${last}` };
    }
    if (Number.isFinite(sequence) && sequence > 0) this.lastSequence.set(channel, sequence);
    const key = `${message.taskId || ''}:${message.requestId || ''}`;
    if (message.type === 'task.result' || message.type === 'task.error') {
      if (message.requestId && this.seenRequestIds.has(key)) {
        return { accepted: false, duplicate: true, stale: false, reason: `duplicate result ${key}` };
      }
      if (message.requestId) this.seenRequestIds.add(key);
      if (message.taskId) this.terminalTasks.add(message.taskId);
      return { accepted: true, duplicate: false, stale: false };
    }
    if (message.taskId && this.terminalTasks.has(message.taskId) &&
      (message.type === 'heartbeat' || message.type === 'phase' || message.type === 'task.progress')) {
      return { accepted: false, duplicate: false, stale: true, reason: `task ${message.taskId} already terminal` };
    }
    return { accepted: true, duplicate: false, stale: false };
  }

  isTerminal(taskId: string): boolean { return this.terminalTasks.has(taskId); }
  reset(): void { this.lastSequence.clear(); this.seenRequestIds.clear(); this.terminalTasks.clear(); }
}
