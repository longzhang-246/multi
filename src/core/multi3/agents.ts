import { AgentProfileService } from './agent-profiles';
import crypto from 'node:crypto';
import { AuditLog } from './audit';
import { Multi3Db, now, transaction } from './db';

export const ROLE_PERMISSIONS: Record<string, string[]> = {
  commander: ['project.read', 'plan.read', 'task.assign', 'agent.read'],
  architect: ['project.read', 'plan.propose', 'plan.read', 'task.assign', 'agent.read'],
  senior_developer: ['project.read', 'file.read', 'file.write', 'task.execute', 'git.worktree', 'test.execute'],
  developer: ['project.read', 'file.read', 'file.write', 'task.execute', 'git.worktree', 'test.execute'],
  tester: ['project.read', 'file.read', 'test.execute', 'review.findings'],
  reviewer: ['project.read', 'file.read', 'review.execute', 'review.findings'],
  integrator: ['project.read', 'file.read', 'git.integrate', 'test.execute'],
  docs: ['project.read', 'file.read', 'docs.write'],
  analyst: ['project.read', 'file.read', 'analysis.write'],
  assistant: ['project.read', 'file.read'],
  planner: ['project.read', 'plan.read', 'task.assign', 'agent.read'],
  worker: ['project.read', 'file.read', 'file.write', 'task.execute', 'git.worktree', 'test.execute'],
  fixer: ['project.read', 'file.read', 'file.write', 'task.execute', 'git.worktree', 'test.execute'],
  ui_designer: ['project.read', 'file.read', 'file.write'],
  clerk: ['project.read', 'file.read'],
  documentation: ['project.read', 'file.read', 'docs.write'],
  librarian: ['project.read', 'file.read'],
  project_manager: ['project.read', 'plan.read', 'task.assign', 'agent.read'],
  lead_developer: ['project.read', 'file.read', 'file.write', 'task.execute', 'git.worktree', 'test.execute'],
  assistant_developer: ['project.read', 'file.read', 'file.write', 'task.execute', 'test.execute'],
  bug_fixer: ['project.read', 'file.read', 'file.write', 'task.execute', 'git.worktree', 'test.execute'],
};

export interface AgentInput {
  id: string;
  name: string;
  role: string;
  examStatus: 'PASSED' | 'FAILED' | 'PENDING';
  permissions?: string[];
}

export class AgentRegistry {
  constructor(private readonly db: Multi3Db, private readonly audit: AuditLog) {}

  register(projectId: string, input: AgentInput): void {
    if (input.examStatus === 'PASSED') throw new Error('DIRECT_PASSED_FORBIDDEN:USE_EXAM_SERVICE');
    if (!ROLE_PERMISSIONS[input.role]) throw new Error(`UNKNOWN_ROLE:${input.role}`);
    const permissions = input.permissions ?? ROLE_PERMISSIONS[input.role];
    transaction(this.db, () => {
      this.db.prepare(`INSERT INTO agents (id,name,role,exam_status,permissions_json) VALUES (?,?,?,?,?)
        ON CONFLICT(id) DO UPDATE SET name=excluded.name,role=excluded.role,exam_status=excluded.exam_status,permissions_json=excluded.permissions_json`)
        .run(input.id, input.name, input.role, input.examStatus, JSON.stringify(permissions));
      this.db.prepare('INSERT OR IGNORE INTO project_agents (project_id,agent_id) VALUES (?,?)').run(projectId, input.id);
      this.db.prepare('INSERT OR IGNORE INTO agent_availability (agent_id,available,max_load) VALUES (?,1,2)').run(input.id);
      this.audit.append({ projectId, correlationId: crypto.randomUUID(), actorType: 'BOSS', action: 'AGENT_REGISTERED', targetType: 'AGENT', targetId: input.id, result: 'OK' });
    });
  }

  permissions(agentId: string): string[] {
    return new AgentProfileService(this.db, this.audit).permissions(agentId);
  }

