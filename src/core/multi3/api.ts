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
      const requirements = /^\/api\/v3\/projects\/([^/]+)\/requirements$/.exec(pathname);
      if (method === 'GET' && requirements) return { status: 200, body: { requirements: this.ctx.requirements.list(decodeURIComponent(requirements[1])) } };
      if (method === 'POST' && requirements) {
        if (!req.body?.text) return { status: 400, body: { error: 'TEXT_REQUIRED' } };
        const created = this.ctx.requirements.create(decodeURIComponent(requirements[1]), String(req.body.text), String(req.actor?.id || 'unknown'));
        return { status: 201, body: { ok: true, ...created } };
      }
      const requirementOne = /^\/api\/v3\/requirements\/([^/]+)$/.exec(pathname);
      if (method === 'GET' && requirementOne) return { status: 200, body: this.ctx.requirements.get(decodeURIComponent(requirementOne[1])) };
      const reqVersions = /^\/api\/v3\/requirements\/([^/]+)\/versions$/.exec(pathname);
      if (method === 'GET' && reqVersions) return { status: 200, body: { versions: this.ctx.requirements.versions(decodeURIComponent(reqVersions[1])) } };
      const reqChanges = /^\/api\/v3\/requirements\/([^/]+)\/changes$/.exec(pathname);
      if (method === 'GET' && reqChanges) return { status: 200, body: { changes: this.ctx.requirements.changes(decodeURIComponent(reqChanges[1])) } };
      const freeze = /^\/api\/v3\/requirements\/([^/]+)\/freeze$/.exec(pathname);
      if (method === 'POST' && freeze) {
        if (req.actor?.role !== 'BOSS') return { status: 403, body: { error: 'BOSS_REQUIRED' } };
        if (!req.body?.versionId || !req.body?.content || !req.body?.approvalId) return { status: 400, body: { error: 'VERSION_ID_CONTENT_APPROVAL_REQUIRED' } };
        const result = this.ctx.requirements.freeze(decodeURIComponent(freeze[1]), String(req.body.versionId), req.body.content, String(req.body.approvalId));
        return { status: 200, body: { ok: true, ...result } };
      }
      const change = /^\/api\/v3\/requirements\/([^/]+)\/changes$/.exec(pathname);
      if (method === 'POST' && change) {
        if (!req.body?.reason || !req.body?.proposed) return { status: 400, body: { error: 'REASON_AND_PROPOSED_REQUIRED' } };
        const result = this.ctx.requirements.createChange(decodeURIComponent(change[1]), String(req.body.requestedBy || req.actor?.id || 'unknown'), String(req.body.reason), req.body.proposed);
        return { status: 201, body: { ok: true, ...result, status: 'PENDING' } };
      }
      const changeApprove = /^\/api\/v3\/changes\/([^/]+)\/approve$/.exec(pathname);
      if (method === 'POST' && changeApprove) {
        if (req.actor?.role !== 'BOSS') return { status: 403, body: { error: 'BOSS_REQUIRED' } };
        if (!req.body?.approvalId) return { status: 400, body: { error: 'APPROVAL_ID_REQUIRED' } };
        const result = this.ctx.requirements.approve(decodeURIComponent(changeApprove[1]), String(req.body.approvalId));
        return { status: 200, body: { ok: true, ...result } };
      }
      const changeReject = /^\/api\/v3\/changes\/([^/]+)\/reject$/.exec(pathname);
      if (method === 'POST' && changeReject) {
        if (req.actor?.role !== 'BOSS') return { status: 403, body: { error: 'BOSS_REQUIRED' } };
        this.ctx.requirements.reject(decodeURIComponent(changeReject[1]), String(req.actor.id), String(req.body?.reason || 'rejected'));
        return { status: 200, body: { ok: true, status: 'REJECTED' } };
      }
      if (method === 'GET' && pathname === '/api/v3/projects') return { status: 200, body: { projects: this.ctx.projects.list() } };
      if (method === 'POST' && pathname === '/api/v3/projects') {
        if (req.actor?.role !== 'BOSS') return { status: 403, body: { error: 'BOSS_REQUIRED' } };
        if (!req.body?.name || !req.body?.rootPath) return { status: 400, body: { error: 'NAME_AND_ROOT_REQUIRED' } };
        const id = this.ctx.projects.create(String(req.body.name), String(req.body.rootPath), String(req.body.description || ''));
        return { status: 201, body: { ok: true, projectId: id } };
      }
      const team = /^\/api\/v3\/projects\/([^/]+)\/team$/.exec(pathname);
      if (method === 'GET' && team) return { status: 200, body: { agents: this.ctx.projects.team(decodeURIComponent(team[1])) } };
      const results = /^\/api\/v3\/projects\/([^/]+)\/results$/.exec(pathname);
      if (method === 'GET' && results) return { status: 200, body: { results: this.ctx.projects.results(decodeURIComponent(results[1])) } };
      const workbench = /^\/api\/v3\/projects\/([^/]+)\/workbench$/.exec(pathname);
      if (method === 'GET' && workbench) return { status: 200, body: { ok: true, ...this.ctx.projects.workbench(decodeURIComponent(workbench[1])) } };
      const projectAction = /^\/api\/v3\/projects\/([^/]+)\/actions\/(pause|resume|close)$/.exec(pathname);
      if (method === 'POST' && projectAction) {
        if (req.actor?.role !== 'BOSS') return { status: 403, body: { error: 'BOSS_REQUIRED' } };
        const status = projectAction[2] === 'pause' ? 'PAUSED' : projectAction[2] === 'resume' ? 'ACTIVE' : 'CLOSED';
        this.ctx.projects.setStatus(decodeURIComponent(projectAction[1]), status as any);
        return { status: 200, body: { ok: true, status } };
      }
      const projectOne = /^\/api\/v3\/projects\/([^/]+)$/.exec(pathname);
      if (method === 'GET' && projectOne) {
        const project = this.ctx.projects.get(decodeURIComponent(projectOne[1]));
        return project ? { status: 200, body: project } : { status: 404, body: { error: 'PROJECT_NOT_FOUND' } };
      }
      if (method === 'PATCH' && projectOne) {
        if (req.actor?.role !== 'BOSS') return { status: 403, body: { error: 'BOSS_REQUIRED' } };
        this.ctx.projects.update(decodeURIComponent(projectOne[1]), { name: req.body?.name, description: req.body?.description });
        return { status: 200, body: { ok: true } };
      }
      const agents = /^\/api\/v3\/projects\/([^/]+)\/agents$/.exec(pathname);
      if (method === 'GET' && agents) return { status: 200, body: { agents: this.ctx.panel.snapshot() } };
      const defects = /^\/api\/v3\/projects\/([^/]+)\/defects$/.exec(pathname);
      if (method === 'POST' && defects && req.body?.title) {
        const id = this.ctx.defects.open(decodeURIComponent(defects[1]), String(req.body.title), String(req.body.severity || 'P2'), String(req.actor?.id || 'unknown'), req.body.taskId ? String(req.body.taskId) : undefined);
        return { status: 201, body: { ok: true, defectId: id, status: 'OPEN' } };
      }
      if (method === 'GET' && pathname === '/api/v3/state-consistency') return { status: 200, body: this.ctx.stateConsistency.check() };
      const trace = /^\/api\/v3\/deliveries\/([^/]+)\/trace$/.exec(pathname);
      if (method === 'GET' && trace) return { status: 200, body: this.ctx.trace.traceDelivery(decodeURIComponent(trace[1])) };
      const roadmap = /^\/api\/v3\/plans\/([^/]+)\/roadmap$/.exec(pathname);
      if (method === 'GET' && roadmap) return { status: 200, body: this.ctx.roadmap.get(decodeURIComponent(roadmap[1])) };
      const progress = /^\/api\/v3\/plans\/([^/]+)\/progress$/.exec(pathname);
      if (method === 'GET' && progress) return { status: 200, body: this.ctx.progress.compute(decodeURIComponent(progress[1])) };
      const plan = /^\/api\/v3\/plans\/([^/]+)$/.exec(pathname);
      if (method === 'GET' && plan) {
        const row = this.ctx.db.prepare('SELECT v.id,v.plan_id,p.project_id,v.version,v.content_hash,v.snapshot_json,v.status,v.created_at FROM plan_versions v JOIN plans p ON p.id=v.plan_id WHERE v.id=?').get(decodeURIComponent(plan[1])) as any;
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
