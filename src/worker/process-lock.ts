import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';

interface Owner {session:string;pid:number;startedAt:string;startFileTime:string}

export function nodeProcessStart(pid: number): string | null | undefined {
  if (process.platform !== 'win32' || !Number.isSafeInteger(pid) || pid <= 0) return undefined;
  const helper=path.resolve(__dirname,'../../native/auto-runner-launcher.exe');
  const result=spawnSync(helper,['--process-start',String(pid)],{encoding:'utf8',windowsHide:true,timeout:5000,shell:false});
  if (result.status === 3) return null;
  const value=result.stdout?.trim();
  return result.status===0 && /^\d+$/.test(value||'') ? value : undefined;
}

/** Heartbeat agent ownership only. Never deletes a task, project directory, or uncertain process record. */
export class NodeProcessLock {
  readonly session=crypto.randomUUID();
  readonly startFileTime: string;
  readonly recoveredSession?: string;
  private readonly filename: string;
  private readonly owner: string;
  private readonly handle: number;
  constructor(root: string) {
    root=path.resolve(root);
    const stat=fs.lstatSync(root);
    if (!stat.isDirectory() || stat.isSymbolicLink() || fs.realpathSync.native(root).toLowerCase()!==root.toLowerCase()) {
      throw new Error('NODE_LOCK_DIRECTORY_INVALID');
    }
    const ownStart=nodeProcessStart(process.pid);
    if (!ownStart) throw new Error('NODE_PROCESS_IDENTITY_UNPROVEN');
    this.startFileTime=ownStart;
    this.filename=path.join(root,'node.lock');
    this.owner=JSON.stringify({session:this.session,pid:process.pid,startedAt:new Date().toISOString(),startFileTime:ownStart});
    const recovery=path.join(root,'node.lock.recovery');
    // Serializes inspection, archival, and new acquisition. An abandoned recovery lock is retained for manual review.
    fs.mkdirSync(recovery);
    try {
      const existing=fs.lstatSync(this.filename,{throwIfNoEntry:false});
      if (existing) {
        if (!existing.isFile() || existing.isSymbolicLink() || existing.nlink!==1 || existing.size>8192) {
          throw new Error('NODE_LOCK_RECORD_INVALID');
        }
        const previousBytes=fs.readFileSync(this.filename,'utf8');
        const previous=JSON.parse(previousBytes) as Owner;
        if (!Number.isSafeInteger(previous.pid) || previous.pid<=0 || typeof previous.startFileTime!=='string' ||
            !/^\d+$/.test(previous.startFileTime) || !/^[a-f0-9-]{36}$/.test(previous.session)) {
          throw new Error('NODE_LOCK_OWNER_UNPROVEN');
        }
        const liveStart=nodeProcessStart(previous.pid);
        if (liveStart===undefined) throw new Error('NODE_LOCK_OWNER_UNPROVEN');
        if (liveStart!==null) {
          // A live PID, including a reused PID with a different creation time, is never reclaimed.
          const error=new Error(liveStart===previous.startFileTime ? 'EEXIST: node owner is still running' : 'NODE_LOCK_PID_REUSE_REQUIRES_REVIEW');
          throw error;
        }
        if (fs.readFileSync(this.filename,'utf8')!==previousBytes) throw new Error('NODE_LOCK_RECORD_CHANGED');
        fs.renameSync(this.filename,path.join(root,'node.lock.'+crypto.randomUUID()+'.preserved'));
        this.recoveredSession=previous.session;
      }
      this.handle=fs.openSync(this.filename,'wx');
      try {fs.writeFileSync(this.handle,this.owner);fs.fsyncSync(this.handle);}
      catch (error) {fs.closeSync(this.handle);throw error;}
    } finally {fs.rmdirSync(recovery);}
  }

  release(): void {
    fs.closeSync(this.handle);
    const stat=fs.lstatSync(this.filename,{throwIfNoEntry:false});
    if (!stat) return;
    if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink!==1 || fs.readFileSync(this.filename,'utf8')!==this.owner) {
      throw new Error('NODE_LOCK_RELEASE_OWNER_CHANGED');
    }
    fs.unlinkSync(this.filename);
  }
}
