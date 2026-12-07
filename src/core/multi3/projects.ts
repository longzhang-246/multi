import crypto from 'node:crypto';
import fs from 'node:fs';
import { AuditLog } from './audit';
import { Multi3Db, now, transaction } from './db';
import { ProgressService } from './governance';
import { AgentPanelService } from './operations';
import { RoadmapService } from './roadmap';

export class ProjectService {
  constructor(private readonly db: Multi3Db, private readonly audit: AuditLog) {}

  create(name: string, rootPath: string, description = ''): string {
    if (!name.trim()) throw new Error('PROJECT_NAME_REQUIRED');
    if (!fs.existsSync(rootPath)) throw new Error('PROJECT_ROOT_NOT_FOUND');
    const root=fs.realpathSync.native(rootPath);
    const fresh=!fs.lstatSync(rootPath).isSymbolicLink() && fs.readdirSync(root).length===0;
    const id = crypto.randomUUID();
    transaction(this.db, () => {
      this.db.prepare('INSERT INTO projects (id,name,root_path,created_at) VALUES (?,?,?,?)').run(id, name.trim(), root, now());
      this.db.prepare('INSERT INTO project_meta (project_id,description,status,updated_at) VALUES (?,?,?,?)').run(id, description, 'ACTIVE', now());
      this.db.prepare('INSERT INTO project_modes (project_id,mode,baseline_json,approval_id,updated_at) VALUES (?,?,?,?,?)').run(id, fresh?'new':'analyze', JSON.stringify(fresh?{emptyRootAtRegistration:root}:{}), null, now());
      this.audit.append({ projectId: id, correlationId: crypto.randomUUID(), actorType: 'BOSS', action: 'PROJECT_CREATED', targetType: 'PROJECT', targetId: id, result: 'OK' });
    });
    return id;
  }

  list(): any[] {
    return this.db.prepare(`SELECT p.id,p.name,p.root_path,p.created_at,m.description,m.status,m.updated_at,
      (SELECT COUNT(*) FROM plans pl WHERE pl.project_id=p.id) AS plans,
      (SELECT COUNT(*) FROM plan_tasks t JOIN plan_versions v ON v.id=t.plan_version_id JOIN plans pl ON pl.id=v.plan_id WHERE pl.project_id=p.id) AS tasks
      FROM projects p LEFT JOIN project_meta m ON m.project_id=p.id ORDER BY p.created_at DESC`).all();
  }

  get(projectId: string): any {
    return this.db.prepare(`SELECT p.*,m.description,m.status,m.updated_at FROM projects p LEFT JOIN project_meta m ON m.project_id=p.id WHERE p.id=?`).get(projectId);
  }

  update(projectId: string, patch: { name?: string; description?: string }): void {
    transaction(this.db, () => {
      if (!this.get(projectId)) throw new Error('PROJECT_NOT_FOUND');
      if (patch.name !== undefined) {
        if (!patch.name.trim()) throw new Error('PROJECT_NAME_REQUIRED');
        this.db.prepare('UPDATE projects SET name=? WHERE id=?').run(patch.name.trim(), projectId);
      }
      if (patch.description !== undefined) this.db.prepare('UPDATE project_meta SET description=?,updated_at=? WHERE project_id=?').run(patch.description, now(), projectId);
      this.audit.append({ projectId, correlationId: crypto.randomUUID(), actorType: 'BOSS', action: 'PROJECT_UPDATED', targetType: 'PROJECT', targetId: projectId, result: 'OK' });
    });
  }

  setStatus(projectId: string, status: 'ACTIVE' | 'PAUSED' | 'CLOSED'): void {
    transaction(this.db, () => {
      if (!this.get(projectId)) throw new Error('PROJECT_NOT_FOUND');
      this.db.prepare('INSERT INTO project_meta (project_id,description,status,updated_at) VALUES (?,?,?,?) ON CONFLICT(project_id) DO UPDATE SET status=excluded.status,updated_at=excluded.updated_at')
        .run(projectId, this.get(projectId).description || '', status, now());
      this.audit.append({ projectId, correlationId: crypto.randomUUID(), actorType: 'BOSS', action: `PROJECT_${status}`, targetType: 'PROJECT', targetId: projectId, result: 'OK' });
    });
  }

