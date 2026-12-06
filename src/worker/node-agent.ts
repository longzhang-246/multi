import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { setTimeout as sleep } from 'node:timers/promises';
import { WorkerControlClient, WorkerControlError } from './control-client';
import { receiveApprovedWorkerTask } from './task-receiver';
import { NodeProcessLock } from './process-lock';
import { runApprovedCodexFixture } from './codex-fixture-runner';
import { runApprovedJob } from './job-runner';

interface NodeAgentConfiguration {
  nodeId: string;
  controllerUrl: string;
  controllerFingerprint: string;
  certificateFile: string;
  privateKeyFile: string;
  caFile: string;
  receiveTasks?: boolean;
  runCodexFixture?: boolean;
  runJobs?: boolean;
  resetAfterJob?: boolean;
}

export async function runNodeAgent(configurationFile: string, signal: AbortSignal): Promise<void> {
  if (process.platform !== 'win32') throw new Error('WINDOWS_NODE_REQUIRED');
  const configPath = path.resolve(configurationFile);
  const configuration = JSON.parse(fs.readFileSync(configPath,'utf8')) as NodeAgentConfiguration;
  if (!configuration || typeof configuration.nodeId !== 'string' ||
      !/^[a-zA-Z0-9._-]{1,80}$/.test(configuration.nodeId)) throw new Error('NODE_ID_INVALID');
  const runCodexFixture=configuration.runCodexFixture===true;
  const runJobs=configuration.runJobs===true;
  const resetAfterJob=configuration.resetAfterJob===true;
  if ((runCodexFixture||runJobs) && configuration.receiveTasks!==true) throw new Error('NODE_FIXTURE_REQUIRES_TASK_POLLING');
  const supportedOperations=['heartbeat'];
  if (configuration.receiveTasks===true) supportedOperations.push('receive-approved-copy');
  if (runCodexFixture) supportedOperations.push('run-approved-codex-fixture');
  if (runJobs) supportedOperations.push('run-approved-job');
  function certificate(file: string): string {
    if (typeof file !== 'string' || !file) throw new Error('NODE_CERTIFICATE_FILE_REQUIRED');
    const target = path.resolve(path.dirname(configPath),file);
    const stat = fs.lstatSync(target);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1 || stat.size > 1024 * 1024) {
      throw new Error('NODE_CERTIFICATE_FILE_INVALID');
    }
    return fs.readFileSync(target,'utf8');
  }
  const client = new WorkerControlClient({
    endpoint: configuration.controllerUrl, certificateFingerprint: configuration.controllerFingerprint,
    cert: certificate(configuration.certificateFile), key: certificate(configuration.privateKeyFile),
    ca: certificate(configuration.caFile),
  });
  const root = path.join(process.env.LOCALAPPDATA || os.homedir(),'MultiWorker-Node',configuration.nodeId);
  fs.mkdirSync(root,{recursive:true});
  const lock = new NodeProcessLock(root);
  const session = lock.session;
  const logPath = path.join(root,session+'.jsonl');
  const log = (state: string, detail?: string) => {
    const entry = {at:new Date().toISOString(),session,nodeId:configuration.nodeId,pid:process.pid,
      processStartFileTime:lock.startFileTime,state,detail,
      supportedOperations,taskExecutionEnabled:runCodexFixture||runJobs};
    fs.appendFileSync(logPath,JSON.stringify(entry)+'\n');
    console.log(JSON.stringify(entry));
  };
  try {
    log('STARTING');
    if (lock.recoveredSession) log('PREVIOUS_OWNER_EXIT_CONFIRMED',lock.recoveredSession);
    let failures=0;
    while (!signal.aborted) {
      try {
        await client.heartbeat(configuration.nodeId,signal);
        log('ONLINE_IDLE');
        if (configuration.receiveTasks === true) {
          const offer=await client.claim(configuration.nodeId,signal);
          if (offer) {
            const taskRoot=path.join(root,'tasks');fs.mkdirSync(taskRoot,{recursive:true});
            try {
              if (runJobs && offer.grant.operation==='execute') {
                const heartbeat=setInterval(()=>{
                  if(!signal.aborted)void client.heartbeat(configuration.nodeId,signal).catch(()=>{});
                },10000);
                try {
                  await runApprovedJob(client,offer,taskRoot,path.join(path.dirname(configPath),'native'),signal,resetAfterJob);
                } finally { clearInterval(heartbeat); }
                log('TASK_JOB_RESULT_RECEIVED',offer.grant.runId);
              } else if (runCodexFixture && offer.grant.operation==='execute') {
                const heartbeat=setInterval(()=>{
                  if(!signal.aborted)void client.heartbeat(configuration.nodeId,signal).catch(()=>{});
                },10000);
                try {
                  await runApprovedCodexFixture(client,offer,taskRoot,path.join(path.dirname(configPath),'native'),signal);
                } finally { clearInterval(heartbeat); }
                log('TASK_FIXTURE_RESULT_RECEIVED',offer.grant.runId);
              } else {
                const received=await receiveApprovedWorkerTask(client,offer,taskRoot,signal);
                await client.acknowledgeSnapshot(offer,signal);
                log(received.reused?'TASK_COPY_RECHECKED':'TASK_COPY_RECEIVED',offer.grant.runId);
              }
            } catch (error) {
              if (/NODE_TASK_(?:EXECUTION_REQUIRES_RECOVERY_REVIEW|PARTIAL_COPY_REQUIRES_REVIEW)/.test((error as Error).message)) {
                log('TASK_REQUIRES_RECOVERY_REVIEW', (error as Error).message);
                await client.reportRecoveryRequired(configuration.nodeId, offer.grant.runId, (error as Error).message, signal).catch(() => {});
              }
              if (!(error instanceof WorkerControlError) || error.status !== 403 ||
                  error.message !== 'WORKER_TRANSFER_NOT_AUTHORIZED') throw error;
              log('TASK_COPY_AUTHORIZATION_ENDED',offer.grant.runId);
            }
          }
        }
        failures=0;
      } catch (error) {
        if (signal.aborted) break;
        if (error instanceof WorkerControlError && error.status === 403) {
          log('AUTHORIZATION_DENIED',error.message);
          throw error;
        }
        if (/NODE_TASK_(?:EXECUTION_REQUIRES_RECOVERY_REVIEW|PARTIAL_COPY_REQUIRES_REVIEW)/.test((error as Error).message)) {
          log('TASK_REQUIRES_RECOVERY_REVIEW',(error as Error).message);
          throw error;
        }
        failures++;
        log('CONNECTION_FAILED',(error as Error).message);
        if (failures>=5) throw new Error('NODE_RETRY_LIMIT_REACHED');
      }
      try { await sleep(Math.min(30000,5000*2**failures),undefined,{signal}); }
      catch (error) { if (!signal.aborted) throw error; }
    }
    log('STOPPED');
  } finally {
    lock.release();
  }
}

if (require.main===module) {
  const configurationFile=process.argv[2];
  if (!configurationFile) {
    console.error('Usage: node node-agent.js <node-configuration.json>');
    process.exitCode=2;
  } else {
    const controller=new AbortController();
    process.once('SIGINT',()=>controller.abort());
    process.once('SIGTERM',()=>controller.abort());
    runNodeAgent(configurationFile,controller.signal).catch(error=>{
      console.error((error as Error).message);
      process.exitCode=1;
    });
  }
}
