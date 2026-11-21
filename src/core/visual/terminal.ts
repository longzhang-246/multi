import fs from 'node:fs';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import * as pty from 'node-pty';
import { buildSafeEnv, redactSecrets } from '../security';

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

/**
 * 真实 Windows ConPTY 终端。历史保存在内存 + 原始日志文件；
 * detach 只代表观察窗口关闭，不终止 PTY。
 */
export class ConPtyTerminal extends EventEmitter {
  readonly shell: string;
  readonly cwd: string;
  readonly pid: number;
  readonly historyPath?: string;
  private readonly proc: pty.IPty;
  private readonly maxHistoryChars: number;
  private history = '';
  private disposed = false;
  private exitInfo: TerminalExit | null = null;
  private redactUntil = 0;

  constructor(options: TerminalOptions) {
    super();
    const isWindows = process.platform === 'win32';
    this.shell = options.shell || (isWindows ? process.env.ComSpec || 'cmd.exe' : process.env.SHELL || 'bash');
    this.cwd = fs.existsSync(options.cwd) ? options.cwd : process.cwd();
    this.maxHistoryChars = options.maxHistoryChars ?? 1024 * 1024;
    this.historyPath = options.historyPath;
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
    const envStrings: Record<string, string> = {};
    for (const [key, value] of Object.entries(env)) {
      if (typeof value === 'string') envStrings[key] = value;
    }
    this.proc = pty.spawn(this.shell, options.shellArgs || [], {
      name: 'xterm-256color',
      cols: options.cols ?? 100,
      rows: options.rows ?? 30,
      cwd: this.cwd,
      env: envStrings,
      useConpty: true,
    });
    this.pid = this.proc.pid;

    this.proc.onData((rawData) => {
      // 敏感输入期间不只是正则替换：整段回显/输出直接抑制，避免未知格式密码落盘。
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
    });

    this.proc.onExit((event) => {
      this.disposed = true;
      this.exitInfo = { exitCode: event.exitCode, signal: event.signal };
      this.emit('exit', this.exitInfo);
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

  write(data: string): void {
    if (this.disposed) throw new Error('终端已经退出');
    this.proc.write(data);
  }

  /** 对接下来一小段终端回显/输出做脱敏，用于密码等敏感输入。 */
  markSensitiveOutput(durationMs = 1500): void {
    this.redactUntil = Math.max(this.redactUntil, Date.now() + durationMs);
  }

  resize(cols: number, rows: number): void {
    if (this.disposed) return;
    this.proc.resize(Math.max(20, cols), Math.max(5, rows));
  }

  /** 仅停止观察；PTY 继续运行。 */
  detach(): void {
    this.emit('detached');
  }

  exit(): TerminalExit | null {
    return this.exitInfo;
  }

  kill(): void {
    if (this.disposed) return;
    try {
      this.proc.kill();
    } catch {
      /* already dead */
    }
  }
}
