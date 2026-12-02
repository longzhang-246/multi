import crypto from 'node:crypto';
import { Multi3Db, now } from './db';
import { PlanService, PlanSnapshot } from './plans';

export interface PlannerCandidate {
  agentId: string;
  role: 'developer' | 'tester' | 'reviewer';
}

/**
 * Deterministic fallback planner used when no authorized AI Provider is available.
 * It does NOT call a model and must not be presented as AI output.
 */
export class DeterministicPlanPlanner {
  constructor(private readonly db: Multi3Db, private readonly plans: PlanService) {}

  plan(planId: string, requirementVersionId: string, candidates: PlannerCandidate[]): any {
    const requirement = this.db.prepare('SELECT content_json FROM requirement_versions WHERE id=?').get(requirementVersionId) as any;
    if (!requirement) throw new Error('REQUIREMENT_VERSION_NOT_FOUND');
    const content = JSON.parse(requirement.content_json);
    const goal = String(content.goal || content.title || content.summary || '').trim();
    if (!goal) throw new Error('REQUIREMENT_GOAL_MISSING');
    const plan = this.db.prepare('SELECT project_id AS projectId FROM plans WHERE id=?').get(planId) as any;
    if (!plan) throw new Error('PLAN_NOT_FOUND');
    const byRole = (role: PlannerCandidate['role']) => candidates.find(c => c.role === role)?.agentId;
    const developer = byRole('developer'); const tester = byRole('tester'); const reviewer = byRole('reviewer');
    if (!developer || !tester || !reviewer) throw new Error('NO_QUALIFIED_AGENT_FOR_DETERMINISTIC_PLAN');
    const snapshot: PlanSnapshot = {
      projectId: plan.projectId,
      requirementVersionId,
      goal,
      tasks: [
        { taskKey: 'implement', title: `实现：${goal}`, ownerAgentId: developer, dependsOn: [], acceptance: ['实现可运行', '交付文件存在'], outputArtifacts: ['src/implementation.txt'] },
        { taskKey: 'test', title: '独立测试与报告', ownerAgentId: tester, dependsOn: ['implement'], acceptance: ['测试通过', '报告存在'], outputArtifacts: ['tests/report.txt'] },
        { taskKey: 'review', title: '独立审查', ownerAgentId: reviewer, dependsOn: ['test'], acceptance: ['审查结论存在'], outputArtifacts: ['review/report.md'] },
      ],
      expectedArtifacts: [{ path: 'src/implementation.txt', required: true }, { path: 'tests/report.txt', required: true }],
    };
    this.db.prepare('INSERT INTO brain_proposals (id,plan_id,requirement_version_id,engine,content_hash,created_at) VALUES (?,?,?,?,?,?)')
      .run(crypto.randomUUID(), planId, requirementVersionId, 'DETERMINISTIC_RULE_ENGINE', crypto.createHash('sha256').update(JSON.stringify(snapshot)).digest('hex'), now());
    return this.plans.propose(planId, snapshot);
  }
}
