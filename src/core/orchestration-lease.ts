import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

export interface OrchestrationLeaseInfo {
  projectId: string;
  orchestrationId: string;
  runId: string;
  ownerPid: number;
  ownerToken: string;
  createdAt: string;
}

/**
 * 同一 orchestration 的跨进程执行租约。
 * 文件 O_EXCL 创建；释放校验 token；死进程且超过阈值才可回收。
 */
export class OrchestrationLease {
  private released = false;

  private constructor(
    private readonly file: string,
    readonly info: OrchestrationLeaseInfo,
  ) {}

  static acquire(runsDir: string, projectId: string, orchestrationId: string, runId: string, recoverDeadOwner = false): OrchestrationLease {
    const dir = path.join(runsDir, 'orchestration-locks');
    fs.mkdirSync(dir, { recursive: true });
    const safe = `${projectId}_${orchestrationId}`.replace(/[^a-zA-Z0-9_.-]/g, '_');
    const file = path.join(dir, `${safe}.lock`);
    const info: OrchestrationLeaseInfo = {
      projectId, orchestrationId, runId,
      ownerPid: process.pid,
      ownerToken: `${process.pid}-${crypto.randomUUID()}`,
      createdAt: new Date().toISOString(),
    };
    const started = Date.now();
    while (true) {
      try {
        const fd = fs.openSync(file, 'wx');
        try { fs.writeFileSync(fd, JSON.stringify(info), 'utf8'); } finally { fs.closeSync(fd); }
        return new OrchestrationLease(file, info);
      } catch (error) {
        if (Date.now() - started > 5000) throw new Error(`orchestration lease busy: ${projectId}/${orchestrationId}`);
        try { OrchestrationLease.reclaim(file, recoverDeadOwner); } catch { /* conservative */ }
        const until = Date.now() + 10;
        while (Date.now() < until) { /* retry */ }
      }
    }
  }

  release(): void {
    if (this.released) return;
    this.released = true;
    try {
      const current = JSON.parse(fs.readFileSync(this.file, 'utf8')) as OrchestrationLeaseInfo;
      if (current.ownerToken === this.info.ownerToken) fs.unlinkSync(this.file);
    } catch { /* lock already gone or replaced */ }
  }

  private static reclaim(file: string, recoverDeadOwner: boolean): void {
    const stat = fs.statSync(file);
    if (!recoverDeadOwner && Date.now() - stat.mtimeMs < 10_000) return;
    const info = JSON.parse(fs.readFileSync(file, 'utf8')) as OrchestrationLeaseInfo;
    if (!Number.isInteger(info.ownerPid) || info.ownerPid <= 0 || !info.ownerToken) return;
    try {
      process.kill(info.ownerPid, 0);
      return;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ESRCH') return;
    }
    // 只删除读取到的同一 ownerToken 文件。
    const current = JSON.parse(fs.readFileSync(file, 'utf8')) as OrchestrationLeaseInfo;
    if (current.ownerToken === info.ownerToken) fs.unlinkSync(file);
  }
}
