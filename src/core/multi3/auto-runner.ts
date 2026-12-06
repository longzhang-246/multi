import fs from 'node:fs';
import path from 'node:path';
import { AuditLog } from './audit';
import { assertHostExecutionDisabled } from '../external-execution-policy';
import { Multi3Db } from './db';
import { recoverRunnerTrees } from './runner-delivery';
import { TaskScheduler } from './tasks';

export interface AutoRunnerConfig {
  command: string[];
  cwd?: string;
  verifyCommand?: string[];
  maxTasks?: number;
  taskTimeoutMs?: number;
  pollMs?: number;
  allowNoFileChange?: boolean;
}

export interface AutoRunnerTick {
  taskId: string;
  runId: string;
  status: 'COMPLETED' | 'FAILED';
  exitCode: number | null;
  error?: string;
  artifacts?: Array<{ path: string; size: number; sha256: string }>;
  worktreePath?: string;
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
    this.scheduler.recoverExpired(true);
    recoverRunnerTrees(this.db,this.audit);
    if (!signal?.aborted && this.db.prepare("SELECT 1 FROM plan_tasks WHERE status='READY' LIMIT 1").get()) {
      assertHostExecutionDisabled();
    }
    return [];
  }

  async run(signal: AbortSignal, onTick?: (tick: AutoRunnerTick[]) => void): Promise<void> {
    while (!signal.aborted) {
      const ticks = await this.runOnce(signal);
      if (ticks.length && onTick) onTick(ticks);
      if (!ticks.length) await new Promise(resolve => setTimeout(resolve, this.config.pollMs || 1000));
    }
  }

}

export function loadAutoRunnerConfig(env: NodeJS.ProcessEnv, dbPath: string): AutoRunnerConfig {
  const command = (env.MULTI3_AUTO_RUNNER_COMMAND || '').trim().split(/\s+/).filter(Boolean);
  const verifyCommand = (env.MULTI3_AUTO_RUNNER_VERIFY || '').trim().split(/\s+/).filter(Boolean);
  return {
    command,
    verifyCommand,
    cwd: env.MULTI3_AUTO_RUNNER_CWD || path.dirname(dbPath),
    maxTasks: Number(env.MULTI3_AUTO_RUNNER_MAX_TASKS || 1),
    taskTimeoutMs: Number(env.MULTI3_AUTO_RUNNER_TIMEOUT_MS || 600000),
    pollMs: Number(env.MULTI3_AUTO_RUNNER_POLL_MS || 1000),
    allowNoFileChange: env.MULTI3_AUTO_RUNNER_ALLOW_NO_CHANGE === '1'
  };
}

export function autoRunnerLogPath(dbPath: string): string {
  return path.join(path.dirname(dbPath), 'auto-runner.log');
}

export function appendAutoRunnerLog(dbPath: string, line: string): void {
  fs.appendFileSync(autoRunnerLogPath(dbPath), `[${new Date().toISOString()}] ${line}\n`);
}
