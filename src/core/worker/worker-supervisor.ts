import { spawn, ChildProcess } from 'node:child_process';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import { findSuspendedLauncher } from '../exec';
import { ControlChannelAdapter } from './control-channel';
import { IpcEventLog } from './ipc-event-log';

export type WorkerProcessStatus = 'starting' | 'ready' | 'running' | 'paused' | 'exited' | 'failed';

export interface WorkerSupervisorOptions {
  workerId: string;
  runId?: string;
  taskId?: string;
  mainPath?: string;
  cwd?: string;
  env?: Record<string, string>;
  readyTimeoutMs?: number;
  heartbeatTimeoutMs?: number;
  isolateEnv?: boolean;
  ipcLogPath?: string;
  ipcEventSink?: (event: Record<string, unknown>) => void;
}

export interface WorkerMessage {
  type: string;
  workerId?: string;
  pid?: number;
  phase?: string;
  at?: string;
  startedAt?: string;
  id?: string;
  requestId?: string;
  sequence?: number;
  schemaVersion?: number;
  ok?: boolean;
  errorCode?: string;
  summary?: string;
  exitCode?: number;
  [key: string]: unknown;
}

export interface WorkerSnapshot {
  workerId: string;
  hostPid?: number;
  workerPid?: number;
  jobStatus: 'managed' | 'unknown' | 'exited';
  status: WorkerProcessStatus;
  phase: string;
  heartbeatAt?: string;
  lastError?: string;
}

