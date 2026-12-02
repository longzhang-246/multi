import { Multi3Db } from './db';

export interface RoadmapNode {
  id: string;
  key: string;
  title: string;
  owner: string;
  status: string;
  dependsOn: string[];
}

export class RoadmapService {
  constructor(private readonly db: Multi3Db) {}

  get(planVersionId: string): { nodes: RoadmapNode[]; edges: Array<{ from: string; to: string }>; nextReady: string[]; blocked: string[] } {
    const tasks = this.db.prepare('SELECT id,task_key,title,owner_agent_id,status FROM plan_tasks WHERE plan_version_id=? ORDER BY task_key').all(planVersionId) as any[];
    const deps = this.db.prepare(`SELECT d.task_id,d.depends_on_task_id FROM task_dependencies d JOIN plan_tasks t ON t.id=d.task_id WHERE t.plan_version_id=?`).all(planVersionId) as any[];
    const depMap = new Map<string, string[]>();
    for (const t of tasks) depMap.set(t.id, []);
    for (const d of deps) depMap.get(d.task_id)?.push(d.depends_on_task_id);
    const nodes = tasks.map(t => ({ id: t.id, key: t.task_key, title: t.title, owner: t.owner_agent_id, status: t.status, dependsOn: depMap.get(t.id) || [] }));
    const edges = deps.map(d => ({ from: d.depends_on_task_id, to: d.task_id }));
    return {
      nodes, edges,
      nextReady: nodes.filter(n => n.status === 'READY').map(n => n.key),
      blocked: nodes.filter(n => n.status === 'BLOCKED' || n.status === 'FAILED').map(n => n.key),
    };
  }
}
