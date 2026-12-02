import { Multi3Context } from './bootstrap';

export interface ApiActor {
  type: 'BOSS' | 'AI' | 'SYSTEM';
  id: string;
  role: 'BOSS' | 'DASHBOARD' | 'AGENT';
}

export interface ApiRequest {
  method: string;
  pathname: string;
  body?: any;
  actor?: ApiActor;
}

export interface ApiResponse {
  status: number;
  body: any;
}

export class Multi3Api {
  constructor(private readonly ctx: Multi3Context) {}

  handle(req: ApiRequest): ApiResponse {
    try {
      const method = req.method.toUpperCase();
      const pathname = req.pathname.replace(/\/+$/, '') || '/';
      if (method === 'GET' && pathname === '/api/v3/health') {
        const audit = this.ctx.audit.verify();
        const counts = {
          projects: (this.ctx.db.prepare('SELECT COUNT(*) AS n FROM projects').get() as any).n,
          plans: (this.ctx.db.prepare('SELECT COUNT(*) AS n FROM plan_versions').get() as any).n,
          tasks: (this.ctx.db.prepare('SELECT COUNT(*) AS n FROM plan_tasks').get() as any).n,
        };
        return { status: audit.ok ? 200 : 503, body: { ok: audit.ok, audit, counts } };
      }
      const roadmap = /^\/api\/v3\/plans\/([^/]+)\/roadmap$/.exec(pathname);
      if (method === 'GET' && roadmap) return { status: 200, body: this.ctx.roadmap.get(decodeURIComponent(roadmap[1])) };
      const progress = /^\/api\/v3\/plans\/([^/]+)\/progress$/.exec(pathname);
      if (method === 'GET' && progress) return { status: 200, body: this.ctx.progress.compute(decodeURIComponent(progress[1])) };
      const plan = /^\/api\/v3\/plans\/([^/]+)$/.exec(pathname);
      if (method === 'GET' && plan) {
        const row = this.ctx.db.prepare('SELECT id,plan_id,version,content_hash,snapshot_json,status,created_at FROM plan_versions WHERE id=?').get(decodeURIComponent(plan[1])) as any;
        if (!row) return { status: 404, body: { error: 'PLAN_NOT_FOUND' } };
        return { status: 200, body: { ...row, snapshot: JSON.parse(row.snapshot_json) } };
      }
      const approve = /^\/api\/v3\/plans\/([^/]+)\/approve$/.exec(pathname);
      if (method === 'POST' && approve) {
        if (req.actor?.role !== 'BOSS') return { status: 403, body: { error: 'BOSS_REQUIRED' } };
        if (!req.body?.approvalId) return { status: 400, body: { error: 'APPROVAL_ID_REQUIRED' } };
        this.ctx.plans.approve(decodeURIComponent(approve[1]), String(req.body.approvalId));
        return { status: 200, body: { ok: true, planVersionId: decodeURIComponent(approve[1]), status: 'APPROVED' } };
      }
      const activate = /^\/api\/v3\/plans\/([^/]+)\/activate$/.exec(pathname);
      if (method === 'POST' && activate) {
        if (req.actor?.role !== 'BOSS') return { status: 403, body: { error: 'BOSS_REQUIRED' } };
        this.ctx.plans.activate(decodeURIComponent(activate[1]));
        return { status: 200, body: { ok: true, planVersionId: decodeURIComponent(activate[1]), status: 'ACTIVE' } };
      }
      return { status: 404, body: { error: 'NOT_FOUND' } };
    } catch (error) {
      const message = (error as Error).message;
      const status = message.includes('NOT_FOUND') ? 404 : message.includes('BOSS_') || message.includes('PERMISSION') ? 403 : 409;
      return { status, body: { error: message } };
    }
  }
}
