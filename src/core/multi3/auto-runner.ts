import { execFileSync, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { AuditLog } from './audit';
import { ApprovalCenter } from './approvals';
import { canonicalJson, Multi3Db, sha256 } from './db';
import { ProjectModeService } from './project-modes';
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

type FileState = Map<string, { size: number; sha256: string }>;

function snapshot(root: string): FileState {
  const state: FileState = new Map();
  const walk = (dir: string, relative: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (!relative && entry.name === '.git' && !entry.isFile()) throw new Error('AUTO_RUNNER_WORKTREE_METADATA_INVALID');
      const rel = path.posix.join(relative, entry.name); const full = path.join(dir, entry.name);
      if (entry.isSymbolicLink()) throw new Error('PROJECT_REALPATH_ESCAPE:'+rel);
      if (entry.isDirectory()) walk(full, rel);
      else if (entry.isFile()) state.set(rel, { size: fs.statSync(full).size, sha256: sha256(fs.readFileSync(full)) });
    }
  };
  walk(root, '');
  return state;
}

function changes(root: string, before: FileState, after: FileState): Array<{ path: string; size: number; sha256: string }> {
  const result: Array<{ path: string; size: number; sha256: string }> = [];
  for (const [relative, current] of after) {
    const previous = before.get(relative);
    if (!previous || previous.sha256 !== current.sha256) result.push({ path: relative, size: current.size, sha256: current.sha256 });
  }
  for (const [relative] of before) if (!after.has(relative)) result.push({ path: relative, size: 0, sha256: '' });
  return result.sort((a, b) => a.path.localeCompare(b.path));
}

export class AutoRunner {
  private readonly modes: ProjectModeService;
  constructor(
    private readonly db: Multi3Db,
    private readonly scheduler: TaskScheduler,
    private readonly audit: AuditLog,
    private readonly config: AutoRunnerConfig
  ) {
    if (!config.command.length) throw new Error('AUTO_RUNNER_COMMAND_REQUIRED');
    this.modes = new ProjectModeService(db, new ApprovalCenter(db, audit));
  }

