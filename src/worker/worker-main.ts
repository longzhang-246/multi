import { createInterface } from 'node:readline';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createProvider } from '../core/providers';
import { TaskExecutor } from '../core/task-executor';
import { assertInside } from '../core/security';

type WorkerCommand =
  | { type: 'init'; workerId: string; runId?: string; taskId?: string }
  | { type: 'execute'; id: string; command: 'sleep' | 'echo'; sleepMs?: number; text?: string }
  | { type: 'executeTask'; id: string; sequence?: number; task: Record<string, unknown>; workspacePath: string; artifactDir: string; provider: 'deepseek' | 'qwen' | 'openai' | 'codex'; prompt?: string }
  | { type: 'pause'; id?: string }
  | { type: 'resume'; id?: string }
  | { type: 'cancel'; id?: string }
  | { type: 'ping' }
  | { type: 'crash'; exitCode?: number }
  | { type: 'uncaught' }
  | { type: 'unhandled' }
  | { type: 'shutdown' };

let workerId = process.env.MDC_WORKER_ID || `worker-${process.pid}`;
let phase = 'Starting';
let paused = false;
let currentAbort: AbortController | null = null;
let heartbeatTimer: NodeJS.Timeout | null = null;
let controlExecutions = 0;
const controlCache = new Map<string, Record<string, unknown>>();
let sequence = 0;

function send(message: Record<string, unknown>): void {
  sequence += 1;
  process.stdout.write(`${JSON.stringify({ schemaVersion: 1, workerId, sequence, timestamp: new Date().toISOString(), ...message })}\n`);
}
function heartbeat(): void { send({ type: 'heartbeat', pid: process.pid, phase, paused, at: new Date().toISOString() }); }
function stopHeartbeat(): void { if (heartbeatTimer) clearInterval(heartbeatTimer); heartbeatTimer = null; }
function startHeartbeat(): void { stopHeartbeat(); heartbeatTimer = setInterval(heartbeat, 2000); heartbeatTimer.unref(); }
function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    signal.addEventListener('abort', () => { clearTimeout(timer); reject(new Error('cancelled')); }, { once: true });
  });
}

