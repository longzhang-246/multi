import fs from 'node:fs';
import path from 'node:path';
import net from 'node:net';
import readline from 'node:readline';
import { spawn, ChildProcessWithoutNullStreams } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { buildSafeEnv, redactSecrets } from '../security';
import { assertHostExecutionDisabled } from '../external-execution-policy';

export interface TerminalOptions {
  shell?: string;
  shellArgs?: string[];
  cwd: string;
  cols?: number;
  rows?: number;
  env?: Record<string, string>;
  historyPath?: string;
  maxHistoryChars?: number;
}

export interface TerminalExit {
  exitCode: number;
  signal?: number;
}

function findConPtyHost(): string {
  const candidates = [
    process.env.CONPTY_HOST_EXE,
    path.resolve(__dirname, '..', '..', '..', '..', 'tools', 'ConPtyHost.exe'),
    path.resolve(process.cwd(), 'tools', 'ConPtyHost.exe'),
  ].filter((value): value is string => Boolean(value));
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate;
  }
  throw new Error('ConPtyHost.exe 未找到；suspended ConPTY 模式不可用');
}

interface HostHandshake {
  port: number;
  pid: number;
}

/**
 * suspended ConPTY 终端。
 *
 * ConPtyHost 在 CreateProcessW(CREATE_SUSPENDED) 阶段加入 Job Object，
 * 然后才 ResumeThread；Node 侧只通过 TCP 通信，不再使用 node-pty。
 */
export class ConPtyTerminal extends EventEmitter {
  readonly shell: string;
  readonly cwd: string;
  readonly historyPath?: string;
  readonly ready: Promise<void>;
  pid = 0;
  hostPid = 0;

  private readonly maxHistoryChars: number;
  private readonly host: ChildProcessWithoutNullStreams;
  private readonly socket: net.Socket;
  private readonly pending: Buffer[] = [];
  private readonly cols: number;
  private readonly rows: number;
  private history = '';
  private disposed = false;
  private exitInfo: TerminalExit | null = null;
  private redactUntil = 0;
  private socketReady = false;
  private stderr = '';

  constructor(options: TerminalOptions) {
    super();
    assertHostExecutionDisabled();
    this.shell = options.shell || process.env.ComSpec || 'cmd.exe';
    this.cwd = fs.existsSync(options.cwd) ? options.cwd : process.cwd();
    this.maxHistoryChars = options.maxHistoryChars ?? 1024 * 1024;
    this.historyPath = options.historyPath;
    this.cols = Math.max(20, options.cols ?? 100);
    this.rows = Math.max(5, options.rows ?? 30);
    if (this.historyPath) {
      fs.mkdirSync(path.dirname(this.historyPath), { recursive: true });
      if (fs.existsSync(this.historyPath)) {
        try {
          this.history = fs.readFileSync(this.historyPath, 'utf8');
        } catch {
          this.history = '';
        }
      }
    }

    const env = buildSafeEnv(options.env);
    const exe = findConPtyHost();
    this.host = spawn(
      exe,
      ['--shell', this.shell, '--cwd', this.cwd, '--cols', String(this.cols), '--rows', String(this.rows)],
      {
        cwd: this.cwd,
        env,
        stdio: ['pipe', 'pipe', 'pipe'],
        windowsHide: true,
      },
    );
    this.host.stdin.end();
    this.hostPid = this.host.pid || 0;
    this.socket = new net.Socket();
    this.ready = this.start();
    this.ready.catch(() => this.finish(1));
  }

  private async start(): Promise<void> {
    const handshake = await this.readHandshake();
    this.pid = handshake.pid;
    await new Promise<void>((resolve, reject) => {
      const onError = (error: Error) => {
        this.socket.off('connect', onConnect);
        reject(error);
      };
      const onConnect = () => {
        this.socket.off('error', onError);
        this.socketReady = true;
        for (const frame of this.pending) this.socket.write(frame);
        this.pending.length = 0;
        resolve();
      };
      this.socket.once('error', onError);
      this.socket.once('connect', onConnect);
      this.socket.connect(handshake.port, '127.0.0.1');
    });

    this.socket.on('data', (chunk: Buffer) => this.onOutput(chunk.toString('utf8')));
    this.socket.on('error', (error) => {
      if (!this.disposed) this.stderr += `\n[socket] ${error.message}`;
    });
    this.socket.on('close', () => this.finish(0));
    this.host.on('exit', () => this.finish(this.exitInfo?.exitCode ?? 0));
  }