  team(projectId: string): any[] {
    return this.db.prepare(`SELECT a.id,a.name,a.role,a.exam_status AS examStatus,a.permissions_json AS permissions,
      p.provider,p.model,p.model_version AS modelVersion,p.role AS profileRole,p.exam_status AS profileExamStatus,
      (SELECT COUNT(*) FROM task_runs r WHERE r.developer_agent_id=a.id) AS runs,
      (SELECT status FROM task_runs r WHERE r.developer_agent_id=a.id ORDER BY started_at DESC LIMIT 1) AS lastRunStatus
      FROM project_agents pa JOIN agents a ON a.id=pa.agent_id
      LEFT JOIN agent_profiles p ON p.agent_id=a.id
      WHERE pa.project_id=? ORDER BY a.id`).all(projectId).map((r: any) => ({ ...r, permissions: JSON.parse(r.permissions || '[]') }));
  }

  results(projectId: string): any[] {
    const rows = this.db.prepare(`SELECT d.id,d.plan_version_id AS planVersionId,d.status,d.accepted_by AS acceptedBy,d.accepted_at AS acceptedAt,
      (SELECT COUNT(*) FROM actual_artifacts a WHERE a.delivery_id=d.id) AS artifactCount
      FROM deliveries d WHERE d.project_id=? ORDER BY d.id DESC`).all(projectId) as any[];
    return rows.map(r => ({ ...r, artifacts: this.db.prepare('SELECT path,size,sha256 FROM actual_artifacts WHERE delivery_id=? ORDER BY path').all(r.id) }));
  }

  workbench(projectId: string): any {
    const project = this.get(projectId);
    if (!project) throw new Error('PROJECT_NOT_FOUND');
    const plan = this.db.prepare(`SELECT v.id,v.version,v.status,v.content_hash FROM plan_versions v JOIN plans p ON p.id=v.plan_id WHERE p.project_id=? ORDER BY v.created_at DESC, v.version DESC LIMIT 1`).get(projectId) as any;
    const progress = plan ? new ProgressService(this.db).compute(plan.id) : null;
    const roadmap = plan ? new RoadmapService(this.db).get(plan.id) : { nodes: [], edges: [], nextReady: [], blocked: [] };
    if (roadmap.nodes.length) {
      const evidence = this.db.prepare(`SELECT r.task_id AS taskId,COUNT(e.id) AS n FROM task_runs r LEFT JOIN task_evidence e ON e.task_run_id=r.id WHERE r.task_id IN (${roadmap.nodes.map(() => '?').join(',')}) GROUP BY r.task_id`).all(...roadmap.nodes.map((node: any) => node.id)) as any[];
      const counts = new Map(evidence.map((row) => [row.taskId, Number(row.n)]));
      roadmap.nodes = roadmap.nodes.map((node: any) => ({ ...node, evidenceCount: counts.get(node.id) || 0 }));
    }
    const requirementGate = this.db.prepare("SELECT v.status FROM requirement_versions v JOIN requirements r ON r.id=v.requirement_id WHERE r.project_id=? ORDER BY v.created_at DESC, v.version DESC LIMIT 1").get(projectId) as any;
    const engineeringGate = this.db.prepare("SELECT v.status FROM plan_versions v JOIN plans p ON p.id=v.plan_id WHERE p.project_id=? ORDER BY v.created_at DESC, v.version DESC LIMIT 1").get(projectId) as any;
    const deliveryGate = this.db.prepare("SELECT status FROM deliveries WHERE project_id=? ORDER BY rowid DESC LIMIT 1").get(projectId) as any;
    const gates = { requirement: requirementGate?.status || 'NONE', engineering: engineeringGate?.status || 'NONE', delivery: deliveryGate?.status || 'NONE' };
    const evidenceGate = roadmap.nodes.filter((node: any) => node.status === 'COMPLETED' && Number(node.evidenceCount || 0) === 0);
    const pendingApprovals = Number((this.db.prepare('SELECT COUNT(*) AS n FROM boss_approvals WHERE consumed_at IS NULL').get() as any).n);
    const requirement = this.db.prepare('SELECT original_text AS goal FROM requirements WHERE project_id=? ORDER BY created_at DESC LIMIT 1').get(projectId) as any;
    return {
      gates,
      project: { id: project.id, name: project.name, description: project.description || '', goal: requirement?.goal || project.description || '', status: project.status || 'ACTIVE', rootPath: project.root_path },
      evidenceGate: { completedWithoutEvidence: evidenceGate.length, tasks: evidenceGate.map((node: any) => node.id) },
      plan, progress, roadmap,
      agents: new AgentPanelService(this.db).snapshot(),
      pendingApprovals,
      costs: { currency: 'USD', spent: null, budget: null, note: 'NO_REAL_BILLING_DATA' },
    };
  }
}