async function executeTask(command: Extract<WorkerCommand, { type: 'executeTask' }>): Promise<void> {
  const task = command.task as any;
  const workspacePath = command.workspacePath;
  const artifactDir = command.artifactDir;
  fs.mkdirSync(artifactDir, { recursive: true });
  const resolve = (relativePath: string) => { const target = path.resolve(workspacePath, relativePath); assertInside(workspacePath, target); return target; };
  const provider = createProvider(command.provider);
  const controller = new AbortController();
  currentAbort = controller;
  const before = new Map<string, string>();
  for (const file of task.fileClaims as string[]) {
    try { before.set(file, fs.readFileSync(resolve(file), 'utf8')); } catch { before.set(file, ''); }
  }
  const usage: unknown[] = [];
  const log = (event: unknown) => send({ type: 'task.progress', taskId: task.id, phase: 'Running', event, at: new Date().toISOString() });
  const executor = new TaskExecutor({
    task, workspace: { path: workspacePath } as any, runId: task.id, artifactDir,
    prompt: command.prompt || task.title, handoffPrompt: '', provider, signal: controller.signal,
    ports: {
      preflight: () => {},
      head: () => spawnSync('git', ['-C', workspacePath, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).stdout.trim(),
      writeFile: async (relativePath, content) => { const target = resolve(relativePath); fs.mkdirSync(path.dirname(target), { recursive: true }); fs.writeFileSync(target, content, 'utf8'); },
      readFile: async (relativePath) => fs.readFileSync(resolve(relativePath), 'utf8'),
      listFiles: async (relativeDir = '.') => fs.readdirSync(resolve(relativeDir)).filter((name) => !name.startsWith('.')),
      verifyChangedFiles: () => {
        const changedFiles = (task.fileClaims as string[]).filter((file) => {
          try { return fs.readFileSync(resolve(file), 'utf8') !== before.get(file); } catch { return true; }
        });
        return { changedFiles, violation: undefined };
      },
      runAcceptance: async () => {
        const args = task.acceptance?.args || ['--test'];
        const test = spawnSync(process.execPath, args, { cwd: workspacePath, encoding: 'utf8', timeout: task.timeoutMs || 120000 });
        const stdoutPath = path.join(artifactDir, 'test.stdout.log');
        const stderrPath = path.join(artifactDir, 'test.stderr.log');
        fs.writeFileSync(stdoutPath, test.stdout || '', 'utf8');
        fs.writeFileSync(stderrPath, test.stderr || '', 'utf8');
        return {
          result: { id: `test-${task.id}`, taskId: task.id, command: args.join(' '), passed: test.status === 0, exitCode: test.status ?? 1, cwd: workspacePath, durationMs: 0, stdoutPath, stderrPath, startedAt: new Date().toISOString(), endedAt: new Date().toISOString(), createdAt: new Date().toISOString() },
          changedFiles: task.fileClaims,
        };
      },
      commit: () => {
        spawnSync('git', ['-C', workspacePath, 'add', '-A'], { encoding: 'utf8' });
        spawnSync('git', ['-C', workspacePath, 'commit', '-m', `worker: ${task.title}`], { encoding: 'utf8' });
        return spawnSync('git', ['-C', workspacePath, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).stdout.trim();
      },
      log,
      checkpoint: (phaseName, summary, data) => send({ type: 'task.progress', taskId: task.id, phase: phaseName, summary, data, at: new Date().toISOString() }),
      reportUsage: (value) => { usage.push(value); send({ type: 'task.usage', taskId: task.id, usage: value, at: new Date().toISOString() }); },
      phase: (phaseName) => send({ type: 'task.progress', taskId: task.id, phase: phaseName, at: new Date().toISOString() }),
    },
  });
  const result = await executor.execute();
  currentAbort = null;
  send({
    type: result.ok ? 'task.result' : 'task.error', id: command.id, requestId: command.id,
    taskId: task.id, ok: result.ok, summary: result.summary, errorCode: result.errorCode,
    usage, evidence: result.evidence, pid: process.pid, at: new Date().toISOString(),
  });
}

async function execute(command: Extract<WorkerCommand, { type: 'execute' }>): Promise<void> {
  if (paused) { send({ type: 'result', id: command.id, ok: false, errorCode: 'paused', summary: 'worker is paused' }); return; }
  if (command.command !== 'sleep' && command.command !== 'echo') { send({ type: 'result', id: command.id, ok: false, errorCode: 'protocol', summary: 'unknown command' }); return; }
  const controller = new AbortController();
  currentAbort = controller;
  const phaseName = 'Running';
  phase = phaseName;
  send({ type: 'phase', pid: process.pid, phase: phaseName, command: command.command, at: new Date().toISOString() });
  try {
    if (command.command === 'sleep') { await sleep(Math.max(0, command.sleepMs ?? 100), controller.signal); send({ type: 'result', id: command.id, ok: true, exitCode: 0, summary: `slept ${command.sleepMs ?? 100}ms` }); }
    else send({ type: 'result', id: command.id, ok: true, exitCode: 0, summary: String(command.text ?? '') });
  } catch (error) { send({ type: 'result', id: command.id, ok: false, errorCode: 'cancelled', summary: (error as Error).message }); }
  finally { currentAbort = null; phase = 'Idle'; }
}

function handle(command: WorkerCommand): void {
  if (command.type === 'init') {
    workerId = command.workerId; phase = 'Idle';
    send({ type: 'ready', pid: process.pid, runId: command.runId, taskId: command.taskId, startedAt: new Date().toISOString() });
    startHeartbeat(); return;
  }
  if (command.type === 'execute') { void execute(command); return; }
  if (command.type === 'executeTask') { void executeTask(command).catch((error) => send({ type: 'task.error', id: command.id, requestId: command.id, taskId: (command.task as any).id, ok: false, summary: (error as Error).message, pid: process.pid })); return; }
  if (command.type === 'pause') { paused = true; phase = 'Paused'; send({ type: 'paused', id: command.id, pid: process.pid }); return; }
  if (command.type === 'resume') { paused = false; phase = 'Idle'; send({ type: 'resumed', id: command.id, pid: process.pid }); return; }
  if (command.type === 'cancel') { currentAbort?.abort(); send({ type: 'cancelled', id: command.id, requestId: command.id, pid: process.pid }); return; }
  if (command.type === 'ping') { send({ type: 'pong', pid: process.pid }); return; }
  if (command.type === 'crash') { process.exit(command.exitCode ?? 7); }
  if (command.type === 'uncaught') { setTimeout(() => { throw new Error('worker uncaught exception'); }, 0); return; }
  if (command.type === 'unhandled') { void Promise.reject(new Error('worker unhandled rejection')); return; }
  if (command.type === 'shutdown') { phase = 'Completed'; send({ type: 'bye', pid: process.pid }); stopHeartbeat(); setTimeout(() => process.exit(0), 20); }
}

const input = createInterface({ input: process.stdin });
input.on('line', (line) => { if (!line.trim()) return; try { handle(JSON.parse(line) as WorkerCommand); } catch (error) { send({ type: 'error', ok: false, summary: `bad worker command: ${(error as Error).message}` }); } });
input.on('close', () => { stopHeartbeat(); process.exit(0); });
send({ type: 'boot', pid: process.pid });