  private readHandshake(): Promise<HostHandshake> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`ConPtyHost 启动超时: ${this.stderr}`)), 12000);
      const rl = readline.createInterface({ input: this.host.stdout });
      this.host.stderr.on('data', (chunk: Buffer) => {
        this.stderr += chunk.toString('utf8');
      });
      this.host.once('error', (error) => {
        clearTimeout(timer);
        reject(error);
      });
      this.host.once('exit', (code) => {
        if (this.pid) return;
        clearTimeout(timer);
        reject(new Error(`ConPtyHost 提前退出 (${code}): ${this.stderr}`));
      });
      rl.once('line', (line) => {
        clearTimeout(timer);
        const match = line.trim().match(/^READY\s+(\d+)\s+(\d+)$/);
        if (!match) {
          reject(new Error(`ConPtyHost 协议错误: ${line}`));
          return;
        }
        resolve({ port: Number(match[1]), pid: Number(match[2]) });
      });
    });
  }

  get alive(): boolean {
    return !this.disposed;
  }

  get historyBytes(): number {
    return Buffer.byteLength(this.history, 'utf8');
  }

  snapshot(): string {
    return this.history;
  }

  private onOutput(rawData: string): void {
    const sensitiveWindow = Date.now() < this.redactUntil;
    const data = sensitiveWindow ? '[敏感输入回显已隐藏]\r\n' : rawData;
    const logData = sensitiveWindow ? '[敏感输入回显已隐藏]\r\n' : redactSecrets(rawData);
    this.history += data;
    if (this.history.length > this.maxHistoryChars) {
      this.history = this.history.slice(this.history.length - this.maxHistoryChars);
    }
    if (this.historyPath) {
      try {
        fs.appendFileSync(this.historyPath, logData, 'utf8');
      } catch {
        /* 日志失败不阻断终端 */
      }
    }
    this.emit('data', data);
  }

  private finish(exitCode: number): void {
    if (this.disposed) return;
    this.disposed = true;
    this.exitInfo = { exitCode };
    try { this.socket.destroy(); } catch { /* ignore */ }
    try { this.host.kill(); } catch { /* ignore */ }
    this.emit('exit', this.exitInfo);
  }

  private frame(type: number, payload: Buffer): Buffer {
    const frame = Buffer.allocUnsafe(5 + payload.length);
    frame[0] = type;
    frame.writeUInt32BE(payload.length, 1);
    payload.copy(frame, 5);
    return frame;
  }

  write(data: string): void {
    if (this.disposed) throw new Error('终端已经退出');
    const frame = this.frame(1, Buffer.from(data, 'utf8'));
    if (this.socketReady) this.socket.write(frame);
    else this.pending.push(frame);
  }

  /** 对接下来一小段终端回显/输出做脱敏，用于密码等敏感输入。 */
  markSensitiveOutput(durationMs = 1500): void {
    this.redactUntil = Math.max(this.redactUntil, Date.now() + durationMs);
  }

  resize(cols: number, rows: number): void {
    if (this.disposed) return;
    const payload = Buffer.alloc(4);
    payload.writeUInt16BE(Math.max(20, Math.min(cols, 500)), 0);
    payload.writeUInt16BE(Math.max(5, Math.min(rows, 200)), 2);
    const frame = this.frame(2, payload);
    if (this.socketReady) this.socket.write(frame);
    else this.pending.push(frame);
  }

  detach(): void {
    this.emit('detached');
  }

  exit(): TerminalExit | null {
    return this.exitInfo;
  }

  kill(): void {
    if (this.disposed) return;
    // 关闭 socket 会让 ConPtyHost 终止 Job；同时杀 host 作为兜底。
    try { this.socket.destroy(); } catch { /* ignore */ }
    try { this.host.kill(); } catch { /* ignore */ }
    this.finish(0);
  }
}
