import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ApprovalCenter } from './approvals';
import { AuditLog } from './audit';
import { canonicalJson, Multi3Db, sha256 } from './db';
import { ProjectModeService } from './project-modes';

type FileState = Map<string, { size: number; sha256: string }>;

export function snapshot(root: string): FileState {
  const state: FileState = new Map();
  const walk = (dir: string, relative: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (!relative && entry.name === '.git' && !entry.isFile()) throw new Error('AUTO_RUNNER_WORKTREE_METADATA_INVALID');
      const rel = path.posix.join(relative, entry.name); const full = path.join(dir, entry.name);
      if (entry.isSymbolicLink() || (!entry.isDirectory() && !entry.isFile()) || (entry.isFile() && fs.lstatSync(full).nlink!==1)) throw new Error('PROJECT_REALPATH_ESCAPE:'+rel);
      if (entry.isDirectory()) walk(full, rel);
      else if (entry.isFile()) state.set(rel, { size: fs.statSync(full).size, sha256: sha256(fs.readFileSync(full)) });
    }
  };
  if (fs.lstatSync(root).isSymbolicLink()) throw new Error('RUNNER_WORKTREE_LINK');
  walk(root, '');
  if (new Set([...state.keys()].map(file=>file.toLowerCase())).size!==state.size) throw new Error('RUNNER_CASE_COLLISION');
  return state;
}

export function changes(before: FileState, after: FileState): Array<{ path: string; size: number; sha256: string }> {
  const result: Array<{ path: string; size: number; sha256: string }> = [];
  for (const [relative, current] of after) {
    const previous = before.get(relative);
    if (!previous || previous.sha256 !== current.sha256) result.push({ path: relative, size: current.size, sha256: current.sha256 });
  }
  for (const [relative] of before) if (!after.has(relative)) result.push({ path: relative, size: 0, sha256: '' });
  return result.sort((a, b) => a.path.localeCompare(b.path));
}


export function runnerTree(runId: string): string {
  if (!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(runId)) throw new Error('RUNNER_ID_INVALID');
  return path.join(os.tmpdir(), 'm3-auto-worktrees', runId);
}

export function snapshotHash(state: FileState): string {
  return sha256(canonicalJson([...state].sort(([a],[b])=>a<b?-1:a>b?1:0)));
}

export function verifyRunnerEvidence(db:Multi3Db,audit:AuditLog,runId:string,evidence?:any) {
  const row=db.prepare(`SELECT r.idempotency_key,p.id AS projectId,p.root_path
    FROM task_runs r JOIN plan_tasks t ON t.id=r.task_id
    JOIN plan_versions v ON v.id=t.plan_version_id JOIN plans a ON a.id=v.plan_id
    JOIN projects p ON p.id=a.project_id WHERE r.id=?`).get(runId);
  if (!row?.idempotency_key.startsWith('auto:')) return;
  const saved=db.prepare("SELECT payload_json FROM task_evidence WHERE task_run_id=? AND kind='COMPLETION' ORDER BY rowid DESC LIMIT 1").get(runId);
  const manifest=evidence??(saved && JSON.parse(saved.payload_json));
  const root=runnerTree(runId);
  if (manifest?.kind!=='AUTO_RUNNER_FILE_EVIDENCE' || manifest.projectId!==row.projectId ||
      manifest.worktreePath!==fs.realpathSync(root) || !Array.isArray(manifest.before) ||
      manifest.projectRoot!==fs.realpathSync(row.root_path)) throw new Error('RUNNER_MANIFEST_REQUIRED');
  const modes=new ProjectModeService(db,new ApprovalCenter(db,audit));
  modes.assertExecutionAllowed(row.projectId);
  const baseline=db.prepare("SELECT payload_json FROM task_evidence WHERE task_run_id=? AND kind='AUTO_RUNNER_BASELINE' ORDER BY rowid DESC LIMIT 1").get(runId);
  if (!baseline) throw new Error('RUNNER_BASELINE_REQUIRED');
  const initial=JSON.parse(baseline.payload_json);
  if (initial.worktreePath!==manifest.worktreePath || initial.base!==manifest.worktreeBase ||
      canonicalJson(initial.before)!==canonicalJson(manifest.before)) throw new Error('RUNNER_BASELINE_MISMATCH');
  const after=snapshot(root), before=new Map(initial.before) as FileState;
  if (snapshotHash(after)!==manifest.afterHash) throw new Error('RUNNER_WORKTREE_DRIFT');
  const changed=changes(before,after);
  if (canonicalJson(changed)!==canonicalJson(manifest.artifacts)) throw new Error('RUNNER_MANIFEST_MISMATCH');
  for (const item of changed) modes.assertWritable(row.projectId,item.path,root);
  return changed;
}

export function windowsProcessStart(pid:number): string|null|undefined {
  if(process.platform!=='win32' || !Number.isSafeInteger(pid) || pid<=0) return undefined;
  const launcher=path.resolve(__dirname,'../../../native/auto-runner-launcher.exe');
  const result=spawnSync(launcher,['--process-start',String(pid)],{encoding:'utf8',timeout:5000,windowsHide:true});
  if(result.status===3) return null;
  const started=result.stdout?.trim();
  return result.status===0 && /^\d+$/.test(started||'') ? started : undefined;
}

