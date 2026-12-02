import { spawn } from 'node:child_process';
import path from 'node:path';

export interface WorkerProcessOptions {
  dbPath: string;
  anchorPath: string;
  taskId: string;
  owner: string;
  idempotencyKey: string;
  timeoutMs?: number;
}

export function spawnWorkerProcess(options: WorkerProcessOptions): Promise<{ code: number | null; stdout: string; stderr: string }> {
  const cli = path.join(__dirname, 'worker-cli.js');
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [cli, options.dbPath, options.anchorPath, options.taskId, options.owner, options.idempotencyKey], {
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => { child.kill(); reject(new Error('WORKER_TIMEOUT')); }, options.timeoutMs ?? 30000);
    child.stdout.on('data', chunk => { stdout += String(chunk); });
    child.stderr.on('data', chunk => { stderr += String(chunk); });
    child.on('error', error => { clearTimeout(timer); reject(error); });
    child.on('close', code => { clearTimeout(timer); resolve({ code, stdout, stderr }); });
  });
}
