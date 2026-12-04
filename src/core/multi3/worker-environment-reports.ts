import type { Multi3Context } from './bootstrap';
import { canonicalJson, sha256, transaction } from './db';
import { normalizedEnvironmentReport } from '../../worker/environment-evidence';

/** Read-only environment observations. No observation can approve isolation or enable an execution capability. */
export class WorkerEnvironmentReports {
  constructor(private readonly context:Pick<Multi3Context,'db'|'audit'|'executionNodes'>) {
    context.db.exec(`CREATE TABLE IF NOT EXISTS worker_environment_reports (
      node_id TEXT PRIMARY KEY REFERENCES execution_nodes(id),report_json TEXT NOT NULL,
      report_sha256 TEXT NOT NULL,received_at INTEGER NOT NULL
    )`);
  }
  record(nodeId:string,body:any,fingerprint:string):{reportSha256:string} {
    return transaction(this.context.db,()=>{
      const node=this.context.executionNodes.requireOnline(nodeId);
      if(node.certificateFingerprint!==fingerprint||!node.capabilities.includes('environment.inspect')) {
        throw new Error('WORKER_ENVIRONMENT_IDENTITY_DENIED');
      }
      if(!body || !/^[0-9a-f]{40}$/.test(body.sourceHead) || typeof node.workerPackageSha256!=='string' ||
         body.packageManifestSha256!==node.workerPackageSha256 ||
         !node.inspectionToolSha256 || body.inspectionToolSha256!==node.inspectionToolSha256 ||
         body.facts?.schemaVersion!==1 || typeof body.facts.machine?.isHyperVGuest!=='boolean' ||
         !body.facts.executionIdentity || typeof body.facts.executionIdentity.elevatedAdministrator!=='boolean') {
        throw new Error('WORKER_ENVIRONMENT_REPORT_INVALID');
      }
      const report=normalizedEnvironmentReport(body);
      const serialized=canonicalJson(report);
      if(Buffer.byteLength(serialized)>24*1024)throw new Error('WORKER_ENVIRONMENT_REPORT_TOO_LARGE');
      const reportSha256=sha256(serialized);
      const existing=this.context.db.prepare('SELECT report_sha256 FROM worker_environment_reports WHERE node_id=?').get(nodeId);
      if(existing) {
        if(existing.report_sha256!==reportSha256)throw new Error('WORKER_ENVIRONMENT_REPORT_ALREADY_RECORDED');
        return {reportSha256};
      }
      this.context.db.prepare('INSERT INTO worker_environment_reports VALUES (?,?,?,?)').run(nodeId,serialized,reportSha256,Date.now());
      this.context.audit.append({correlationId:nodeId,actorType:'SYSTEM',actorId:nodeId,
        action:'WORKER_ENVIRONMENT_OBSERVED',targetType:'EXECUTION_NODE',targetId:nodeId,afterHash:reportSha256,result:'OK'});
      return {reportSha256};
    });
  }
}