export function recoverRunnerTrees(db:Multi3Db,audit?:AuditLog): void {
  if(process.platform!=='win32') return;
  const rows=db.prepare("SELECT r.id,r.fencing_token,r.task_id,e.payload_json,p.root_path,p.id AS projectId FROM task_runs r JOIN task_evidence e ON e.task_run_id=r.id AND e.kind='AUTO_RUNNER_BASELINE' JOIN plan_tasks t ON t.id=r.task_id JOIN plan_versions v ON v.id=t.plan_version_id JOIN plans a ON a.id=v.plan_id JOIN projects p ON p.id=a.project_id WHERE r.status IN ('FAILED','CANCELLED') AND r.idempotency_key LIKE 'auto:%'").all();
  for (const row of rows) {
    const blocked=(reason:string)=>{
      if (!audit || db.prepare("SELECT 1 FROM audit_events WHERE correlation_id=? AND action=?").get(row.id,'AUTO_RUNNER_RECOVERY_BLOCKED_'+reason)) return;
      audit.append({projectId:row.projectId,correlationId:row.id,actorType:'SYSTEM',
        action:'AUTO_RUNNER_RECOVERY_BLOCKED_'+reason,targetType:'TASK_RUN',targetId:row.id,result:'DENIED'});
    };
    try {
      const initial=JSON.parse(row.payload_json);
      if (initial.fencingToken!==row.fencing_token) { blocked('FENCE'); continue; }
      if (!Number.isSafeInteger(initial.ownerPid) || initial.ownerPid<=0) { blocked('OWNER_IDENTITY'); continue; }
      const ownerStart=windowsProcessStart(initial.ownerPid);
      if (ownerStart===undefined || (ownerStart!==null && ownerStart!==initial.ownerStartFileTime)) {
        blocked('OWNER_IDENTITY'); continue;
      }
      if(ownerStart!==null) continue;
      const latest=db.prepare("SELECT payload_json FROM task_evidence WHERE task_run_id=? AND kind='AUTO_RUNNER_PROCESS' ORDER BY rowid DESC LIMIT 1").get(row.id);
      if (initial.leaseExpiresAt>Date.now()) continue;
      if (db.prepare('SELECT 1 FROM task_leases WHERE task_id=? AND fencing_token=? AND lease_expires_at>?')
        .get(row.task_id,row.fencing_token,Date.now())) continue;
      if (latest) {
        const worker=JSON.parse(latest.payload_json);
        if (worker.state!=='CLOSED') {
          if (worker.state!=='RUNNING'||!Number.isSafeInteger(worker.pid)||worker.pid<=0||typeof worker.jobName!=='string') continue;
          const workerStart=windowsProcessStart(worker.pid);
          if(workerStart===undefined || (workerStart!==null && workerStart!==worker.startFileTime)) {
            blocked('WORKER_IDENTITY'); continue;
          }
          if(workerStart!==null) continue;
          const launcher=path.resolve(__dirname,'../../../native/auto-runner-launcher.exe');
          execFileSync(launcher,['--probe-job',worker.jobName],{stdio:'ignore',timeout:10000,windowsHide:true});
        }
      }
      const root=runnerTree(row.id);
      if (initial.worktreePath!==root || fs.realpathSync.native(root).toLowerCase()!==root.toLowerCase()) continue;
      const original=fs.realpathSync.native(row.root_path);
      const relative=path.relative(original,root);
      if (!relative || (!path.isAbsolute(relative) && relative!=='..' && !relative.startsWith('..'+path.sep))) continue;
      if (snapshotHash(snapshot(root))!==snapshotHash(new Map(initial.before))) { blocked('UNKNOWN_FILES'); continue; }
      audit?.append({projectId:row.projectId,correlationId:row.id,actorType:'SYSTEM',action:'AUTO_RUNNER_RECOVERY_REMOVE_REQUESTED',targetType:'TASK_RUN',targetId:row.id,result:'OK'});
      const launcher=path.resolve(__dirname,'../../../native/auto-runner-launcher.exe');
      const recoveryJob='Local\\Multi3Runner-'+sha256('recover:'+row.id).slice(0,32);
      execFileSync(launcher,['--owner',String(process.pid),'--job',recoveryJob,
        'git','-C',original,'worktree','remove',root],{stdio:'ignore',timeout:10000,windowsHide:true});
      const registered=execFileSync('git',['-C',original,'worktree','list','--porcelain','-z'],{encoding:'utf8',timeout:10000,windowsHide:true})
        .split('\0').some(field=>field.startsWith('worktree ') && path.relative(root,field.slice(9))==='');
      if (registered || fs.existsSync(root)) throw new Error('RUNNER_RECOVERY_NOT_REMOVED');
      audit?.append({projectId:row.projectId,correlationId:row.id,actorType:'SYSTEM',action:'AUTO_RUNNER_RECOVERY_REMOVED',targetType:'TASK_RUN',targetId:row.id,result:'OK'});
    } catch {
      if (fs.existsSync(runnerTree(row.id))) blocked('UNVERIFIED');
    }
  }
}
