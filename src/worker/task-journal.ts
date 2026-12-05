import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import type { WorkerTaskOffer } from '../core/multi3/worker-task-queue';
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