  async runOnce(signal?: AbortSignal): Promise<AutoRunnerTick[]> {
    const tasks = this.db.prepare(`SELECT t.id,t.owner_agent_id AS owner,p.id AS projectId,p.root_path AS root
      FROM plan_tasks t JOIN plan_versions v ON v.id=t.plan_version_id JOIN plans pl ON pl.id=v.plan_id
      JOIN projects p ON p.id=pl.project_id WHERE t.status='READY' ORDER BY t.rowid LIMIT ?`).all(this.config.maxTasks || 1) as any[];
    const ticks: AutoRunnerTick[] = [];
    for (const task of tasks) {
      if (signal?.aborted) break;
      const claim = this.scheduler.claim(task.id, task.owner, `auto:${task.id}:${Date.now()}`);
      this.audit.append({ correlationId: claim.runId, actorType: 'SYSTEM', actorId: 'auto-runner', action: 'AUTO_RUNNER_CLAIMED', targetType: 'TASK', targetId: task.id, result: 'OK' });
      let tick: AutoRunnerTick; let worktree: { root: string; path: string; base: string } | undefined;
      try {
        this.modes.assertExecutionAllowed(task.projectId);
        const root = fs.realpathSync(task.root);
        worktree = this.prepareWorktree(task, claim, root);
        const before = snapshot(worktree.path);
        const commandResult = await this.execute(task, claim, this.config.command, worktree.path, signal);
        if (commandResult.exitCode !== 0) throw new Error(commandResult.error || `AUTO_RUNNER_EXIT_${commandResult.exitCode}`);
        this.modes.assertExecutionAllowed(task.projectId);
        for (const file of changes(worktree.path,before,snapshot(worktree.path))) this.modes.assertWritable(task.projectId,file.path,worktree.path);
        if (this.config.verifyCommand?.length) {
          const verify = await this.execute(task, claim, this.config.verifyCommand, worktree.path, signal);
          if (verify.exitCode !== 0) throw new Error(`AUTO_RUNNER_VERIFY_FAILED:${verify.error || verify.exitCode}`);
        }
        this.modes.assertExecutionAllowed(task.projectId);
        const changed = changes(worktree.path, before, snapshot(worktree.path));
        for (const file of changed) this.modes.assertWritable(task.projectId,file.path,worktree.path);
        if (!changed.length && !this.config.allowNoFileChange) throw new Error('AUTO_RUNNER_NO_FILE_CHANGES');
        const evidence = {
          kind: 'AUTO_RUNNER_FILE_EVIDENCE',
          projectId: task.projectId,
          projectRoot: root,
          worktreePath: worktree.path,
          worktreeBase: worktree.base,
          exitCode: commandResult.exitCode,
          artifacts: changed,
          stdoutSha256: sha256(commandResult.stdout),
          stderrSha256: sha256(commandResult.stderr),
          output: this.parseOutput(commandResult.stdout)
        };
        this.scheduler.complete(task.id, claim.runId, claim.fencingToken, evidence);
        this.audit.append({ correlationId: claim.runId, actorType: 'SYSTEM', actorId: 'auto-runner', action: 'AUTO_RUNNER_COMPLETED', targetType: 'TASK', targetId: task.id, afterHash: sha256(canonicalJson(evidence.artifacts)), result: 'OK' });
        tick = { taskId: task.id, runId: claim.runId, status: 'COMPLETED', exitCode: 0, artifacts: changed, worktreePath: worktree.path };
      } catch (error) {
        const message = (error as Error).message;
        if (worktree) this.cleanupWorktree(worktree.root, worktree.path);
        this.scheduler.fail(task.id, claim.runId, claim.fencingToken, message);
        this.audit.append({ correlationId: claim.runId, actorType: 'SYSTEM', actorId: 'auto-runner', action: 'AUTO_RUNNER_FAILED', targetType: 'TASK', targetId: task.id, result: 'DENIED' });
        tick = { taskId: task.id, runId: claim.runId, status: 'FAILED', exitCode: null, error: message };
      }
      ticks.push(tick);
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

  private prepareWorktree(task: any, claim: { runId: string }, root: string): { root: string; path: string; base: string } {
    const git = (args: string[]) => execFileSync('git', ['-C', root, ...args], { encoding: 'utf8', windowsHide: true }).trim();
    if (!fs.existsSync(path.join(root, '.git'))) {
      if (this.modes.get(task.projectId).mode !== 'new') throw new Error('AUTO_RUNNER_WORKTREE_REQUIRED');
      git(['init']);
      git(['add', '-A']);
      execFileSync('git', ['-C', root, '-c', 'user.name=Multi3 Auto Runner', '-c', 'user.email=auto-runner@local', 'commit', '--allow-empty', '-m', 'auto-runner baseline'], { encoding: 'utf8', windowsHide: true });
    }
    const base = git(['rev-parse', 'HEAD']);
    const worktreePath = path.join(os.tmpdir(), 'm3-auto-worktrees', claim.runId);
    fs.mkdirSync(path.dirname(worktreePath), { recursive: true });
    git(['worktree', 'add', '--detach', worktreePath, base]);
    return { root, path: fs.realpathSync(worktreePath), base };
  }

  private cleanupWorktree(root: string, worktreePath: string): void {
    try { execFileSync('git', ['-C', root, 'worktree', 'remove', '--force', worktreePath], { encoding: 'utf8', windowsHide: true, stdio: 'ignore' }); } catch {}
    try { fs.rmSync(worktreePath, { recursive: true, force: true }); } catch {}
  }

  private execute(task: any, claim: { runId: string; fencingToken: number }, command: string[], cwd: string, signal?: AbortSignal): Promise<{ exitCode: number | null; stdout: string; stderr: string; error?: string }> {
    return new Promise(resolve => {
      const windows=process.platform==='win32';
      const executable=windows ? path.resolve(__dirname,'../../../native/auto-runner-launcher.exe') : command[0];
      const args=windows ? ['--owner',String(process.pid),...command] : command.slice(1);
      const child = spawn(executable, args, {
        cwd,
        shell: false,
        windowsHide: true,
        env: { ...process.env, MULTI3_TASK_ID: task.id, MULTI3_RUN_ID: claim.runId, MULTI3_FENCING_TOKEN: String(claim.fencingToken), MULTI3_PROJECT_ID: String(task.projectId) }
      });
      let stdout = ''; let stderr = ''; let settled = false; let stopping = false; let exitCode: number | null = null;
      const finish = (code: number | null, error?: string) => { if (settled) return; settled = true; clearTimeout(timer); resolve({ exitCode: code, stdout, stderr, error }); };
      const stop = async (error: string) => {
        if (settled || stopping) return;
        stopping = true;
        const closed = new Promise<void>(resolveClose=>child.once('close',()=>resolveClose()));
        if (windows) child.kill();
        else await this.killTree(child.pid);
        await closed;
        finish(null, error);
      };
      const timer = setTimeout(() => { void stop('AUTO_RUNNER_TIMEOUT'); }, this.config.taskTimeoutMs || 600000);
      child.stdout.on('data', chunk => { stdout += String(chunk).slice(0, 1024 * 1024); });
      child.stderr.on('data', chunk => { stderr += String(chunk).slice(0, 1024 * 1024); });
      child.on('error', error => finish(null, `AUTO_RUNNER_SPAWN_FAILED:${error.message}`));
      child.on('exit', code => { exitCode = code; });
      child.on('close', code => {
        const finalCode = code === null || code === undefined ? exitCode : code;
        if (stopping) return;
        finish(finalCode, finalCode === 0 ? undefined : `AUTO_RUNNER_EXIT_${finalCode}`);
      });
      signal?.addEventListener('abort', () => { void stop('AUTO_RUNNER_ABORTED'); }, { once: true });
    });
  }

  private killTree(pid?: number): Promise<void> {
    if (!pid) return Promise.resolve();
    return new Promise(resolve => {
      if (process.platform !== 'win32') { try { process.kill(pid, 'SIGKILL'); } catch {} return resolve(); }
      const killer = spawn('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
      killer.once('close', () => resolve()); killer.once('error', () => resolve());
      setTimeout(resolve, 5000);
    });
  }

  private parseOutput(stdout: string): unknown {
    const text = stdout.trim(); if (!text) return '';
    const last = text.split(/\r?\n/).pop()!;
    try { const parsed = JSON.parse(last); if (parsed && typeof parsed === 'object') return parsed; } catch {}
    return text.slice(0, 10000);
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
