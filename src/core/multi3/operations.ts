import crypto from 'node:crypto';
import { AuditLog } from './audit';
import { Multi3Db, now, transaction } from './db';
import { FileGuard } from './files';

export class FileAccessService {
  constructor(private readonly db: Multi3Db, private readonly audit: AuditLog, private readonly guard: FileGuard) {}

  access(projectId: string, agentId: string, operation: 'read' | 'write', root: string, path: string): { allowed: boolean; fullPath?: string; reason?: string } {
    try {
      const fullPath = operation === 'read' ? this.guard.assertRead(root, path, agentId) : this.guard.assertWrite(root, path, agentId);
      this.db.prepare('INSERT INTO file_access_log (id,project_id,agent_id,operation,path,allowed,reason,created_at) VALUES (?,?,?,?,?,?,?,?)')
        .run(crypto.randomUUID(), projectId, agentId, operation, path, 1, null, now());
      this.audit.append({ projectId, correlationId: crypto.randomUUID(), actorType: 'AI', actorId: agentId, action: 'FILE_ACCESS_ALLOWED', targetType: 'FILE', targetId: path, result: 'OK' });
      return { allowed: true, fullPath };
    } catch (error) {
      const reason = (error as Error).message;
      this.db.prepare('INSERT INTO file_access_log (id,project_id,agent_id,operation,path,allowed,reason,created_at) VALUES (?,?,?,?,?,?,?,?)')
        .run(crypto.randomUUID(), projectId, agentId, operation, path, 0, reason, now());
      this.audit.append({ projectId, correlationId: crypto.randomUUID(), actorType: 'AI', actorId: agentId, action: 'FILE_ACCESS_DENIED', targetType: 'FILE', targetId: path, result: 'DENIED' });
      return { allowed: false, reason };
    }
  }
}

export type DefectStatus = 'OPEN' | 'FIXING' | 'FIXED' | 'VERIFIED' | 'CLOSED';
const DEFECT_TRANSITIONS: Record<DefectStatus, DefectStatus[]> = {
  OPEN: ['FIXING'],
  FIXING: ['FIXED'],
  FIXED: ['VERIFIED'],
  VERIFIED: ['CLOSED'],
  CLOSED: [],
};

export class DefectService {
  constructor(private readonly db: Multi3Db, private readonly audit: AuditLog) {}

  open(projectId: string, title: string, severity: string, foundBy: string, taskId?: string): string {
    const id = crypto.randomUUID();
    transaction(this.db, () => {
      this.db.prepare('INSERT INTO defects (id,project_id,task_id,title,severity,status,found_by,created_at) VALUES (?,?,?,?,?,?,?,?)')
        .run(id, projectId, taskId ?? null, title, severity, 'OPEN', foundBy, now());
      this.db.prepare('INSERT INTO defect_events (id,defect_id,from_status,to_status,actor_id,note,created_at) VALUES (?,?,NULL,?,?,?,?)')
        .run(crypto.randomUUID(), id, 'OPEN', foundBy, 'opened', now());
      this.audit.append({ projectId, correlationId: crypto.randomUUID(), actorType: 'AI', actorId: foundBy, action: 'DEFECT_OPENED', targetType: 'DEFECT', targetId: id, result: 'OK' });
    });
    return id;
  }

  transition(defectId: string, to: DefectStatus, actorId: string, note = ''): void {
    transaction(this.db, () => {
      const defect = this.db.prepare('SELECT * FROM defects WHERE id=?').get(defectId) as any;
      if (!defect) throw new Error('DEFECT_NOT_FOUND');
      const from = defect.status as DefectStatus;
      if (!DEFECT_TRANSITIONS[from]?.includes(to)) throw new Error(`ILLEGAL_DEFECT_TRANSITION:${from}->${to}`);
      this.db.prepare('UPDATE defects SET status=?,closed_at=? WHERE id=?').run(to, to === 'CLOSED' ? now() : null, defectId);
      this.db.prepare('INSERT INTO defect_events (id,defect_id,from_status,to_status,actor_id,note,created_at) VALUES (?,?,?,?,?,?,?)')
        .run(crypto.randomUUID(), defectId, from, to, actorId, note, now());
      this.audit.append({ projectId: defect.project_id, correlationId: crypto.randomUUID(), actorType: 'AI', actorId, action: 'DEFECT_TRANSITION', targetType: 'DEFECT', targetId: defectId, result: 'OK' });
    });
  }
}

export class AgentPanelService {
  constructor(private readonly db: Multi3Db) {}

  snapshot(): Array<{ agentId: string; status: string; activeTasks: number; lastRunStatus: string | null; lastActivityAt: number | null }> {
    const agents = this.db.prepare('SELECT id,exam_status FROM agents ORDER BY id').all() as any[];
    return agents.map(agent => {
      const active = Number((this.db.prepare("SELECT COUNT(*) AS n FROM plan_tasks WHERE owner_agent_id=? AND status IN ('READY','RUNNING')").get(agent.id) as any).n);
      const last = this.db.prepare('SELECT status,ended_at,started_at FROM runtime_runs WHERE task_run_id IN (SELECT id FROM task_runs WHERE developer_agent_id=?) ORDER BY COALESCE(ended_at,started_at) DESC LIMIT 1').get(agent.id) as any;
      return { agentId: agent.id, status: agent.exam_status, activeTasks: active, lastRunStatus: last?.status ?? null, lastActivityAt: last?.ended_at ?? last?.started_at ?? null };
    });
  }
}
