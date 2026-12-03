import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { AuditLog } from './audit';
import { Multi3Db } from './db';
import { TaskScheduler } from './tasks';

export interface AutoRunnerConfig {
  command: string[];
  cwd: string;
  maxTasks?: number;
  taskTimeoutMs?: number;
  pollMs?: number;
}

export interface AutoRunnerTick {
  taskId: string;
  runId: string;
  status: 'COMPLETED' | 'FAILED';
  exitCode: number | null;
  error?: string;
}

export class AutoRunner {
  constructor(
    private readonly db: Multi3Db,
    private readonly scheduler: TaskScheduler,
    private readonly audit: AuditLog,
    private readonly config: AutoRunnerConfig
  ) {
    if (!config.command.length) throw new Error('AUTO_RUNNER_COMMAND_REQUIRED');
  }

  async runOnce(signal?: AbortSignal): Promise<AutoRunnerTick[]> {
    const tasks = this.db.prepare("SELECT id,owner_agent_id AS owner FROM plan_tasks WHERE status='READY' ORDER BY rowid LIMIT ?").all(this.config.maxTasks || 1) as any[];
    const ticks: AutoRunnerTick[] = [];
    for (const task of tasks) {
      if (signal?.aborted) break;
      const claim = this.scheduler.claim(task.id, task.owner, `auto:${task.id}:${Date.now()}`);
      this.audit.append({ correlationId: claim.runId, actorType: 'SYSTEM', actorId: 'auto-runner', action: 'AUTO_RUNNER_CLAIMED', targetType: 'TASK', targetId: task.id, result: 'OK' });
      const result = await this.execute(task, claim, signal);
      if (result.exitCode === 0) {
        const evidence = this.parseEvidence(result.stdout);
        this.scheduler.complete(task.id, claim.runId, claim.fencingToken, evidence);
        this.audit.append({ correlationId: claim.runId, actorType: 'SYSTEM', actorId: 'auto-runner', action: 'AUTO_RUNNER_COMPLETED', targetType: 'TASK', targetId: task.id, result: 'OK' });
        ticks.push({ taskId: task.id, runId: claim.runId, status: 'COMPLETED', exitCode: 0 });
      } else {
        this.scheduler.fail(task.id, claim.runId, claim.fencingToken, result.error || 'AUTO_RUNNER_COMMAND_FAILED');
        this.audit.append({ correlationId: claim.runId, actorType: 'SYSTEM', actorId: 'auto-runner', action: 'AUTO_RUNNER_FAILED', targetType: 'TASK', targetId: task.id, result: 'DENIED' });
        ticks.push({ taskId: task.id, runId: claim.runId, status: 'FAILED', exitCode: result.exitCode, error: result.error });
      }
    }
    return ticks;
  }

  async run(signal: AbortSignal, onTick?: (tick: AutoRunnerTick[]) => void): Promise<void> {
    while (!signal.aborted) {
      const ticks = await this.runOnce(signal);
      if (ticks.length && onTick) onTick(ticks);
      if (!ticks.length) await new Promise(resolve => setTimeout(resolve, this.config.pollMs || 1000));
    }
  }

  private execute(task: any, claim: { runId: string; fencingToken: number }, signal?: AbortSignal): Promise<{ exitCode: number | null; stdout: string; stderr: string; error?: string }> {
    return new Promise(resolve => {
      const child = spawn(this.config.command[0], this.config.command.slice(1), {
        cwd: this.config.cwd,
        shell: false,
        windowsHide: true,
        env: { ...process.env, MULTI3_TASK_ID: task.id, MULTI3_RUN_ID: claim.runId, MULTI3_FENCING_TOKEN: String(claim.fencingToken), MULTI3_PROJECT_ID: String(task.project_id || '') }
      });
      let stdout = ''; let stderr = ''; let settled = false;
      const finish = (exitCode: number | null, error?: string) => { if (settled) return; settled = true; clearTimeout(timer); resolve({ exitCode, stdout, stderr, error }); };
      const timer = setTimeout(() => {
        try {
          if (process.platform === 'win32') spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true });
          else child.kill('SIGKILL');
        } catch {}
        finish(null, 'AUTO_RUNNER_TIMEOUT');
      }, this.config.taskTimeoutMs || 600000);
      child.stdout.on('data', chunk => { stdout += String(chunk).slice(0, 1024 * 1024); });
      child.stderr.on('data', chunk => { stderr += String(chunk).slice(0, 1024 * 1024); });
      child.on('error', error => finish(null, `AUTO_RUNNER_SPAWN_FAILED:${error.message}`));
      child.on('exit', code => finish(code, code === 0 ? undefined : `AUTO_RUNNER_EXIT_${code}`));
      signal?.addEventListener('abort', () => {
        try { if (process.platform === 'win32') spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true }); else child.kill('SIGKILL'); } catch {}
        finish(null, 'AUTO_RUNNER_ABORTED');
      }, { once: true });
    });
  }

  private parseEvidence(stdout: string): unknown {
    const text = stdout.trim();
    if (!text) return { output: '' };
    const last = text.split(/\r?\n/).pop()!;
    try { const parsed = JSON.parse(last); if (parsed && typeof parsed === 'object') return parsed; } catch {}
    return { output: text.slice(0, 10000) };
  }
}

export function loadAutoRunnerConfig(env: NodeJS.ProcessEnv, dbPath: string): AutoRunnerConfig {
  const command = (env.MULTI3_AUTO_RUNNER_COMMAND || '').trim().split(/\s+/).filter(Boolean);
  return {
    command,
    cwd: env.MULTI3_AUTO_RUNNER_CWD || path.dirname(dbPath),
    maxTasks: Number(env.MULTI3_AUTO_RUNNER_MAX_TASKS || 1),
    taskTimeoutMs: Number(env.MULTI3_AUTO_RUNNER_TIMEOUT_MS || 600000),
    pollMs: Number(env.MULTI3_AUTO_RUNNER_POLL_MS || 1000)
  };
}

export function autoRunnerLogPath(dbPath: string): string {
  return path.join(path.dirname(dbPath), 'auto-runner.log');
}

export function appendAutoRunnerLog(dbPath: string, line: string): void {
  fs.appendFileSync(autoRunnerLogPath(dbPath), `[${new Date().toISOString()}] ${line}\n`);
}
