export interface ControlResponse {
  type: string;
  requestId?: string;
  id?: string;
  ok?: boolean;
  summary?: string;
  [key: string]: unknown;
}

export type ControlSend = (message: Record<string, unknown>, timeoutMs: number) => Promise<ControlResponse>;

export interface ControlRequestOptions {
  timeoutMs?: number;
  maxAttempts?: number;
  requestId?: string;
}

export type ControlOutcomeState = 'PENDING' | 'RUNNING' | 'ACKNOWLEDGED' | 'FAILED' | 'BLOCKED' | 'OUTCOME_UNKNOWN' | 'RECONCILIATION_REQUIRED';

export interface ControlRecord {
  requestId: string;
  type: string;
  state?: ControlOutcomeState;
  attempts: number;
  startedAt: string;
  endedAt?: string;
  ok: boolean;
  error?: string;
}

/**
 * 独立 Control 通道：pause/resume/cancel。
 * 不参与 Task/Heartbeat sequence；ACK 由原 requestId 匹配。
 */
export class ControlChannelAdapter {
  private readonly cache = new Map<string, ControlResponse>();
  private readonly records: ControlRecord[] = [];

  reset(): void {
    this.cache.clear();
    this.records.length = 0;
  }

  recordsSnapshot(): ControlRecord[] { return this.records.map((record) => ({ ...record })); }

  async request(type: 'pause' | 'resume' | 'cancel', send: ControlSend, options: ControlRequestOptions = {}): Promise<ControlResponse> {
    const requestId = options.requestId || `control_${type}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const cached = this.cache.get(requestId);
    if (cached) return cached;
    const maxAttempts = Math.max(1, Math.min(3, options.maxAttempts ?? 1));
    const timeoutMs = Math.max(100, options.timeoutMs ?? 5000);
    const record: ControlRecord = { requestId, type, attempts: 0, state: 'PENDING', startedAt: new Date().toISOString(), ok: false };
    this.records.push(record);
    let lastError = '';
    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      record.attempts = attempt;
      record.state = 'RUNNING';
      try {
        const response = await send({ type, requestId, id: requestId }, timeoutMs);
        if ((response.requestId || response.id) !== requestId) {
          throw new Error(`ACK requestId mismatch: expected ${requestId}, got ${response.requestId || response.id || 'none'}`);
        }
        this.cache.set(requestId, response);
        record.ok = true;
        record.state = 'ACKNOWLEDGED';
        record.endedAt = new Date().toISOString();
        return response;
      } catch (error) {
        lastError = (error as Error).message;
        if (attempt === maxAttempts) break;
      }
    }
    record.endedAt = new Date().toISOString();
    record.error = lastError;
    record.state = 'OUTCOME_UNKNOWN';
    throw new Error(`Control ${type} failed/timeout: ${lastError}`);
  }
}
