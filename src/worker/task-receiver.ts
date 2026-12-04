import fs from 'node:fs';
import path from 'node:path';
import type { WorkerTaskOffer } from '../core/multi3/worker-task-queue';
import { canonicalJson, sha256 } from '../core/multi3/json-hash';
import { filesUnder, safePath } from '../core/multi3/plugin-resources';
import { WorkerControlClient } from './control-client';
import { NodeTaskJournal } from './task-journal';
import { receiveWorkerSnapshot } from './snapshot-transfer';

/** Copies are received here; this component deliberately never executes a command or completes a task. */
export async function receiveApprovedWorkerTask(
  client: WorkerControlClient, offer: WorkerTaskOffer, taskRoot: string, signal?: AbortSignal,
): Promise<{directory: string; journal: NodeTaskJournal; reused: boolean}> {
  await client.verifyAuthorization(offer.grant,signal);
  const journal = new NodeTaskJournal(taskRoot,offer);
  if (journal.phase !== null && journal.phase !== 'RECEIVED') throw new Error('NODE_TASK_EXECUTION_REQUIRES_RECOVERY_REVIEW');
  if (journal.phase === 'RECEIVED') {
    const saved=journal.lastDetail as {directoryRelative?:string;manifestSha256?:string};
    if (!saved || typeof saved.directoryRelative !== 'string' ||
        !/^copies\/[0-9a-f-]{36}$/.test(saved.directoryRelative) || saved.manifestSha256 !== offer.grant.snapshotSha256) {
      throw new Error('NODE_TASK_RECEIPT_INVALID');
    }
    const directory=safePath(journal.directory,saved.directoryRelative);
    const manifest=filesUnder(directory).map(relative=>{
      const file=safePath(directory,relative);const bytes=fs.readFileSync(file);
      return {path:relative,size:bytes.length,sha256:sha256(bytes)};
    }).sort((a,b)=>a.path<b.path?-1:a.path>b.path?1:0);
    if (sha256(canonicalJson(manifest)) !== offer.grant.snapshotSha256) throw new Error('NODE_TASK_COPY_CHANGED');
    return {directory,journal,reused:true};
  }
  // A prior crash before the RECEIVED record can leave a partial copy. Preserve it for examination.
  if (fs.readdirSync(journal.directory).length) throw new Error('NODE_TASK_PARTIAL_COPY_REQUIRES_REVIEW');
  const files=await client.receiveSnapshot(offer,signal);
  const copies=path.join(journal.directory,'copies');fs.mkdirSync(copies);
  const received=receiveWorkerSnapshot(copies,files,offer.grant.snapshotSha256);
  await client.verifyAuthorization(offer.grant,signal);
  journal.record('RECEIVED',{directoryRelative:'copies/'+path.basename(received.directory),manifestSha256:received.manifestSha256});
  return {directory:received.directory,journal,reused:false};
}

/** Last filesystem and authorization check, then a persisted one-use start. No command is spawned here. */
export async function requestApprovedWorkerStart(
  client: WorkerControlClient, offer: WorkerTaskOffer, taskRoot: string, signal?: AbortSignal,
): Promise<{directory:string; journal:NodeTaskJournal; attemptId:string; jobObjectId:string}> {
  const received=await receiveApprovedWorkerTask(client,offer,taskRoot,signal);
  const started=await received.journal.requestStart(client,signal);
  return {...received,...started};
}
