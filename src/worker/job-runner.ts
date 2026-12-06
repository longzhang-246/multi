import fs from 'node:fs';
import path from 'node:path';
import type { WorkerTaskOffer } from '../core/multi3/worker-task-queue';
import { canonicalJson, sha256 } from '../core/multi3/json-hash';
import { filesUnder, safePath } from '../core/multi3/plugin-resources';
import type { WorkerControlClient } from './control-client';
import { executeFile } from './codex-fixture-runner';
import { receiveApprovedWorkerTask } from './task-receiver';
import { NodeTaskJournal } from './task-journal';

const ALLOWED_TOOLS = new Set([
  'node.exe', 'npm.cmd', 'npx.cmd', 'git.exe', 'python.exe', 'pyinstaller.exe', 'codex.exe', 'codex.cmd',
]);

export function assertApprovedJobOffer(offer: WorkerTaskOffer): void {
  const { grant } = offer;
  if (!grant || offer.grantHash !== sha256(canonicalJson(grant))) throw new Error('WORKER_JOB_OFFER_INVALID');
  if (grant.operation !== 'execute') throw new Error('WORKER_JOB_OPERATION_DENIED');
  if (!ALLOWED_TOOLS.has(path.basename(grant.executable).toLowerCase())) throw new Error('WORKER_JOB_TOOL_DENIED');
  if (!Array.isArray(grant.args) || !grant.args.every((arg) => typeof arg === 'string' && arg.length <= 8192)) {
    throw new Error('WORKER_JOB_ARGS_INVALID');
  }
  if (!Array.isArray(grant.allowedPaths) || !grant.allowedPaths.length ||
      grant.allowedPaths.some((value) => !value || path.isAbsolute(value) || value.split(/[\\/]/).includes('..'))) {
    throw new Error('WORKER_JOB_PATHS_INVALID');
  }
  if (!Number.isInteger(grant.timeoutMs) || grant.timeoutMs < 100 || grant.timeoutMs > 1800000) {
    throw new Error('WORKER_JOB_TIMEOUT_INVALID');
  }
}

function changesWithin(directory: string, before: Map<string, string>, allowedPaths: readonly string[]): { changed: string[]; violations: string[] } {
  const after = filesUnder(directory, '', ['node_modules', '.git'], false);
  const current = new Map<string, string>();
  for (const relative of after) current.set(relative, sha256(fs.readFileSync(safePath(directory, relative))));
  const names = new Set([...before.keys(), ...current.keys()]);
  const changed: string[] = [];
  const violations: string[] = [];
  for (const relative of names) {
    if (before.get(relative) === current.get(relative)) continue;
    changed.push(relative);
    const allowed = allowedPaths.some((value) => {
      const prefix = value.replaceAll('\\', '/').replace(/\/+$/, '');
      if (!prefix || prefix === '.') return true;
      return relative === prefix || relative.startsWith(prefix + '/');
    });
    if (!allowed) violations.push(relative);
  }
  return { changed: changed.sort().slice(0, 50), violations: violations.sort() };
}

function snapshot(directory: string): Map<string, string> {
  const map = new Map<string, string>();
  for (const relative of filesUnder(directory, '', ['node_modules', '.git'], false)) {
    map.set(relative, sha256(fs.readFileSync(safePath(directory, relative))));
  }
  return map;
}

