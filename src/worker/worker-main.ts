import { createInterface } from 'node:readline';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createProvider } from '../core/providers';
import { assertInside } from '../core/security';

type WorkerCommand =
  | { type: 'init'; workerId: string; runId?: string; taskId?: string }
  | { type: 'execute'; id: string; command: 'sleep' | 'echo'; sleepMs?: number; text?: string }
  | { type: 'executeTask'; id: string; task: Record<string, unknown>; workspacePath: string; artifactDir: string; provider: 'deepseek' | 'qwen' | 'openai'; prompt?: string }
  | { type: 'pause'; id?: string }
  | { type: 'resume'; id?: string }
  | { type: 'cancel'; id?: string }
  | { type: 'ping' }
  | { type: 'shutdown' };

let workerId = process.env.MDC_WORKER_ID || `worker-${process.pid}`;
let phase = 'Starting';
let paused = false;
let currentAbort: AbortController | null = null;
let heartbeatTimer: NodeJS.Timeout | null = null;

function send(message: Record<string, unknown>): void {
  process.stdout.write(`${JSON.stringify(message)}\n`);
}

function heartbeat(): void {
  send({
    type: 'heartbeat',
    workerId,
    pid: process.pid,
    phase,
    paused,
    at: new Date().toISOString(),
  });
}

function stopHeartbeat(): void {
  if (heartbeatTimer) clearInterval(heartbeatTimer);
  heartbeatTimer = null;
}

function startHeartbeat(): void {
  stopHeartbeat();
  heartbeatTimer = setInterval(heartbeat, 2000);
  heartbeatTimer.unref();
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    signal.addEventListener('abort', () => {
      clearTimeout(timer);
      reject(new Error('cancelled'));
    }, { once: true });
  });
}

async function executeTask(command: Extract<WorkerCommand, { type: 'executeTask' }>): Promise<void> {
  const task = command.task as any;
  const workspacePath = command.workspacePath;
  const artifactDir = command.artifactDir;
  fs.mkdirSync(artifactDir, { recursive: true });
  const resolve = (relativePath: string) => {
    const target = path.resolve(workspacePath, relativePath);
    assertInside(workspacePath, target);
    return target;
  };
  const provider = createProvider(command.provider);
  const log = (event: Record<string, unknown>) => {
    fs.appendFileSync(path.join(artifactDir, 'worker.log'), `${JSON.stringify(event)}\n`, 'utf8');
    send({ type: 'task.progress', taskId: task.id, workerId, phase: 'Running', event, at: new Date().toISOString() });
  };
  const started = Date.now();
  let usage: { inputTokens?: number; outputTokens?: number; calls?: number } | undefined;
  try {
    const result = await provider.run({
      task,
      workspace: { path: workspacePath },
      runId: task.id,
      workspacePath,
      artifactDir,
      prompt: command.prompt || task.title,
      handoffPrompt: '',
      signal: currentAbort?.signal || new AbortController().signal,
      tools: {
        readFile: async (relativePath: string) => fs.readFileSync(resolve(relativePath), 'utf8'),
        writeFile: async (relativePath: string, content: string) => {
          const target = resolve(relativePath);
          fs.mkdirSync(path.dirname(target), { recursive: true });
          fs.writeFileSync(target, content, 'utf8');
        },
        listFiles: async (relativeDir = '.') => {
          const dir = resolve(relativeDir);
          return fs.readdirSync(dir).filter((name) => !name.startsWith('.'));
        },
      },
      log: (event: any) => log(event),
      reportUsage: (value: any) => { usage = value; send({ type: 'task.usage', taskId: task.id, workerId, usage: value, at: new Date().toISOString() }); },
      checkpoint: async (phase: string, summary: string, data?: unknown) => {
        send({ type: 'task.progress', taskId: task.id, workerId, phase, summary, data, at: new Date().toISOString() });
      },
    } as any);
    if (!result.ok) {
      send({ type: 'task.error', id: command.id, taskId: task.id, workerId, errorCode: result.errorCode, summary: result.summary, at: new Date().toISOString() });
      return;
    }
    const testArgs = task.acceptance?.args || ['--test'];
    const testFile = task.acceptance?.file || process.execPath;
    const test = testFile.endsWith('node') || testFile.endsWith('node.exe')
      ? spawnSync(process.execPath, testArgs, { cwd: workspacePath, encoding: 'utf8', timeout: task.timeoutMs || 120000 })
      : spawnSync(testFile, testArgs, { cwd: workspacePath, encoding: 'utf8', timeout: task.timeoutMs || 120000 });
    const testPassed = test.status === 0;
    const testResult = {
      id: `test-${task.id}`, taskId: task.id, command: testArgs.join(' '),
      passed: testPassed, exitCode: test.status ?? 1,
      stdoutPath: path.join(artifactDir, 'test.stdout.log'),
      stderrPath: path.join(artifactDir, 'test.stderr.log'),
      startedAt: new Date().toISOString(), endedAt: new Date().toISOString(),
    };
    fs.writeFileSync(testResult.stdoutPath, test.stdout || '', 'utf8');
    fs.writeFileSync(testResult.stderrPath, test.stderr || '', 'utf8');
    if (!testPassed) {
      send({ type: 'task.error', id: command.id, taskId: task.id, workerId, errorCode: 'test_failed', summary: `test exit ${test.status}`, at: new Date().toISOString() });
      return;
    }
    spawnSync('git', ['-C', workspacePath, 'add', '-A'], { encoding: 'utf8' });
    const commit = spawnSync('git', ['-C', workspacePath, 'commit', '-m', `worker: ${task.title}`], { encoding: 'utf8' });
    send({
      type: 'task.result', id: command.id, taskId: task.id, workerId, requestId: command.id,
      ok: commit.status === 0, exitCode: test.status, summary: result.summary,
      usage, durationMs: Date.now() - started,
      evidence: { changedFiles: task.fileClaims, testResult, testExitCode: test.status, commit: commit.status === 0 },
      pid: process.pid, at: new Date().toISOString(),
    });
  } catch (error) {
    send({ type: 'task.error', id: command.id, taskId: task.id, workerId, errorCode: 'provider_error', summary: (error as Error).message, at: new Date().toISOString() });
  }
}
async function execute(command: Extract<WorkerCommand, { type: 'execute' }>): Promise<void> {
  if (paused) {
    send({ type: 'result', id: command.id, ok: false, errorCode: 'paused', summary: 'worker is paused' });
    return;
  }
  if (command.command !== 'sleep' && command.command !== 'echo') {
    send({ type: 'result', id: command.id, ok: false, errorCode: 'protocol', summary: 'unknown command' });
    return;
  }
  const controller = new AbortController();
  currentAbort = controller;
  phase = command.command === 'sleep' ? 'Running' : 'Running';
  send({ type: 'phase', workerId, pid: process.pid, phase, command: command.command, at: new Date().toISOString() });
  try {
    if (command.command === 'sleep') {
      await sleep(Math.max(0, command.sleepMs ?? 100), controller.signal);
      send({ type: 'result', id: command.id, ok: true, exitCode: 0, summary: `slept ${command.sleepMs ?? 100}ms` });
    } else {
      send({ type: 'result', id: command.id, ok: true, exitCode: 0, summary: String(command.text ?? '') });
    }
  } catch (error) {
    send({ type: 'result', id: command.id, ok: false, errorCode: 'cancelled', summary: (error as Error).message });
  } finally {
    currentAbort = null;
    phase = 'Idle';
  }
}

