import { spawn, spawnSync } from 'node:child_process';
import path from 'node:path';
import { openMulti3Db } from './db';
import { RuntimeSettingsService } from './settings3';

export interface WorkerProcessOptions {
  dbPath: string;
  anchorPath: string;
  taskId: string;
  owner: string;
  idempotencyKey: string;
  timeoutMs?: number;
  runtimeMode?: 'ok' | 'hang' | 'hang-process';
}

export function spawnWorkerProcess(options: WorkerProcessOptions): Promise<{ code: number | null; stdout: string; stderr: string }> {
  const cli = path.join(__dirname, 'worker-cli.js');
  return new Promise((resolve, reject) => {
    let db: any;
    try { db = openMulti3Db(options.dbPath); } catch { db = null; }
    const timeoutMs = options.timeoutMs ?? (db ? new RuntimeSettingsService(db).get().timeoutMs : 30000);
    try { db?.close(); } catch { /* ignore */ }
    const child = spawn(process.execPath, [cli, options.dbPath, options.anchorPath, options.taskId, options.owner, options.idempotencyKey, options.runtimeMode || 'ok'], {
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => {
      try {
        if (process.platform === 'win32' && child.pid) spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true });
        else child.kill('SIGKILL');
      } catch { try { child.kill(); } catch { /* ignore */ } }
      reject(new Error('WORKER_TIMEOUT'));
    }, timeoutMs);
    child.stdout.on('data', chunk => { stdout += String(chunk); });
    child.stderr.on('data', chunk => { stderr += String(chunk); });
    child.on('error', error => { clearTimeout(timer); reject(error); });
    child.on('close', code => { clearTimeout(timer); resolve({ code, stdout, stderr }); });
  });
}