/** WorkerHost PoC: SuspendedLauncher 持有 Job，Node Worker 通过 JSONL stdio 通信。 */
export class WorkerSupervisor extends EventEmitter {
  private child!: ChildProcess;
  private hostPid: number | undefined;
  private workerPid: number | undefined;
  private status: WorkerProcessStatus = 'starting';
  private phase = 'Starting';
  private heartbeatAt: string | undefined;
  private lastError: string | undefined;
  private readonly pending = new Map<string, { resolve: (value: WorkerMessage) => void; reject: (error: Error) => void; timer: NodeJS.Timeout }>();
  private stdoutBuffer = '';
  private lastSequence = 0;
  private readonly completedRequests = new Set<string>();
  private readonly seenResults = new Set<string>();
  private readonly control = new ControlChannelAdapter();
  private readonly ipcFile?: IpcEventLog;
  private generation = 1;
  private readonly ipcEventSink?: (event: Record<string, unknown>) => void;
  private instanceId = `gen_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  private readonly droppedAcks = new Set<string>();
  private readonly delayedAcks = new Map<string, number>();
  private readonly ipcLog: Array<Record<string, unknown>> = [];
  private stderr = '';
  private exited = false;

  private constructor(
    private readonly options: WorkerSupervisorOptions,
    private readonly launcher: string,
    private readonly mainPath: string,
  ) {
    super();
    this.ipcFile = options.ipcLogPath ? IpcEventLog.forPath(options.ipcLogPath) : undefined;
    this.ipcEventSink = options.ipcEventSink;
  }

  static async start(options: WorkerSupervisorOptions): Promise<WorkerSupervisor> {
    const launcher = findSuspendedLauncher();
    if (!launcher) throw new Error('SuspendedLauncher.exe 不存在');
    const mainPath = options.mainPath || path.resolve(__dirname, '..', '..', 'worker', 'worker-main.js');
    if (!fs.existsSync(mainPath)) throw new Error(`Worker main 不存在: ${mainPath}`);
    const worker = new WorkerSupervisor(options, launcher, mainPath);
    await worker.spawn();
    return worker;
  }

  snapshot(): WorkerSnapshot {
    this.checkAlive();
    return {
      workerId: this.options.workerId,
      hostPid: this.hostPid,
      workerPid: this.workerPid,
      jobStatus: this.status === 'exited' || this.status === 'failed' ? 'exited' : 'managed',
      status: this.status,
      phase: this.phase,
      heartbeatAt: this.heartbeatAt,
      lastError: this.lastError,
    };
  }

  async execute(command: 'sleep' | 'echo', payload: { sleepMs?: number; text?: string } = {}): Promise<WorkerMessage> {
    if (this.status !== 'ready' && this.status !== 'running' && this.status !== 'paused') {
      throw new Error(`Worker 不可执行: ${this.status}`);
    }
    const id = `req_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    return this.send({ type: 'execute', id, command, ...payload }, 30000);
  }

  async executeTask(payload: {
    task: Record<string, unknown>;
    workspacePath: string;
    artifactDir: string;
    provider: 'deepseek' | 'qwen' | 'openai' | 'codex' | 'scripted';
    taskId: string;
    runId?: string;
  }): Promise<WorkerMessage> {
    if (this.status !== 'ready' && this.status !== 'running' && this.status !== 'paused') {
      throw new Error(`Worker 不可执行: ${this.status}`);
    }
    const id = `req_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    return this.send({ type: 'executeTask', id, ...payload }, 300000);
  }

  getInstanceId(): string { return this.instanceId; }
  dropNextControlAck(requestId: string): void { this.droppedAcks.add(requestId); }
  delayNextControlAck(requestId: string, delayMs: number): void { this.delayedAcks.set(requestId, Math.max(0, delayMs)); }
  ipcLogSnapshot(): Array<Record<string, unknown>> { return this.ipcLog.map((item) => ({ ...item })); }
  pendingCount(): number { return this.pending.size; }
  async crash(): Promise<void> {
    const pid = this.workerPid;
    if (pid) process.kill(pid, 'SIGKILL');
  }
  async crashNatural(exitCode = 7): Promise<void> {
    this.child.stdin?.write(`${JSON.stringify({ type: 'crash', exitCode })}\n`);
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  injectIpcMessage(message: WorkerMessage): void { this.handleMessage(message); }
  closeStdout(): void { this.child.stdout?.destroy(); }
  interruptInput(): void { this.child.stdin?.destroy(); }
  triggerUncaught(): void { this.child.stdin?.write(`${JSON.stringify({ type: 'uncaught' })}\n`); }
  triggerUnhandled(): void { this.child.stdin?.write(`${JSON.stringify({ type: 'unhandled' })}\n`); }
  exportIpcLog(filePath: string): void {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, this.ipcLog.map((item) => JSON.stringify(item)).join('\n') + '\n', 'utf8');
  }
  controlRecords(): Array<Record<string, unknown>> { return this.control.recordsSnapshot() as unknown as Array<Record<string, unknown>>; }

  async pause(requestId?: string): Promise<void> {
    if (requestId && !requestId.startsWith(`${this.instanceId}:`)) throw new Error('stale control request generation');
    await this.control.request('pause', (message, timeoutMs) => this.send(message, timeoutMs), {
      timeoutMs: 5000, maxAttempts: 2, requestId: requestId || `${this.instanceId}:pause:${Date.now()}`,
    });
    this.status = 'paused';
    this.phase = 'Paused';
  }

  async resume(requestId?: string): Promise<void> {
    if (requestId && !requestId.startsWith(`${this.instanceId}:`)) throw new Error('stale control request generation');
    await this.control.request('resume', (message, timeoutMs) => this.send(message, timeoutMs), {
      timeoutMs: 5000, maxAttempts: 2, requestId: requestId || `${this.instanceId}:resume:${Date.now()}`,
    });
    this.status = 'ready';
    this.phase = 'Idle';
  }

  async cancel(requestId?: string): Promise<void> {
    if (requestId && !requestId.startsWith(`${this.instanceId}:`)) throw new Error('stale control request generation');
    await this.control.request('cancel', (message, timeoutMs) => this.send(message, timeoutMs), {
      timeoutMs: 5000, maxAttempts: 1, requestId: requestId || `${this.instanceId}:cancel:${Date.now()}`,
    });
  }

  async restart(): Promise<void> {
    await this.terminate();
    this.exited = false;
    this.status = 'starting';
    this.phase = 'Starting';
    this.stdoutBuffer = '';
    this.stderr = '';
    this.control.reset();
    this.instanceId = `gen_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    this.droppedAcks.clear();
    this.delayedAcks.clear();
    await this.spawn();
  }

  async shutdown(): Promise<void> {
    if (this.exited) throw new Error('worker already exited');
    const child = this.child;
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => finish(new Error('worker shutdown timeout')), 5000);
      const onClose = (code: number | null) => finish(code === 0 ? undefined : new Error('worker shutdown exit: ' + code));
      const finish = (error?: Error) => {
        clearTimeout(timer);
        child.off('close', onClose);
        if (error) reject(error);
        else resolve();
      };
      child.once('close', onClose);
      child.stdin?.write(JSON.stringify({ type: 'shutdown' }) + '\n', (error) => {
        if (error) finish(error);
      });
    });
  }

  async terminate(): Promise<void> {
    const pid = this.hostPid;
    if (this.exited && !pid) return;
    this.status = 'exited';
    this.phase = 'Completed';
    try {
      if (pid) {
        const killer = spawn('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
        await new Promise<void>((resolve) => {
          let settled = false;
          const finish = () => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            resolve();
          };
          const timer = setTimeout(() => {
            try { this.child.kill(); } catch { /* already gone */ }
            finish();
          }, 2000);
          timer.unref();
          killer.once('close', finish);
          killer.once('error', () => { try { this.child.kill(); } catch { /* ignore */ } finish(); });
        });
      } else {
        this.child.kill();
      }
    } finally {
      this.exited = true;
      for (const item of this.pending.values()) {
        clearTimeout(item.timer);
        item.reject(new Error('worker terminated'));
      }
      this.pending.clear();
      try { if (this.workerPid) process.kill(this.workerPid, 'SIGKILL'); } catch { /* already gone */ }
      try { if (this.hostPid) process.kill(this.hostPid, 'SIGKILL'); } catch { /* already gone */ }
      for (const stream of [this.child.stdin, this.child.stdout, this.child.stderr]) {
        try { stream?.destroy(); } catch { /* ignore */ }
      }
      try { this.child.unref(); } catch { /* ignore */ }
    }
  }

  private async spawn(): Promise<void> {
    this.child = spawn(this.launcher, [process.execPath, this.mainPath], {
      cwd: this.options.cwd || process.cwd(),
      env: this.options.isolateEnv
        ? { ...(this.options.env || {}), MDC_WORKER_ID: this.options.workerId }
        : { ...process.env, ...(this.options.env || {}), MDC_WORKER_ID: this.options.workerId },
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    const child=this.child, instanceId=this.instanceId;
    this.hostPid = this.child.pid;
    this.recordIpc({ type: 'worker.spawn', workerPid: this.hostPid, instanceId: this.instanceId, generation: this.generation });
    child.stdout?.on('data', (chunk: Buffer) => this.onStdout(chunk.toString('utf8')));
    child.stderr?.on('data', (chunk: Buffer) => {
      this.stderr += chunk.toString('utf8');
      if (this.stderr.length > 16000) this.stderr = this.stderr.slice(-16000);
    });
    child.stdin?.on('error', (error) => { this.lastError = error.message; });
    child.on('error', (error) => {
      if(this.child!==child||this.instanceId!==instanceId) return;
      this.fail(error.message);
    });
    child.stdin?.write(`${JSON.stringify({
      type: 'init',
      workerId: this.options.workerId,
      runId: this.options.runId,
      taskId: this.options.taskId,
    })}\n`);
    child.on('close', (code) => {
      if (this.child!==child||this.instanceId!==instanceId) return;
      if (this.exited) return;
      this.exited = true;
      this.recordIpc({ type: 'worker.exit', workerPid: this.workerPid, code, instanceId: this.instanceId, generation: this.generation });
      this.status = code === 0 ? 'exited' : 'failed';
      this.phase = this.status === 'failed' ? 'Failed' : 'Completed';
      if (code !== 0) this.lastError = `worker host exited ${code}: ${this.stderr.trim()}`;
      this.emit('exit', { code, workerPid: this.workerPid, hostPid: this.hostPid });
      for (const item of this.pending.values()) {
        clearTimeout(item.timer);
        item.reject(new Error(this.lastError || 'worker exited'));
      }
      this.pending.clear();
    });
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('worker ready timeout')), this.options.readyTimeoutMs ?? 15000);
      const onReady = (message: WorkerMessage) => {
        if (message.type !== 'ready') return;
        if (this.child!==child||this.instanceId!==instanceId) return;
        clearTimeout(timer);
        this.off('message', onReady);
        this.workerPid = message.pid;
        this.status = 'ready';
        this.phase = 'Idle';
        this.heartbeatAt = typeof message.startedAt === 'string' ? message.startedAt : undefined;
        this.emit('ready', message);
        resolve();
      };
      this.on('message', onReady);
    });
    child.on('exit', () => { /* close handles */ });
  }

  private send(message: Record<string, unknown>, timeoutMs: number): Promise<WorkerMessage> {
    if (this.exited) return Promise.reject(new Error('worker exited'));
    return new Promise((resolve, reject) => {
      const id = String(message.id || `req_${Date.now()}`);
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`worker request timeout: ${message.type}`));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      this.recordIpc({ direction: 'send', requestId: id, instanceId: this.instanceId, message, at: new Date().toISOString() });
      this.child.stdin?.write(`${JSON.stringify({ ...message, id, instanceId: this.instanceId })}\n`);
    });
  }

  private recordIpc(event: Record<string, unknown>): void {
    const enriched = { ...event, runId: this.options.runId, taskId: this.options.taskId, workerId: this.options.workerId, workerPid: this.workerPid, instanceId: this.instanceId, generation: this.generation };
    this.ipcLog.push(enriched);
    try { this.ipcFile?.append(enriched); this.ipcEventSink?.(enriched); }
    catch (error) { this.lastError = `ipc log failure: ${String(error)}`; this.emit('log-failure', error); }
  }

  private onStdout(text: string): void {
    this.stdoutBuffer += text;
    let index = this.stdoutBuffer.indexOf('\n');
    while (index >= 0) {
      const line = this.stdoutBuffer.slice(0, index).trim();
      this.stdoutBuffer = this.stdoutBuffer.slice(index + 1);
      if (line) {
        try {
          const message = JSON.parse(line) as WorkerMessage;
          this.handleMessage(message);
        } catch {
          this.lastError = `invalid worker stdout: ${line.slice(0, 200)}`;
        }
      }
      index = this.stdoutBuffer.indexOf('\n');
    }
  }

  private handleMessage(message: WorkerMessage): void {
    if (message.instanceId && message.instanceId !== this.instanceId) {
      this.recordIpc({ direction: 'drop-stale-instance', instanceId: message.instanceId, expected: this.instanceId, message, at: new Date().toISOString() });
      return;
    }
    if (message.type === 'heartbeat') {
      this.heartbeatAt = message.at;
      this.status = message.paused ? 'paused' : 'running';
      this.phase = message.phase || this.phase;
    }
    if (message.type === 'phase') {
      this.phase = message.phase || this.phase;
      this.status = 'running';
    }
    if (message.type === 'result' || message.type === 'task.result' || message.type === 'task.error' || message.type === 'paused' || message.type === 'resumed' || message.type === 'cancelled' || message.type === 'bye') {
      const id = String(message.requestId || message.id || '');
      if (!id) return;
      this.recordIpc({ direction: 'recv', requestId: id, instanceId: this.instanceId, message, at: new Date().toISOString() });
      if (this.droppedAcks.has(id)) {
        this.droppedAcks.delete(id);
        this.recordIpc({ direction: 'drop-ack', requestId: id, instanceId: this.instanceId, at: new Date().toISOString() });
        return;
      }
      const delayed = this.delayedAcks.get(id);
      if (delayed !== undefined) {
        this.delayedAcks.delete(id);
        this.recordIpc({ direction: 'delay-ack', requestId: id, instanceId: this.instanceId, delayMs: delayed, at: new Date().toISOString() });
        setTimeout(() => this.handleMessage(message), delayed);
        return;
      }
      if (this.seenResults.has(id)) return;
      this.seenResults.add(id);
      const pending = this.pending.get(id);
      if (pending) {
        clearTimeout(pending.timer);
        this.pending.delete(id);
        pending.resolve(message);
      }
    }
    this.emit('message', message);
  }

  private checkAlive(): void {
    if (this.workerPid) {
      try { process.kill(this.workerPid, 0); }
      catch { this.status = 'exited'; }
    }
  }

  private fail(message: string): void {
    this.status = 'failed';
    this.phase = 'Failed';
    this.lastError = message;
    this.exited = true;
    if (this.listenerCount('error')) this.emit('error', new Error(message));
    for (const item of this.pending.values()) {
      clearTimeout(item.timer);
      item.reject(new Error(message));
    }
    this.pending.clear();
  }
}