/** Executes only the exact tool/args/snapshot approved by the controller, inside the isolated node copy. */
export async function runApprovedJob(
  client: WorkerControlClient, offer: WorkerTaskOffer, taskRoot: string, nativeRoot: string, signal?: AbortSignal, resetAfterJob = false,
): Promise<string> {
  assertApprovedJobOffer(offer);
  const existing = new NodeTaskJournal(taskRoot, offer);
  if (existing.phase === 'FINISHED') {
    const receipt = await existing.returnFinished(client, signal);
    if (resetAfterJob) fs.rmSync(path.join(taskRoot, offer.grant.runId), { recursive: true, force: true });
    return receipt;
  }
  const { directory, journal } = await receiveApprovedWorkerTask(client, offer, taskRoot, signal);
  await (client as any).reportJobProgress?.(offer.grant.nodeId, offer.grant.runId, 'STARTING', { directory: path.basename(directory) }, signal).catch(() => {});
  const before = snapshot(directory);
  const launcher = safePath(nativeRoot, 'auto-runner-launcher.exe');
  const { jobObjectId } = await journal.requestStart(client, signal);
  let executable = offer.grant.executable;
  let args = [...offer.grant.args];
  const base = path.basename(executable).toLowerCase();
  if (base === 'npm.cmd' || base === 'npx.cmd') {
    const cli = path.join(path.dirname(process.execPath), 'node_modules', 'npm', 'bin', base === 'npm.cmd' ? 'npm-cli.js' : 'npx-cli.js');
    if (!fs.existsSync(cli)) throw new Error('WORKER_JOB_NPM_CLI_MISSING');
    executable = process.execPath;
    args = [cli, ...args];
  }
  await (client as any).reportJobProgress?.(offer.grant.nodeId, offer.grant.runId, 'RUNNING', { executable: path.basename(offer.grant.executable) }, signal).catch(() => {});
  const deadline = AbortSignal.timeout(offer.grant.timeoutMs);
  const cancelController = new AbortController();
  const cancelPoll = setInterval(() => {
    if (!(client as any).cancelRequested) return;
    void (client as any).cancelRequested(offer.grant.nodeId, offer.grant.runId).then((cancelled: boolean) => {
      if (cancelled) cancelController.abort();
    }).catch(() => { /* connection failure is handled by the execution timeout */ });
  }, 500);
  const executionSignal = AbortSignal.any([signal || new AbortController().signal, deadline, cancelController.signal]);
  let artifact: Buffer;
  let exitCode = 0;
  try {
    const { stdout, stderr } = await executeFile(launcher, [
      '--owner', String(process.pid), '--job', jobObjectId,
      executable, ...args,
    ], {
      cwd: directory,
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
      windowsHide: true,
      timeout: offer.grant.timeoutMs,
      maxBuffer: 512 * 1024,
      signal: executionSignal,
    });
    const result = changesWithin(directory, before, offer.grant.allowedPaths);
    if (result.violations.length) throw new Error('WORKER_JOB_OUTSIDE_DECLARED_PATHS:' + result.violations.slice(0, 10).join(','));
    let largest: {relative:string;size:number} | null = null;
    for (const relative of result.changed) {
      try { const size = fs.statSync(safePath(directory, relative)).size; if (!largest || size > largest.size) largest = { relative, size }; } catch { /* skip */ }
    }
    artifact = largest && largest.size > 16384
      ? fs.readFileSync(safePath(directory, largest.relative))
      : Buffer.from(JSON.stringify({ exitCode: 0, changed: result.changed, stdout: stdout.slice(-4000), stderr: stderr.slice(-4000) }), 'utf8');
  } catch (error) {
    const detail = error as { code?: unknown; stdout?: unknown; stderr?: unknown; message?: unknown };
    exitCode = cancelController.signal.aborted ? 125 : deadline.aborted ? 124 : typeof detail.code === 'number' ? detail.code : 1;
    artifact = Buffer.from(JSON.stringify({
      exitCode,
      message: String(detail.message || error).slice(0, 1000),
      stdout: String(detail.stdout || '').slice(-4000),
      stderr: String(detail.stderr || '').slice(-4000),
    }), 'utf8');
  }
  clearInterval(cancelPoll);
  await (client as any).reportJobProgress?.(offer.grant.nodeId, offer.grant.runId, 'FINISHED', { exitCode, cancelled: cancelController.signal.aborted }, signal).catch(() => {});
  if (artifact.length > 64 * 1024 * 1024) throw new Error('WORKER_JOB_ARTIFACT_TOO_LARGE');
  journal.recordFinished(exitCode, artifact);
  const receipt = await journal.returnFinished(client, signal);
  if (resetAfterJob) fs.rmSync(path.join(taskRoot, offer.grant.runId), { recursive: true, force: true });
  return receipt;
}
