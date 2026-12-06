import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import type { WorkerExecutionResult, WorkerTaskOffer } from '../core/multi3/worker-task-queue';
import type { WorkerControlClient } from './control-client';
import { canonicalJson, sha256 } from '../core/multi3/json-hash';

export type NodeTaskPhase = 'RECEIVED' | 'STARTING' | 'FINISHED' | 'RETURNED';
interface JournalEntry {
  sequence: number;
  phase: NodeTaskPhase;
  at: string;
  previousSha256: string;
  grantHash: string;
  detail: unknown;
}

/** One append-only journal per Run. An uncertain STARTING Run is never automatically executed again. */
export class NodeTaskJournal {
  readonly directory: string;
  private readonly journal: string;
  private readonly entries: JournalEntry[];

  constructor(root: string, readonly offer: WorkerTaskOffer) {
    if (!/^[a-zA-Z0-9_-]{1,100}$/.test(offer?.grant?.runId) ||
        offer.grantHash !== sha256(canonicalJson(offer.grant))) throw new Error('NODE_JOURNAL_OFFER_INVALID');
    root = path.resolve(root);
    this.assertDirectory(root);
    this.directory = path.join(root,offer.grant.runId);
    try {fs.mkdirSync(this.directory);} catch (error) {if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;}
    this.assertDirectory(this.directory);
    this.journal = path.join(this.directory,'execution.jsonl');
    const existing = fs.lstatSync(this.journal,{throwIfNoEntry:false});
    if (existing && (!existing.isFile() || existing.isSymbolicLink() || existing.nlink !== 1 || existing.size > 1024*1024)) {
      throw new Error('NODE_JOURNAL_FILE_INVALID');
    }
    this.entries = [];
    if (existing) {
      const content = fs.readFileSync(this.journal,'utf8');
      // An interrupted write is evidence, not permission to discard the tail and replay commands.
      if (!content || !content.endsWith('\n')) throw new Error('NODE_JOURNAL_INTERRUPTED_REQUIRES_REVIEW');
      for (const line of content.slice(0,-1).split('\n')) {
        const entry = JSON.parse(line) as JournalEntry;
        if (entry.sequence !== this.entries.length || entry.grantHash !== offer.grantHash ||
            entry.previousSha256 !== this.lastHash || !this.canTransition(entry.phase)) {
          throw new Error('NODE_JOURNAL_BINDING_OR_CHAIN_INVALID');
        }
        this.entries.push(entry);
      }
    }
  }

  get phase(): NodeTaskPhase | null {return this.entries.at(-1)?.phase ?? null;}
  get lastDetail(): unknown {return this.entries.at(-1)?.detail;}
  get lastHash(): string {return this.entries.length ? sha256(canonicalJson(this.entries.at(-1))) : '0'.repeat(64);}

  record(phase: NodeTaskPhase, detail: unknown): void {
    if (!this.canTransition(phase)) throw new Error('NODE_JOURNAL_TRANSITION_DENIED');
    const entry: JournalEntry = {sequence:this.entries.length,phase,at:new Date().toISOString(),
      previousSha256:this.lastHash,grantHash:this.offer.grantHash,detail};
    const line=canonicalJson(entry)+'\n';
    if(Buffer.byteLength(line)>64*1024) throw new Error('NODE_JOURNAL_ENTRY_TOO_LARGE');
    // Exclusive ownership is supplied by the node process lock; never recover an uncertain owner here.
    const fd = fs.openSync(this.journal,this.entries.length ? 'a' : 'wx');
    try {fs.writeFileSync(fd,line);fs.fsyncSync(fd);} finally {fs.closeSync(fd);}
    this.entries.push(entry);
  }

  assertMayStart(): void {
    if (this.phase !== 'RECEIVED') throw new Error('NODE_TASK_REPLAY_OR_UNCERTAIN_EXECUTION');
  }

  async requestStart(client: WorkerControlClient, signal?: AbortSignal): Promise<{attemptId:string;jobObjectId:string}> {
    if(this.offer.grant.operation==='receive-only') throw new Error('WORKER_COPY_ONLY_EXECUTION_DENIED');
    this.assertMayStart();
    await client.acknowledgeSnapshot(this.offer,signal);
    const attemptId=crypto.randomUUID();
    const jobObjectId='Local\\Multi3Runner-'+crypto.randomUUID().replaceAll('-','');
    // Persist before asking for the one-use start. A missing network reply must never cause a retry/spawn.
    this.record('STARTING',{attemptId,jobObjectId});
    await client.start(this.offer,attemptId,signal);
    return {attemptId,jobObjectId};
  }

