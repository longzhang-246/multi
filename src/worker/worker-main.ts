import { createInterface } from 'node:readline';
import fs from 'node:fs';
import { assertLegacyExternalExecution } from '../core/external-execution-policy';
import { assertLegacyWrite } from '../core/legacy-write-guard';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createProvider } from '../core/providers';
import { TaskExecutor } from '../core/task-executor';
import { assertInside, assertCommandAllowed } from '../core/security';
import { runProcess } from '../core/exec';
import { WorkspaceManager } from '../core/workspace';
import { verifyChangedFiles } from '../core/test-runner';
import { AgentOperation, checkAgentPermission, effectiveRolePermissions, safeWorkspacePath } from '../core/agent-permissions';

type WorkerCommand =
  | { type: 'init'; workerId: string; runId?: string; taskId?: string }
  | { type: 'execute'; id: string; command: 'sleep' | 'echo'; sleepMs?: number; text?: string }
  | { type: 'executeTask'; id: string; sequence?: number; task: Record<string, unknown>; workspacePath: string; artifactDir: string; provider: 'deepseek' | 'qwen' | 'openai' | 'codex' | 'scripted'; prompt?: string; runId?: string }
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
let currentExecutor: TaskExecutor | null = null;
let currentCheckpoint: (() => void) | null = null;
let activeAcceptance: Promise<unknown> | undefined;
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
  const dataDir=process.env.MDC_LEGACY_DATA_DIR || path.join(process.cwd(),'data');
  assertLegacyWrite(dataDir,workspacePath,task.projectId);
  assertLegacyWrite(dataDir,artifactDir,task.projectId);
  fs.mkdirSync(artifactDir, { recursive: true });
  const resolve = (relativePath: string) => { const target = path.resolve(workspacePath, relativePath); assertInside(workspacePath, target); return target; };
  const auditFile = path.join(artifactDir, 'permission-audit.jsonl');
  const permission = (operation: AgentOperation, target: string, commandText?: string) => {
    const decision = checkAgentPermission({
      agentId: String(task.agentId || ''), agentProfileId: task.agentProfileId, role: String(task.role || ''), permissions: task.provider === 'scripted' ? task.agentPermissions : effectiveRolePermissions(String(task.role || ''), task.agentPermissions),
      lifecycle: task.agentLifecycle, taskId: String(task.id || ''), runId: String(command.runId || ''), projectId: String(task.projectId || ''),
      operation, target, workspaceRoot: workspacePath, command: commandText,
    });
    try { fs.appendFileSync(auditFile, JSON.stringify(decision) + '\n', 'utf8'); } catch { /* audit persistence is best effort; deny remains deny */ }
    if (!decision.allowed) { const error = new Error(decision.reason); error.name = 'PermissionDeniedError'; throw error; }
    return decision;
  };
  const provider = createProvider(command.provider);
  const controller = new AbortController();
  currentAbort = controller;
  const workspace = { path: workspacePath, fileClaims: task.fileClaims } as import('../core/types').Workspace;
  const workspaces = new WorkspaceManager(path.dirname(workspacePath),dataDir);
  const usage: unknown[] = [];
  const log = (event: unknown) => send({ type: 'task.progress', taskId: task.id, phase: 'Running', event, at: new Date().toISOString() });
  const executor = new TaskExecutor({
    task, workspace, runId: command.runId || task.id, artifactDir,
    prompt: command.prompt || task.title, handoffPrompt: '', provider, signal: controller.signal,
    ports: {
      preflight: () => { permission('project.read', workspacePath); },
      head: () => spawnSync('git', ['-C', workspacePath, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).stdout.trim(),
      writeFile: async (relativePath, content) => { permission('file.write', relativePath); const target = resolve(relativePath); assertLegacyWrite(dataDir,target,task.projectId); fs.mkdirSync(path.dirname(target), { recursive: true }); fs.writeFileSync(target, content, 'utf8'); },
      readFile: async (relativePath) => { permission('file.read', relativePath); return fs.readFileSync(resolve(relativePath), 'utf8'); },
      listFiles: async (relativeDir = '.') => { permission('file.read', relativeDir); return fs.readdirSync(resolve(relativeDir)).filter((name) => !name.startsWith('.')); },
      deleteFile: async (relativePath) => {
        permission('file.delete', relativePath);
        const safety = safeWorkspacePath(workspacePath, relativePath, 'file.delete');
        if (!safety.ok || !safety.absolute) throw new Error(safety.reason);
        assertLegacyWrite(dataDir,safety.absolute,task.projectId);
        fs.rmSync(safety.absolute, { force: false });
      },
      runCommand: async (executable, args = []) => {
        assertLegacyExternalExecution(dataDir);
        const text = [executable, ...args].join(' ');
        permission('terminal', text, text);
        return spawnSync(executable, args, { cwd: workspacePath, encoding: 'utf8', timeout: Math.min(Number(task.timeoutMs) || 60000, 60000), shell: false, windowsHide: true }).stdout;
      },
      fetchUrl: async (targetUrl) => {
        permission('network', targetUrl);
        const response = await fetch(targetUrl, { signal: AbortSignal.timeout(10000), redirect: 'error' });
        return { status: response.status, body: (await response.text()).slice(0, 100_000) };
      },
      verifyChangedFiles: () => verifyChangedFiles(workspace, workspaces, task.acceptance.allowTestEdits === true),
      runAcceptance: async (signal) => {
        const { file, args, display, timeoutMs, expectedFiles } = task.acceptance;
        assertCommandAllowed({ file, args });
        const startedAt = new Date().toISOString();
        const start = Date.now();
        assertLegacyExternalExecution(dataDir);
        const acceptance = runProcess({ file, args, display }, { cwd: workspacePath, signal, timeoutMs: timeoutMs ?? 120000 });
        activeAcceptance = acceptance;
        const test = await acceptance.finally(() => { activeAcceptance = undefined; });
        const missing = (expectedFiles || []).filter((name: string) => !fs.existsSync(resolve(name)));
        const changed = verifyChangedFiles(workspace, workspaces, task.acceptance.allowTestEdits === true);
        const endedAt = new Date().toISOString();
        const stdoutPath = path.join(artifactDir, 'test.stdout.log');
        const stderrPath = path.join(artifactDir, 'test.stderr.log');
        fs.writeFileSync(stdoutPath, test.stdout || '', 'utf8');
        fs.writeFileSync(stderrPath, test.stderr || '', 'utf8');
        return {
          ...changed,
          violation: missing.length ? `缺少预期文件: ${missing.join(', ')}` : changed.violation,
          result: { id: `test-${task.id}`, taskId: task.id, command: display, passed: test.exitCode === 0 && !test.timedOut && !missing.length, exitCode: test.exitCode, cwd: workspacePath, durationMs: Date.now() - start, stdoutPath, stderrPath, startedAt, endedAt, createdAt: endedAt },
        };
      },
      commit: () => {
        permission('git', `commit ${task.id}`);
        return workspaces.commit(workspace, `worker: ${task.title}`);
      },
      log,
      checkpoint: (phaseName, summary, data) => send({ type: 'task.progress', taskId: task.id, phase: phaseName, summary, data, at: new Date().toISOString() }),
      reportUsage: (value) => { usage.push(value); send({ type: 'task.usage', taskId: task.id, usage: value, at: new Date().toISOString() }); },
      phase: (phaseName) => send({ type: 'task.progress', taskId: task.id, phase: phaseName, at: new Date().toISOString() }),
    },
  });
  currentExecutor = executor;
  currentCheckpoint = () => send({ type: 'task.checkpoint', phase: 'paused', gitHead: workspaces.head(workspacePath), clean: workspaces.changedFiles(workspacePath).length === 0 });
  if (paused) { executor.pause(); currentCheckpoint(); }
  const result = await executor.execute();
  currentExecutor = null;
  currentCheckpoint = null;
  currentAbort = null;
  const audits = fs.existsSync(auditFile) ? fs.readFileSync(auditFile, 'utf8').trim().split('\n').filter(Boolean).map((line) => { try { return JSON.parse(line); } catch { return undefined; } }).filter(Boolean) : [];
  send({
    type: result.ok ? 'task.result' : 'task.error', id: command.id, requestId: command.id,
    taskId: task.id, ok: result.ok, summary: result.summary, errorCode: result.errorCode,
    usage, evidence: result.evidence, pid: process.pid, at: new Date().toISOString(), permissionAudits: audits,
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
  if (command.type === 'pause') {
    paused = true;
    phase = 'Paused';
    currentExecutor?.pause();
    const acknowledge = () => { currentCheckpoint?.(); send({ type: 'paused', id: command.id, pid: process.pid }); };
    if (activeAcceptance) void activeAcceptance.then(acknowledge, acknowledge);
    else acknowledge();
    return;
  }
  if (command.type === 'resume') { paused = false; phase = 'Idle'; currentExecutor?.resume(); send({ type: 'resumed', id: command.id, pid: process.pid }); return; }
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
