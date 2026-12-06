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
    if (!matchesSnapshot(directory,offer.grant.snapshotSha256)) throw new Error('NODE_TASK_COPY_CHANGED');
    return {directory,journal,reused:true};
  }
  const entries=fs.readdirSync(journal.directory);
  if (entries.length) {
    // Only a single complete copy can be recovered. Keep all other disk evidence intact.
    let directory: string;
    let directoryRelative: string;
    try {
      if (entries.length !== 1 || entries[0] !== 'copies') throw new Error('Unexpected journal entries');
      const copies=safePath(journal.directory,'copies');
      const candidates=fs.readdirSync(copies);
      if (candidates.length !== 1 || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(candidates[0])) {
        throw new Error('Unexpected copy directory');
      }
      directoryRelative='copies/'+candidates[0];
      directory=safePath(journal.directory,directoryRelative);
      if (!matchesSnapshot(directory,offer.grant.snapshotSha256)) throw new Error('Copy hash mismatch');
    } catch {
      throw new Error('NODE_TASK_PARTIAL_COPY_REQUIRES_REVIEW');
    }
    await client.verifyAuthorization(offer.grant,signal);
    journal.record('RECEIVED',{directoryRelative,manifestSha256:offer.grant.snapshotSha256});
    return {directory,journal,reused:true};
  }
  const files=await client.receiveSnapshot(offer,signal);
  const copies=path.join(journal.directory,'copies');fs.mkdirSync(copies);
  const received=receiveWorkerSnapshot(copies,files,offer.grant.snapshotSha256);
  await client.verifyAuthorization(offer.grant,signal);
  journal.record('RECEIVED',{directoryRelative:'copies/'+path.basename(received.directory),manifestSha256:received.manifestSha256});
  return {directory:received.directory,journal,reused:false};
}

function matchesSnapshot(directory: string, expectedHash: string): boolean {
  const names=filesUnder(directory,'',[],true);
  if (names.length > 10000) return false;
  let total=0;
  const manifest=names.map(relative=>{
    const file=safePath(directory,relative);
    const size=fs.statSync(file).size;
    total+=size;
    if (total > 64 * 1024 * 1024) throw new Error('WORKER_SNAPSHOT_SIZE_LIMIT');
    const bytes=fs.readFileSync(file);
    return {path:relative,size:bytes.length,sha256:sha256(bytes)};
  });
  return sha256(canonicalJson(manifest)) === expectedHash;
}

/** Last filesystem and authorization check, then a persisted one-use start. No command is spawned here. */
export async function requestApprovedWorkerStart(
  client: WorkerControlClient, offer: WorkerTaskOffer, taskRoot: string, signal?: AbortSignal,
): Promise<{directory:string; journal:NodeTaskJournal; attemptId:string; jobObjectId:string}> {
  const received=await receiveApprovedWorkerTask(client,offer,taskRoot,signal);
  const started=await received.journal.requestStart(client,signal);
  return {...received,...started};
}
