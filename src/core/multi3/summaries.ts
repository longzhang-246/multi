import crypto from 'node:crypto';
import { Multi3Db, now } from './db';

export interface ProjectSummary {
  projectId: string;
  plans: number;
  tasks: { total: number; completed: number; running: number; blocked: number; failed: number };
  tests: { total: number; passed: number; failed: number };
  reviews: { total: number; approved: number; changesRequested: number };
  artifacts: { count: number; bytes: number };
  agents: string[];
}

export class ProjectSummaryService {
  constructor(private readonly db: Multi3Db) {}

  summarize(projectId: string): ProjectSummary {
    if (!this.db.prepare('SELECT 1 FROM projects WHERE id=?').get(projectId)) throw new Error('PROJECT_NOT_FOUND');
    const plans = Number((this.db.prepare('SELECT COUNT(*) AS n FROM plans WHERE project_id=?').get(projectId) as any).n);
    const taskRows = this.db.prepare(`SELECT t.status, COUNT(*) AS n FROM plan_tasks t JOIN plan_versions v ON v.id=t.plan_version_id JOIN plans p ON p.id=v.plan_id WHERE p.project_id=? GROUP BY t.status`).all(projectId) as any[];
    const status = (name: string) => Number(taskRows.find(r => r.status === name)?.n || 0);
    const tasks = { total: taskRows.reduce((sum, r) => sum + Number(r.n), 0), completed: status('COMPLETED'), running: status('RUNNING'), blocked: status('BLOCKED'), failed: status('FAILED') };
    const testRow = this.db.prepare(`SELECT COUNT(*) AS total, SUM(CASE WHEN tr.passed=1 THEN 1 ELSE 0 END) AS passed FROM test_results tr JOIN task_runs r ON r.id=tr.task_run_id JOIN plan_tasks t ON t.id=r.task_id JOIN plan_versions v ON v.id=t.plan_version_id JOIN plans p ON p.id=v.plan_id WHERE p.project_id=?`).get(projectId) as any;
    const reviewRow = this.db.prepare(`SELECT COUNT(*) AS total, SUM(CASE WHEN rv.decision='APPROVED' THEN 1 ELSE 0 END) AS approved FROM reviews rv JOIN task_runs r ON r.id=rv.task_run_id JOIN plan_tasks t ON t.id=r.task_id JOIN plan_versions v ON v.id=t.plan_version_id JOIN plans p ON p.id=v.plan_id WHERE p.project_id=?`).get(projectId) as any;
    const artifactRow = this.db.prepare(`SELECT COUNT(*) AS total, COALESCE(SUM(a.size),0) AS bytes FROM actual_artifacts a JOIN deliveries d ON d.id=a.delivery_id WHERE d.project_id=?`).get(projectId) as any;
    const agents = (this.db.prepare(`SELECT DISTINCT t.owner_agent_id AS id FROM plan_tasks t JOIN plan_versions v ON v.id=t.plan_version_id JOIN plans p ON p.id=v.plan_id WHERE p.project_id=? ORDER BY id`).all(projectId) as any[]).map(r => r.id);
    return {
      projectId, plans, tasks,
      tests: { total: Number(testRow.total || 0), passed: Number(testRow.passed || 0), failed: Number(testRow.total || 0) - Number(testRow.passed || 0) },
      reviews: { total: Number(reviewRow.total || 0), approved: Number(reviewRow.approved || 0), changesRequested: Number(reviewRow.total || 0) - Number(reviewRow.approved || 0) },
      artifacts: { count: Number(artifactRow.total || 0), bytes: Number(artifactRow.bytes || 0) },
      agents,
    };
  }

  generate(projectId: string): { id: string; summary: ProjectSummary } {
    const summary = this.summarize(projectId);
    const id = crypto.randomUUID();
    this.db.prepare('INSERT INTO project_summaries (id,project_id,summary_json,created_at) VALUES (?,?,?,?)')
      .run(id, projectId, JSON.stringify(summary), now());
    return { id, summary };
  }
}
