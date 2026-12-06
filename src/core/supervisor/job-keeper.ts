import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import readline from 'node:readline';

export interface JobKeeperInfo {
  keeperPid: number;
  assignedPids: number[];
}

const COMMAND_TIMEOUT_MS = 10000;

function findJobKeeper(): string {
  const candidates = [
    process.env.JOBKEEPER_EXE,
    path.resolve(__dirname, '..', '..', '..', '..', 'tools', 'JobKeeper.exe'),
    path.resolve(process.cwd(), 'tools', 'JobKeeper.exe'),
    path.resolve(process.cwd(), '..', 'tools', 'JobKeeper.exe'),
  ].filter((value): value is string => Boolean(value));
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate;
  }
  throw new Error('JobKeeper.exe 未找到；P2-05 安全监管要求该组件存在');
}

/**
 * 控制一个 Windows Job Object。JobKeeper 进程被父进程关闭 stdin 时，
 * KILL_ON_JOB_CLOSE 会终止所有后代进程。
 */
export class JobKeeperClient {
  readonly keeperPid: number;
  private readonly child;
  private readonly pending: Array<{
    resolve: (value: string) => void;
    reject: (error: Error) => void;
    timer: NodeJS.Timeout;
  }> = [];
  private readonly lines: string[] = [];
  private closed = false;

  private constructor(exe: string) {
    this.child = spawn(exe, [], {
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    });
    this.keeperPid = this.child.pid || 0;
    const rl = readline.createInterface({ input: this.child.stdout });
    rl.on('line', (line) => this.onLine(line));
    this.child.on('exit', () => {
      this.closed = true;
      this.failAll(new Error('JobKeeper 已退出'));
    });
    this.child.on('error', (error) => this.failAll(error));
  }

  static async start(timeoutMs = 5000): Promise<JobKeeperClient> {
    const client = new JobKeeperClient(findJobKeeper());
    try {
      const ready = await client.next(timeoutMs);
      if (!ready.startsWith('READY')) throw new Error(`JobKeeper 启动失败: ${ready}`);
      return client;
    } catch (error) {
      client.close().catch(() => {});
      throw error;
    }
  }

  private onLine(line: string): void {
    const pending = this.pending.shift();
    if (pending) {
      clearTimeout(pending.timer);
      pending.resolve(line);
    } else {
      this.lines.push(line);
    }
  }

  private failAll(error: Error): void {
    while (this.pending.length) {
      const pending = this.pending.shift();
      if (pending) {
        clearTimeout(pending.timer);
        pending.reject(error);
      }
    }
  }

  private next(timeoutMs = COMMAND_TIMEOUT_MS): Promise<string> {
    if (this.lines.length) return Promise.resolve(this.lines.shift() as string);
    if (this.closed) return Promise.reject(new Error('JobKeeper 已退出'));
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        const index = this.pending.findIndex((item) => item.timer === timer);
        if (index >= 0) this.pending.splice(index, 1);
        reject(new Error('JobKeeper 命令超时'));
      }, timeoutMs);
      this.pending.push({ resolve, reject, timer });
    });
  }

  private async send(command: string, timeoutMs = COMMAND_TIMEOUT_MS): Promise<string> {
    if (this.closed) throw new Error('JobKeeper 已退出');
    this.child.stdin.write(`${command}\n`);
    return this.next(timeoutMs);
  }

  async assign(processId: number): Promise<void> {
    const response = await this.send(`assign ${processId}`);
    if (response !== `ASSIGNED ${processId}`) {
      throw new Error(`进程加入 Job Object 失败: ${response}`);
    }
  }

  async contains(processId: number): Promise<boolean> {
    const response = await this.send(`contains ${processId}`);
    if (!response.startsWith('CONTAINS=')) throw new Error(`JobKeeper 查询失败: ${response}`);
    return response === 'CONTAINS=true';
  }

  async listPids(): Promise<number[]> {
    const response = await this.send('list');
    if (!response.startsWith('PIDS=')) throw new Error(`JobKeeper 列表失败: ${response}`);
    const value = response.slice(5);
    if (!value) return [];
    return value.split(',').map((pid) => Number(pid)).filter((pid) => Number.isFinite(pid));
  }

  async kill(): Promise<void> {
    if (this.closed) return;
    const response = await this.send('kill');
    if (response !== 'KILLED') throw new Error(`JobKeeper 终止失败: ${response}`);
  }

  async close(): Promise<void> {
    if (this.closed) return;
    try {
      await this.send('exit', 1000);
    } catch {
      /* process may already be gone */
    }
    try {
      this.child.stdin.end();
    } catch {
      /* ignore */
    }
    await new Promise<void>((resolve) => {
      let settled = false;
      const finish = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve();
      };
      const timer = setTimeout(() => {
        try { this.child.kill(); } catch { /* ignore */ }
        finish();
      }, 1000);
      this.child.once('exit', finish);
      if (this.closed) finish();
    });
    this.closed = true;
    for (const stream of [this.child.stdin, this.child.stdout, this.child.stderr]) {
      try { stream?.destroy(); } catch { /* ignore */ }
    }
  }
}