  assertPermission(agentId: string, permission: string): void {
    const agent = this.db.prepare('SELECT * FROM agents WHERE id=?').get(agentId) as any;
    if (!agent) throw new Error('AGENT_NOT_FOUND');
    if (agent.exam_status !== 'PASSED') throw new Error('AGENT_NOT_EXAMINED');
    if (!this.permissions(agentId).includes(permission)) throw new Error(`PERMISSION_DENIED:${permission}`);
  }

  setAvailability(agentId: string, available: boolean, maxLoad: number): void {
    this.db.prepare('INSERT INTO agent_availability (agent_id,available,max_load) VALUES (?,?,?) ON CONFLICT(agent_id) DO UPDATE SET available=excluded.available,max_load=excluded.max_load')
      .run(agentId, available ? 1 : 0, Math.max(1, maxLoad));
  }

  workload(agentId: string): number {
    return Number((this.db.prepare("SELECT COUNT(*) AS n FROM plan_tasks WHERE owner_agent_id=? AND status IN ('READY','RUNNING')").get(agentId) as any).n);
  }
}

export class AssignmentService {
  constructor(private readonly db: Multi3Db, private readonly agents: AgentRegistry, private readonly audit: AuditLog) {}

  assign(planVersionId: string, taskKey: string, candidates: string[]): string {
    return transaction(this.db, () => {
      const plan = this.db.prepare('SELECT * FROM plan_versions WHERE id=?').get(planVersionId) as any;
      if (!plan) throw new Error('PLAN_NOT_FOUND');
      if (plan.status !== 'PROPOSED') throw new Error('PLAN_IMMUTABLE_AFTER_APPROVAL');
      const task = this.db.prepare('SELECT * FROM plan_tasks WHERE plan_version_id=? AND task_key=?').get(planVersionId, taskKey) as any;
      if (!task) throw new Error('TASK_NOT_FOUND');
      const projectId = (this.db.prepare('SELECT project_id FROM plans WHERE id=?').get(plan.plan_id) as any).project_id;
      const valid: Array<{ id: string; load: number }> = [];
      for (const id of candidates) {
        const agent = this.db.prepare('SELECT * FROM agents WHERE id=?').get(id) as any;
        const member = this.db.prepare('SELECT 1 FROM project_agents WHERE project_id=? AND agent_id=?').get(projectId, id);
        const availability = this.db.prepare('SELECT * FROM agent_availability WHERE agent_id=?').get(id) as any;
        if (!agent || !member || agent.exam_status !== 'PASSED' || !availability?.available) continue;
        if (!this.agents.permissions(id).includes('task.execute')) continue;
        const load = this.agents.workload(id);
        if (load >= availability.max_load) continue;
        valid.push({ id, load });
      }
      if (!valid.length) throw new Error('NO_QUALIFIED_AGENT');
      valid.sort((a, b) => a.load - b.load || a.id.localeCompare(b.id));
      const chosen = valid[0];
      const ownerUpdate = this.db.prepare("UPDATE plan_tasks SET owner_agent_id=? WHERE id=? AND status='PENDING' AND owner_agent_id=?").run(chosen.id, task.id, task.owner_agent_id);
      if (ownerUpdate.changes !== 1) throw new Error('TASK_OWNER_CONFLICT');
      this.db.prepare('INSERT INTO assignment_decisions (id,plan_version_id,task_id,agent_id,reason_json,created_at) VALUES (?,?,?,?,?,?)')
        .run(crypto.randomUUID(), planVersionId, task.id, chosen.id, JSON.stringify({ candidateLoads: valid }), now());
      this.audit.append({ projectId, correlationId: crypto.randomUUID(), actorType: 'SYSTEM', action: 'TASK_ASSIGNED', targetType: 'TASK', targetId: task.id, result: 'OK' });
      return chosen.id;
    });
  }
}