  recordFinished(exitCode: number, artifact: Buffer | null): void {
    if (this.phase!=='STARTING' || this.offer.grant.operation==='receive-only') {
      throw new Error('NODE_TASK_FINISH_REQUIRES_STARTED_EXECUTION');
    }
    const attemptId=(this.lastDetail as {attemptId?:string})?.attemptId;
    if (!attemptId || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(attemptId) ||
        !Number.isInteger(exitCode) || exitCode < -2147483648 || exitCode > 4294967295 ||
        (artifact!==null && (!Buffer.isBuffer(artifact) || !artifact.length || artifact.length>64*1024*1024))) {
      throw new Error('NODE_TASK_RESULT_INVALID');
    }
    if (artifact && artifact.length > 16384) {
      if (artifact.length > 64 * 1024 * 1024) throw new Error('NODE_TASK_RESULT_ARTIFACT_TOO_LARGE');
      const name = 'artifact.bin';
      const target = path.join(this.directory, name);
      const digest = sha256(artifact);
      fs.writeFileSync(target, artifact, { flag: 'wx' });
      if (sha256(fs.readFileSync(target)) !== digest) throw new Error('NODE_TASK_RESULT_ARTIFACT_WRITE_FAILED');
      this.record('FINISHED',{attemptId,exitCode,artifactSha256:digest,artifactFile:name,artifactSize:artifact.length,artifactBase64:null});
    } else {
      this.record('FINISHED',{attemptId,exitCode,artifactSha256:artifact===null?null:sha256(artifact),
        artifactBase64:artifact===null?null:artifact.toString('base64')});
    }
  }

  async returnFinished(client: WorkerControlClient, signal?: AbortSignal): Promise<string> {
    if (this.phase!=='FINISHED' || this.offer.grant.operation==='receive-only') {
      throw new Error('NODE_TASK_RESULT_REQUIRES_FINISHED_EXECUTION');
    }
    const detail=this.lastDetail as (Partial<WorkerExecutionResult> & {artifactBase64?:string|null;artifactFile?:string;artifactSize?:number}) | null;
    const start=this.entries.find(entry=>entry.phase==='STARTING')?.detail as {attemptId?:string} | null;
    if (!detail?.attemptId || detail.attemptId!==start?.attemptId || !Number.isInteger(detail.exitCode) ||
        (detail.artifactSha256!==null && !/^[0-9a-f]{64}$/.test(detail.artifactSha256 ?? ''))) {
      throw new Error('NODE_TASK_RESULT_INVALID');
    }
    let artifact = typeof detail.artifactBase64==='string' && detail.artifactBase64.length<=21848
      ? Buffer.from(detail.artifactBase64,'base64') : null;
    if (detail.artifactFile === 'artifact.bin') {
      const target = path.join(this.directory, 'artifact.bin');
      artifact = fs.readFileSync(target);
      if (artifact.length !== Number(detail.artifactSize) || sha256(artifact) !== detail.artifactSha256) throw new Error('NODE_TASK_RESULT_ARTIFACT_INVALID');
    }
    const inlineArtifact = detail.artifactFile !== 'artifact.bin';
    if (detail.artifactSha256!==null && (!artifact || !artifact.length || artifact.length>64*1024*1024 ||
        (inlineArtifact && artifact.toString('base64')!==detail.artifactBase64) || sha256(artifact)!==detail.artifactSha256)) {
      throw new Error('NODE_TASK_RESULT_ARTIFACT_REQUIRES_REVIEW');
    }
    const {nodeId,runId}=this.offer.grant;
    const result={nodeId,runId,grantHash:this.offer.grantHash,attemptId:detail.attemptId,
      exitCode:detail.exitCode!,artifactSha256:detail.artifactSha256!};
    const receiptSha256=await client.reportResult(result,signal);
    if (artifact && result.artifactSha256!==null) await client.uploadArtifact(result,artifact,signal);
    if (this.phase==='FINISHED') this.record('RETURNED',{receiptSha256});
    return receiptSha256;
  }

  private canTransition(next: NodeTaskPhase): boolean {
    const expected: Record<string,NodeTaskPhase> = {NONE:'RECEIVED',RECEIVED:'STARTING',STARTING:'FINISHED',FINISHED:'RETURNED'};
    return expected[this.phase ?? 'NONE'] === next;
  }

  private assertDirectory(directory: string): void {
    const stat=fs.lstatSync(directory);
    if (!stat.isDirectory() || stat.isSymbolicLink() || fs.realpathSync.native(directory).toLowerCase() !== directory.toLowerCase()) {
      throw new Error('NODE_JOURNAL_DIRECTORY_INVALID');
    }
  }
}
