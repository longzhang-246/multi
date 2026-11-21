import { createInterface } from 'node:readline';

type WorkerCommand =
  | { type: 'init'; workerId: string; runId?: string; taskId?: string }
  | { type: 'execute'; id: string; command: 'sleep' | 'echo'; sleepMs?: number; text?: string }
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