function handle(command: WorkerCommand): void {
  if (command.type === 'init') {
    workerId = command.workerId;
    phase = 'Idle';
    send({
      type: 'ready',
      workerId,
      pid: process.pid,
      runId: command.runId,
      taskId: command.taskId,
      startedAt: new Date().toISOString(),
    });
    startHeartbeat();
    return;
  }
  if (command.type === 'execute') {
    void execute(command);
    return;
  }
  if (command.type === 'executeTask') {
    void executeTask(command);
    return;
  }
  if (command.type === 'pause') {
    paused = true;
    phase = 'Paused';
    send({ type: 'paused', id: command.id, workerId, pid: process.pid, at: new Date().toISOString() });
    return;
  }
  if (command.type === 'resume') {
    paused = false;
    phase = 'Idle';
    send({ type: 'resumed', id: command.id, workerId, pid: process.pid, at: new Date().toISOString() });
    return;
  }
  if (command.type === 'cancel') {
    currentAbort?.abort();
    send({ type: 'cancelled', workerId, pid: process.pid, at: new Date().toISOString() });
    return;
  }
  if (command.type === 'ping') {
    send({ type: 'pong', workerId, pid: process.pid, at: new Date().toISOString() });
    return;
  }
  if (command.type === 'shutdown') {
    phase = 'Completed';
    send({ type: 'bye', workerId, pid: process.pid, at: new Date().toISOString() });
    stopHeartbeat();
    setTimeout(() => process.exit(0), 20);
  }
}

const input = createInterface({ input: process.stdin });
input.on('line', (line) => {
  if (!line.trim()) return;
  try {
    handle(JSON.parse(line) as WorkerCommand);
  } catch (error) {
    send({ type: 'error', ok: false, summary: `bad worker command: ${(error as Error).message}` });
  }
});
input.on('close', () => {
  stopHeartbeat();
  process.exit(0);
});

send({ type: 'boot', workerId, pid: process.pid, at: new Date().toISOString() });
