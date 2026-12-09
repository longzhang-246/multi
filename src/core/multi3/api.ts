import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { Multi3Context } from './bootstrap';
import { BudgetService } from './budget';
import { PluginRegistry } from './plugins';
import { PluginScheduler } from './plugin-scheduler';
import { ProjectModeService } from './project-modes';
import { transitionRow } from './state-machine';
import { PluginExamService } from './plugin-exams';
import { catalog } from './plugin-catalog';
import { WorkerJobDispatch } from './worker-job-dispatch';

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

  /** 链式续跑：一批跑完自动接下一批 */
  private async chainRunAll(projectId: string, depth: number): Promise<void> {
    if (depth > 40 || !this.ctx.localRunner) return;
    await new Promise((resolve) => setTimeout(resolve, 2000));
    try {
      const next = await this.ctx.localRunner.runAll(projectId, 3, {} as any);
      if (next && next.ok && next.completed < next.total) {
        await this.chainRunAll(projectId, depth + 1);
      } else if (next && next.completed >= next.total) {
        try { this.autoRecordDelivery(projectId); } catch { /* ignore */ }
      }
    } catch { /* 续跑失败就停 */ }
  }

  /** 任务全部完成后，把项目目录里的真实文件登记为交付记录 */
  private autoRecordDelivery(projectId: string): void {
    try {
      const fsMod = require('node:fs') as typeof import('node:fs');
      const pathMod = require('node:path') as typeof import('node:path');
      const cryptoMod = require('node:crypto') as typeof import('node:crypto');
      const project = this.ctx.db.prepare('SELECT id,root_path FROM projects WHERE id=?').get(projectId) as any;
      if (!project || !project.root_path || !fsMod.existsSync(project.root_path)) return;
      const plan = this.ctx.db.prepare('SELECT v.id AS versionId FROM plan_versions v JOIN plans a ON a.id=v.plan_id WHERE a.project_id=? ORDER BY v.rowid DESC LIMIT 1').get(projectId) as any;
      if (!plan || !plan.versionId) return;
      const files: Array<{ path: string; size: number; sha256: string }> = [];
      const walk = (dir: string, depth: number) => {
        if (depth > 4 || files.length >= 60) return;
        for (const entry of fsMod.readdirSync(dir, { withFileTypes: true })) {
          if (files.length >= 60) return;
          if (entry.name.startsWith('.') || entry.name === 'node_modules') continue;
          const full = pathMod.join(dir, entry.name);
          if (entry.isDirectory()) { walk(full, depth + 1); continue; }
          try {
            const stat = fsMod.statSync(full);
            if (!stat.isFile() || stat.size <= 0) continue;
            const digest = cryptoMod.createHash('sha256').update(fsMod.readFileSync(full)).digest('hex');
            files.push({ path: pathMod.relative(project.root_path, full).split(pathMod.sep).join('/'), size: stat.size, sha256: digest });
          } catch { /* ignore */ }
        }
      };
      walk(project.root_path, 0);
      if (!files.length) return;
      const deliveryId = cryptoMod.randomUUID();
      const now = Date.now();
      this.ctx.db.prepare('INSERT INTO deliveries (id,project_id,plan_version_id,status,evidence_json) VALUES (?,?,?,?,?)')
        .run(deliveryId, projectId, String(plan.versionId), 'PASSED', JSON.stringify({ files, auto: true, at: now }));
      const insert = this.ctx.db.prepare('INSERT INTO actual_artifacts (id,delivery_id,path,sha256,size,verified_at) VALUES (?,?,?,?,?,?)');
      for (const item of files) insert.run(cryptoMod.randomUUID(), deliveryId, item.path, item.sha256, item.size, now);
    } catch (error) {
      try { require('node:fs').appendFileSync(require('node:path').join(process.cwd(), 'data', 'delivery-debug.log'), new Date().toISOString() + ' ' + projectId + ' ' + (error as Error).message + String.fromCharCode(10)); } catch { /* ignore */ }
    }
  }

  handle(req: ApiRequest): ApiResponse {
    try {
      const method = req.method.toUpperCase();
      const pathname = req.pathname.replace(/\/+$/, '') || '/';
      if(method==='POST'&&pathname==='/api/v3/worker-tasks') {
        if(req.actor?.role!=='BOSS')return {status:403,body:{error:'BOSS_REQUIRED'}};
        if(!req.body?.grant||!Array.isArray(req.body.files))return {status:400,body:{error:'WORKER_TASK_PACKAGE_REQUIRED'}};
        this.ctx.workerTasks.enqueue(req.body.grant,req.body.files);
        return {status:201,body:{queued:true,runId:req.body.grant.runId}};
      }
      if (method === 'POST' && pathname === '/api/v3/worker-jobs/prepare') {
        if (req.actor?.role !== 'BOSS') return { status: 403, body: { error: 'BOSS_REQUIRED' } };
        try { return { status: 200, body: new WorkerJobDispatch(this.ctx).prepare(req.body as any) }; }
        catch (error) { return { status: 409, body: { error: (error as Error).message } }; }
      }
      if (method === 'GET' && pathname === '/api/v3/worker-recovery') {
        if (req.actor?.role !== 'BOSS') return { status: 403, body: { error: 'BOSS_REQUIRED' } };
        return { status: 200, body: { reviews: this.ctx.workerTasks.recoveryReviews() } };
      }
      const recoveryResolve = /^\/api\/v3\/worker-recovery\/([^/]+)\/resolve$/.exec(pathname);
      if (method === 'POST' && recoveryResolve) {
        if (req.actor?.role !== 'BOSS') return { status: 403, body: { error: 'BOSS_REQUIRED' } };
        try { this.ctx.workerTasks.resolveRecovery(decodeURIComponent(recoveryResolve[1]), req.actor.id, String(req.body?.note || '')); return { status: 200, body: { ok: true } }; }
        catch (error) { return { status: 409, body: { error: (error as Error).message } }; }
      }
      if (method === 'POST' && pathname === '/api/v3/worker-jobs/dispatch') {
        if (req.actor?.role !== 'BOSS') return { status: 403, body: { error: 'BOSS_REQUIRED' } };
        try { return { status: 201, body: new WorkerJobDispatch(this.ctx).dispatch(req.body as any) }; }
        catch (error) { return { status: 409, body: { error: (error as Error).message } }; }
      }
      const workerDispatch = /^\/api\/v3\/worker-tasks\/([^/]+)$/.exec(pathname);
      if (method === 'GET' && workerDispatch) {
        if (req.actor?.role !== 'BOSS') return { status: 403, body: { error: 'BOSS_REQUIRED' } };
        return { status: 200, body: this.ctx.workerTasks.status(decodeURIComponent(workerDispatch[1])) };
      }
      const workerArtifact = /^\/api\/v3\/worker-tasks\/([^/]+)\/artifact$/.exec(pathname);
      if (method === 'GET' && workerArtifact) {
        if (req.actor?.role !== 'BOSS') return { status: 403, body: { error: 'BOSS_REQUIRED' } };
        return { status: 200, body: this.ctx.workerTasks.readArtifact(decodeURIComponent(workerArtifact[1])) };
      }
      const workerDispatchCancel = /^\/api\/v3\/worker-tasks\/([^/]+)\/cancel$/.exec(pathname);
      if (method === 'POST' && workerDispatchCancel) {
        if (req.actor?.role !== 'BOSS') return { status: 403, body: { error: 'BOSS_REQUIRED' } };
        const runId = decodeURIComponent(workerDispatchCancel[1]);
        this.ctx.workerTasks.cancel(runId, req.actor.id);
        return { status: 200, body: { runId, dispatchStatus: 'CANCELLED' } };
      }
      if (method === 'GET' && pathname === '/api/v3/execution-nodes') {
        if (req.actor?.role !== 'BOSS') return { status: 403, body: { error: 'BOSS_REQUIRED' } };
        const nodes = this.ctx.db.prepare('SELECT id,configuration_json,status,last_seen_at,created_at,crash_count FROM execution_nodes ORDER BY created_at DESC').all() as any[];
        return { status: 200, body: { nodes: nodes.map((row) => {
          let configuration: any = {};
          try { configuration = JSON.parse(row.configuration_json); } catch { configuration = {}; }
          return { id: row.id, status: row.status, lastSeenAt: row.last_seen_at, createdAt: row.created_at, crashCount: row.crash_count || 0,
            endpoint: configuration.endpoint, certificateFingerprint: configuration.certificateFingerprint,
            projectId: configuration.projectId, capabilities: configuration.capabilities || [],
            workerPackageSha256: configuration.workerPackageSha256 };
        }) } };
      }
      if (method === 'POST' && pathname === '/api/v3/execution-nodes') {
        if (req.actor?.role !== 'BOSS') return { status: 403, body: { error: 'BOSS_REQUIRED' } };
        if (!req.body) return { status: 400, body: { error: 'NODE_CONFIGURATION_REQUIRED' } };
        const configurationHash = this.ctx.executionNodes.register(req.body);
        return { status: 201, body: { configurationHash, status: 'PENDING' } };
      }
      const nodeAction = /^\/api\/v3\/execution-nodes\/([^/]+)\/(approve|revoke)$/.exec(pathname);
      const nodeReset = /^\/api\/v3\/execution-nodes\/([^/]+)\/reset-crashes$/.exec(pathname);
      if (method === 'POST' && nodeReset) {
        if (req.actor?.role !== 'BOSS') return { status: 403, body: { error: 'BOSS_REQUIRED' } };
        this.ctx.executionNodes.resetCrashes(decodeURIComponent(nodeReset[1]));
        return { status: 200, body: { ok: true } };
      }
      if (method === 'POST' && nodeAction) {
        if (req.actor?.role !== 'BOSS') return { status: 403, body: { error: 'BOSS_REQUIRED' } };
        const id = decodeURIComponent(nodeAction[1]);
        if (nodeAction[2] === 'approve') {
          if (typeof req.body?.approvalId !== 'string') return { status: 400, body: { error: 'APPROVAL_ID_REQUIRED' } };
          this.ctx.executionNodes.approve(id, req.body.approvalId);
        } else {
          this.ctx.executionNodes.revoke(id);
        }
        return { status: 200, body: { ok: true } };
      }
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
      if (method === 'GET' && pathname === '/api/v3/running') {
        const rows = this.ctx.db.prepare(`
          SELECT t.id, t.task_key AS taskKey, t.title, t.owner_agent_id AS ownerAgentId,
                 pr.id AS projectId, pr.name AS projectName
            FROM plan_tasks t
            JOIN plan_versions v ON v.id = t.plan_version_id
            JOIN plans p ON p.id = v.plan_id
            JOIN projects pr ON pr.id = p.project_id
           WHERE t.status = 'RUNNING'
           ORDER BY pr.name, t.task_key`).all();
        return { status: 200, body: { running: rows } };
      }
      const planList = /^\/api\/v3\/projects\/([^/]+)\/plans$/.exec(pathname);
      if (method === 'GET' && planList) {
        const projectId = decodeURIComponent(planList[1]);
        const rows = this.ctx.db.prepare(`SELECT v.id,v.plan_id AS planId,v.version,v.status,v.content_hash AS contentHash,v.created_at AS createdAt,(SELECT COUNT(*) FROM plan_tasks t WHERE t.plan_version_id=v.id) AS taskCount,(SELECT COUNT(*) FROM plan_approvals a WHERE a.plan_version_id=v.id) AS approvalCount FROM plan_versions v JOIN plans p ON p.id=v.plan_id WHERE p.project_id=? ORDER BY v.created_at DESC`).all(projectId);
        return { status: 200, body: { projectId, plans: rows } };
      }
      const planDispatch = /^\/api\/v3\/projects\/([^/]+)\/plans\/([^/]+)\/dispatch$/.exec(pathname);
      if (method === 'POST' && planDispatch) {
        if (req.actor?.role !== 'BOSS') return { status: 403, body: { error: 'BOSS_REQUIRED' } };
        if (!req.body?.conversationId) return { status: 400, body: { error: 'CONVERSATION_REQUIRED' } };
        const result = this.ctx.chat.dispatchPlan(decodeURIComponent(planDispatch[1]), String(req.body.conversationId), decodeURIComponent(planDispatch[2]));
        return { status: 200, body: { ok: true, ...result } };
      }
      const conversations = /^\/api\/v3\/projects\/([^/]+)\/conversations$/.exec(pathname);
      if (method === 'GET' && conversations) return { status: 200, body: { conversations: this.ctx.chat.conversations(decodeURIComponent(conversations[1])) } };
      if (method === 'POST' && conversations) {
        if (req.actor?.role !== 'BOSS') return { status: 403, body: { error: 'BOSS_REQUIRED' } };
        if (!req.body?.name) return { status: 400, body: { error: 'NAME_REQUIRED' } };
        return { status: 201, body: { ok: true, conversationId: this.ctx.chat.createConversation(decodeURIComponent(conversations[1]), String(req.body.name)) } };
      }
      const messages = /^\/api\/v3\/conversations\/([^/]+)\/messages$/.exec(pathname);
      if (method === 'GET' && messages) return { status: 200, body: { messages: this.ctx.chat.messages(decodeURIComponent(messages[1])) } };
      if (method === 'POST' && messages) {
        if (req.actor?.role !== 'BOSS') return { status: 403, body: { error: 'BOSS_REQUIRED' } };
        const result = this.ctx.chat.send({ conversationId: decodeURIComponent(messages[1]), senderType: 'USER', senderId: String(req.actor?.id || 'boss'), content: String(req.body?.content || ''), mentionedAgentIds: Array.isArray(req.body?.mentionedAgentIds) ? req.body.mentionedAgentIds.map(String) : [], requestId: String(req.body?.requestId || '') });
        return { status: 201, body: { ok: true, ...result } };
      }
      const dispatchBind = /^\/api\/v3\/dispatches\/([^/]+)\/bind$/.exec(pathname);
      if (method === 'POST' && dispatchBind) {
        if (req.actor?.role !== 'BOSS') return { status: 403, body: { error: 'BOSS_REQUIRED' } };
        this.ctx.chat.bindToTask(decodeURIComponent(dispatchBind[1]), String(req.body?.planVersionId || ''), String(req.body?.taskId || ''), String(req.body?.projectId || ''));
        return { status: 200, body: { ok: true } };
      }
      const dispatches = /^\/api\/v3\/conversations\/([^/]+)\/dispatches$/.exec(pathname);
      if (method === 'GET' && dispatches) return { status: 200, body: { dispatches: this.ctx.chat.dispatches(decodeURIComponent(dispatches[1])) } };
      const dispatchComplete = /^\/api\/v3\/dispatches\/([^/]+)\/complete$/.exec(pathname);
      if (method === 'POST' && dispatchComplete) {
        const result = this.ctx.chat.complete(decodeURIComponent(dispatchComplete[1]), String(req.body?.actualAgentId || ''), String(req.body?.provider || ''), String(req.body?.model || ''), String(req.body?.content || ''));
        return { status: 200, body: { ok: true, ...result } };
      }
      const dispatchFail = /^\/api\/v3\/dispatches\/([^/]+)\/fail$/.exec(pathname);
      if (method === 'POST' && dispatchFail) {
        this.ctx.chat.fail(decodeURIComponent(dispatchFail[1]), String(req.body?.error || 'DISPATCH_FAILED'));
        return { status: 200, body: { ok: true } };
      }
      const budget = /^\/api\/v3\/projects\/([^/]+)\/budget$/.exec(pathname);
      if (method === 'GET' && budget) {
        const projectId = decodeURIComponent(budget[1]);
        const service = new BudgetService(this.ctx.db);
        return { status: 200, body: { projectId, settings: this.ctx.settings3.get(), usage: service.usage(projectId), remainingUsd: service.remaining(projectId), pause: service.status(projectId) } };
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
      if (method === 'GET' && pathname === '/api/v3/settings') return { status: 200, body: this.ctx.settings3.get() };
      if (method === 'PATCH' && pathname === '/api/v3/settings') {
        if (req.actor?.role !== 'BOSS') return { status: 403, body: { error: 'BOSS_REQUIRED' } };
        return { status: 200, body: { ok: true, settings: this.ctx.settings3.save(req.body || {}) } };
      }
      const pluginPerms = /^\/api\/v3\/plugins\/([^/]+)\/permissions$/.exec(pathname);
      if (method === 'PATCH' && pluginPerms) {
        if (req.actor?.role !== 'BOSS') return { status: 403, body: { error: 'BOSS_REQUIRED' } };
        if (!Array.isArray(req.body?.permissions)) return { status: 400, body: { error: 'PERMISSIONS_REQUIRED' } };
        const id = decodeURIComponent(pluginPerms[1]);
        const registry = new PluginRegistry(this.ctx.db);
        const plugin = registry.get(id);
        if (!plugin) return { status: 404, body: { error: 'PLUGIN_NOT_FOUND' } };
        const manifest = JSON.parse(plugin.manifest_json); manifest.permissions = req.body.permissions;
        registry.update(manifest);
        return { status: 200, body: { ok: true, pluginId: id, permissions: manifest.permissions, examInvalidated: true } };
      }
      const pluginUninstall = /^\/api\/v3\/plugins\/([^/]+)$/.exec(pathname);
      if (method === 'DELETE' && pluginUninstall) {
        if (req.actor?.role !== 'BOSS') return { status: 403, body: { error: 'BOSS_REQUIRED' } };
        new PluginRegistry(this.ctx.db).uninstall(decodeURIComponent(pluginUninstall[1]));
        return { status: 200, body: { ok: true, pluginId: decodeURIComponent(pluginUninstall[1]) } };
      }
      if (method === 'GET' && pathname === '/api/v3/plugin-assignments') {
        return { status: 200, body: { assignments: this.ctx.db.prepare('SELECT id,task_id AS taskId,plugin_id AS pluginId,status,created_at AS createdAt FROM plugin_assignments ORDER BY created_at DESC LIMIT 200').all() } };
      }
      const pluginAssignConfirm = /^\/api\/v3\/plugin-assignments\/([^/]+)\/confirm$/.exec(pathname);
      if (method === 'POST' && pluginAssignConfirm) {
        if (req.actor?.role !== 'BOSS') return { status: 403, body: { error: 'BOSS_REQUIRED' } };
        const id = decodeURIComponent(pluginAssignConfirm[1]);
        const result = this.ctx.db.prepare("UPDATE plugin_assignments SET status='CONFIRMED' WHERE id=? AND status='SUGGESTED'").run(id);
        if (result.changes !== 1) return { status: 409, body: { error: 'ASSIGNMENT_NOT_SUGGESTED' } };
        return { status: 200, body: { ok: true, assignmentId: id, status: 'CONFIRMED' } };
      }
      if (method === 'GET' && pathname === '/api/v3/rework-requests') {
        return { status: 200, body: { reworkRequests: this.ctx.db.prepare('SELECT id,task_id AS taskId,task_run_id AS taskRunId,review_id AS reviewId,status,created_at AS createdAt FROM rework_requests ORDER BY created_at DESC LIMIT 200').all() } };
      }
      const reworkPlan = /^\/api\/v3\/rework-requests\/([^/]+)\/plan$/.exec(pathname);
      if (method === 'POST' && reworkPlan) {
        if (req.actor?.role !== 'BOSS') return { status: 403, body: { error: 'BOSS_REQUIRED' } };
        const rework = this.ctx.db.prepare('SELECT r.*,t.plan_version_id AS planVersionId,t.owner_agent_id AS ownerAgentId,t.output_artifacts_json AS outputArtifacts FROM rework_requests r JOIN plan_tasks t ON t.id=r.task_id WHERE r.id=?').get(decodeURIComponent(reworkPlan[1])) as any;
        if (!rework) return { status: 404, body: { error: 'REWORK_NOT_FOUND' } };
        if (rework.status !== 'OPEN') return { status: 409, body: { error: 'REWORK_NOT_OPEN' } };
        const version = this.ctx.db.prepare('SELECT v.snapshot_json,p.id AS planId FROM plan_versions v JOIN plans p ON p.id=v.plan_id WHERE v.id=?').get(rework.planVersionId) as any;
        if (!version) return { status: 404, body: { error: 'PLAN_VERSION_NOT_FOUND' } };
        const snapshot = JSON.parse(version.snapshot_json);
        const findings = JSON.parse(rework.findings_json || '[]');
        const messages = findings.map((f: any) => String(f.message || f.finding || f)).filter(Boolean);
        if (messages.length) snapshot.tasks.push({ taskKey: `rework-${Date.now()}`, title: `返工：${messages.join('；').slice(0, 120)}`, ownerAgentId: rework.ownerAgentId, dependsOn: [], acceptance: messages, outputArtifacts: JSON.parse(rework.outputArtifacts || '[]') });
        const proposed = this.ctx.plans.propose(version.planId, snapshot);
        this.ctx.db.prepare('INSERT OR REPLACE INTO rework_plan_versions (rework_id,plan_version_id,created_at) VALUES (?,?,?)').run(rework.id, proposed.planVersionId, Date.now());
        return { status: 201, body: { ok: true, reworkId: rework.id, planVersionId: proposed.planVersionId, contentHash: proposed.contentHash, status: 'PROPOSED' } };
      }
      const reworkActivate = /^\/api\/v3\/rework-requests\/([^/]+)\/activate$/.exec(pathname);
      if (method === 'POST' && reworkActivate) {
        if (req.actor?.role !== 'BOSS') return { status: 403, body: { error: 'BOSS_REQUIRED' } };
        if (!req.body?.approvalId) return { status: 400, body: { error: 'APPROVAL_ID_REQUIRED' } };
        const id = decodeURIComponent(reworkActivate[1]);
        const mapping = this.ctx.db.prepare('SELECT plan_version_id AS planVersionId FROM rework_plan_versions WHERE rework_id=?').get(id) as any;
        if (!mapping) return { status: 409, body: { error: 'REWORK_PLAN_REQUIRED' } };
        this.ctx.plans.approve(mapping.planVersionId, String(req.body.approvalId));
        const newPlan = this.ctx.db.prepare('SELECT plan_id AS planId FROM plan_versions WHERE id=?').get(mapping.planVersionId) as any;
        const oldActive = this.ctx.db.prepare("SELECT id FROM plan_versions WHERE plan_id=? AND status='ACTIVE' AND id<>?").get(newPlan.planId, mapping.planVersionId) as any;
        if (oldActive) transitionRow(this.ctx.db, 'Plan', 'plan_versions', oldActive.id, 'ACTIVE', 'SUPERSEDED');
        this.ctx.plans.activate(mapping.planVersionId);
        this.ctx.db.prepare("UPDATE rework_requests SET status='CLOSED' WHERE id=?").run(id);
        return { status: 200, body: { ok: true, reworkId: id, planVersionId: mapping.planVersionId, status: 'ACTIVE' } };
      }
      const reworkClose = /^\/api\/v3\/rework-requests\/([^/]+)\/close$/.exec(pathname);
      if (method === 'POST' && reworkClose) {
        if (req.actor?.role !== 'BOSS') return { status: 403, body: { error: 'BOSS_REQUIRED' } };
        const result = this.ctx.db.prepare("UPDATE rework_requests SET status='CLOSED' WHERE id=? AND status='OPEN'").run(decodeURIComponent(reworkClose[1]));
        if (result.changes !== 1) return { status: 409, body: { error: 'REWORK_NOT_OPEN' } };
        return { status: 200, body: { ok: true, status: 'CLOSED' } };
      }
      const taskClaim = /^\/api\/v3\/tasks\/([^/]+)\/claim$/.exec(pathname);
      if (method === 'POST' && taskClaim) {
        if (!req.body?.owner || !req.body?.idempotencyKey) return { status: 400, body: { error: 'OWNER_AND_IDEMPOTENCY_REQUIRED' } };
        const claim = this.ctx.scheduler.claim(decodeURIComponent(taskClaim[1]), String(req.body.owner), String(req.body.idempotencyKey));
        return { status: 200, body: { ok: true, ...claim } };
      }
      const taskComplete = /^\/api\/v3\/tasks\/([^/]+)\/complete$/.exec(pathname);
      if (method === 'POST' && taskComplete) {
        if (!req.body?.runId || req.body?.fencingToken === undefined) return { status: 400, body: { error: 'RUN_AND_FENCING_REQUIRED' } };
        this.ctx.scheduler.complete(decodeURIComponent(taskComplete[1]), String(req.body.runId), Number(req.body.fencingToken), req.body.result || {});
        return { status: 200, body: { ok: true, taskId: decodeURIComponent(taskComplete[1]) } };
      }
      const reviewStart = /^\/api\/v3\/reviews\/([^/]+)\/start$/.exec(pathname);
      if (method === 'POST' && reviewStart) {
        if (!req.body?.reviewerAgentId) return { status: 400, body: { error: 'REVIEWER_REQUIRED' } };
        this.ctx.reviews.start(decodeURIComponent(reviewStart[1]), String(req.body.reviewerAgentId));
        return { status: 200, body: { ok: true, assignmentId: decodeURIComponent(reviewStart[1]), status: 'IN_PROGRESS' } };
      }
      const reviewSubmit = /^\/api\/v3\/reviews\/([^/]+)\/submit$/.exec(pathname);
      if (method === 'POST' && reviewSubmit) {
        if (!req.body?.reviewerAgentId) return { status: 400, body: { error: 'REVIEWER_REQUIRED' } };
        if (!['APPROVED', 'CHANGES_REQUESTED'].includes(req.body?.decision)) return { status: 400, body: { error: 'DECISION_REQUIRED' } };
        const assignment = this.ctx.db.prepare('SELECT task_id AS taskId FROM reviewer_assignments WHERE id=?').get(decodeURIComponent(reviewSubmit[1])) as any;
        if (!assignment) return { status: 404, body: { error: 'REVIEW_ASSIGNMENT_NOT_FOUND' } };
        const run = this.ctx.db.prepare('SELECT id FROM task_runs WHERE task_id=? ORDER BY started_at DESC LIMIT 1').get(assignment.taskId) as any;
        if (!run) return { status: 404, body: { error: 'TASK_RUN_NOT_FOUND' } };
        const findings = Array.isArray(req.body.findings) ? req.body.findings : [];
        this.ctx.reviews.submit(run.id, String(req.body.reviewerAgentId), req.body.decision, findings);
        return { status: 200, body: { ok: true, assignmentId: decodeURIComponent(reviewSubmit[1]), decision: req.body.decision } };
      }
      const taskReview = /^\/api\/v3\/tasks\/([^/]+)\/reviews$/.exec(pathname);
      if (method === 'POST' && taskReview) {
        if (req.actor?.role !== 'BOSS') return { status: 403, body: { error: 'BOSS_REQUIRED' } };
        const taskId = decodeURIComponent(taskReview[1]);
        const task = this.ctx.db.prepare('SELECT plan_version_id AS planVersionId FROM plan_tasks WHERE id=?').get(taskId) as any;
        if (!task) return { status: 404, body: { error: 'TASK_NOT_FOUND' } };
        if (!req.body?.reviewerAgentId) return { status: 400, body: { error: 'REVIEWER_REQUIRED' } };
        this.ctx.reviews.assign(task.planVersionId, taskId, String(req.body.reviewerAgentId));
        const assignment = this.ctx.db.prepare('SELECT id,status FROM reviewer_assignments WHERE task_id=? ORDER BY rowid DESC LIMIT 1').get(taskId) as any;
        return { status: 201, body: { ok: true, ...assignment } };
      }
      const taskPlugins = /^\/api\/v3\/tasks\/([^/]+)\/plugin-candidates$/.exec(pathname);
      if (method === 'POST' && taskPlugins) {
        const taskId = decodeURIComponent(taskPlugins[1]);
        const task = this.ctx.db.prepare('SELECT owner_agent_id AS ownerAgentId FROM plan_tasks WHERE id=?').get(taskId) as any;
        if (!task) return { status: 404, body: { error: 'TASK_NOT_FOUND' } };
        const profile = this.ctx.db.prepare("SELECT json_extract(snapshot_json,'$.credentialId') AS credentialId,json_extract(snapshot_json,'$.provider') AS provider,json_extract(snapshot_json,'$.model') AS model,json_extract(snapshot_json,'$.modelVersion') AS modelVersion FROM agent_profile_history WHERE agent_id=? ORDER BY created_at DESC LIMIT 1").get(task.ownerAgentId) as any;
        if (!profile?.credentialId) return { status: 404, body: { error: 'AGENT_PROFILE_NOT_FOUND' } };
        const taskType = String(req.body?.taskType || 'code');
        if (!['code','analysis','test','git','file'].includes(taskType)) return { status: 400, body: { error: 'INVALID_TASK_TYPE' } };
        const candidates = new PluginScheduler(this.ctx.db).candidates({ agentId: task.ownerAgentId, taskType: taskType as any, credentialId: profile.credentialId, provider: profile.provider, model: profile.model, modelVersion: profile.modelVersion });
        if (candidates[0]) this.ctx.db.prepare('INSERT INTO plugin_assignments (id,plugin_id,task_id,status,created_at) VALUES (?,?,?,?,?)').run(require('node:crypto').randomUUID(), candidates[0].pluginId, taskId, 'SUGGESTED', Date.now());
        return { status: 200, body: { taskId, ownerAgentId: task.ownerAgentId, taskType, candidates } };
      }
      if (method === 'POST' && pathname === '/api/v3/plugin-candidates') {
        const agentId = String(req.body?.agentId || '');
        const taskType = String(req.body?.taskType || '');
        if (!agentId || !['code','analysis','test','git','file'].includes(taskType)) return { status: 400, body: { error: 'AGENT_AND_TASK_TYPE_REQUIRED' } };
        const profile = this.ctx.db.prepare("SELECT json_extract(snapshot_json,'$.credentialId') AS credentialId,json_extract(snapshot_json,'$.provider') AS provider,json_extract(snapshot_json,'$.model') AS model,json_extract(snapshot_json,'$.modelVersion') AS modelVersion FROM agent_profile_history WHERE agent_id=? ORDER BY created_at DESC LIMIT 1").get(agentId) as any;
        if (!profile?.credentialId) return { status: 404, body: { error: 'AGENT_PROFILE_NOT_FOUND' } };
        const candidates = new PluginScheduler(this.ctx.db).candidates({ agentId, taskType: taskType as any, credentialId: profile.credentialId, provider: profile.provider, model: profile.model, modelVersion: profile.modelVersion });
        return { status: 200, body: { agentId, taskType, candidates } };
      }
      const deliveryVerify = /^\/api\/v3\/projects\/([^/]+)\/deliveries\/verify$/.exec(pathname);
      if (method === 'POST' && deliveryVerify) {
        if (req.actor?.role !== 'BOSS') return { status: 403, body: { error: 'BOSS_REQUIRED' } };
        if (!req.body?.planVersionId) return { status: 400, body: { error: 'PLAN_VERSION_REQUIRED' } };
        const project = this.ctx.db.prepare('SELECT root_path AS rootPath FROM projects WHERE id=?').get(decodeURIComponent(deliveryVerify[1])) as any;
        if (!project) return { status: 404, body: { error: 'PROJECT_NOT_FOUND' } };
        const result = this.ctx.delivery.verify(String(req.body.planVersionId), decodeURIComponent(deliveryVerify[1]), project.rootPath);
        return { status: 200, body: { ok: true, ...result } };
      }
      const projectRollback = /^\/api\/v3\/projects\/([^/]+)\/rollback$/.exec(pathname);
      if (method === 'POST' && projectRollback) {
        if (req.actor?.role !== 'BOSS') return { status: 403, body: { error: 'BOSS_REQUIRED' } };
        try { return { status: 200, body: new ProjectModeService(this.ctx.db,this.ctx.approvals).rollback(decodeURIComponent(projectRollback[1])) }; }
        catch (error) { return { status: 409, body: { error: (error as Error).message } }; }
      }
      const projectBaseline = /^\/api\/v3\/projects\/([^/]+)\/baseline\/verify$/.exec(pathname);
      if (method === 'GET' && projectBaseline) {
        try { return { status: 200, body: new ProjectModeService(this.ctx.db,this.ctx.approvals).verifyBaseline(decodeURIComponent(projectBaseline[1])) }; }
        catch (error) { return { status: 409, body: { error: (error as Error).message } }; }
      }
      const projectMode = /^\/api\/v3\/projects\/([^/]+)\/mode$/.exec(pathname);
      if (projectMode) {
        const projectId = decodeURIComponent(projectMode[1]);
        if (method === 'GET') return { status: 200, body: new ProjectModeService(this.ctx.db,this.ctx.approvals).get(projectId) };
        if (method === 'PATCH') {
          if (req.actor?.role !== 'BOSS') return { status: 403, body: { error: 'BOSS_REQUIRED' } };
          return { status: 200, body: new ProjectModeService(this.ctx.db,this.ctx.approvals).set(projectId, String(req.body?.mode || '') as any, { approvalId: req.body?.approvalId ? String(req.body.approvalId) : undefined, actor: req.actor.id }) };
        }
      }
      if (method === 'GET' && pathname === '/api/v3/plugins/cost') {
        const rows = this.ctx.db.prepare('SELECT plugin_id AS pluginId,COUNT(*) AS calls,COALESCE(SUM(cost_usd),0) AS totalUsd FROM plugin_usage GROUP BY plugin_id ORDER BY plugin_id').all();
        return { status: 200, body: { source: 'DECLARED_PER_CALL', plugins: rows } };
      }
      const pluginCost = /^\/api\/v3\/plugins\/([^/]+)\/cost$/.exec(pathname);
      if (method === 'GET' && pluginCost) {
        const id = decodeURIComponent(pluginCost[1]);
        const row = this.ctx.db.prepare('SELECT COUNT(*) AS calls,COALESCE(SUM(cost_usd),0) AS total FROM plugin_usage WHERE plugin_id=?').get(id) as any;
        return { status: 200, body: { pluginId: id, calls: row.calls, totalUsd: row.total, source: 'DECLARED_PER_CALL' } };
      }
      const pluginRuns = /^\/api\/v3\/plugins\/([^/]+)\/runs$/.exec(pathname);
      if (method === 'GET' && pluginRuns) {
        const runs = this.ctx.db.prepare('SELECT id,status,error,started_at AS startedAt,ended_at AS endedAt FROM plugin_runs WHERE plugin_id=? ORDER BY started_at DESC LIMIT 50').all(decodeURIComponent(pluginRuns[1]));
        return { status: 200, body: { pluginId: decodeURIComponent(pluginRuns[1]), runs } };
      }
      const pluginToggle = /^\/api\/v3\/plugins\/([^/]+)\/(enable|disable)$/.exec(pathname);
      if (method === 'POST' && pluginToggle) {
        if (req.actor?.role !== 'BOSS') return { status: 403, body: { error: 'BOSS_REQUIRED' } };
        const registry = new PluginRegistry(this.ctx.db);
        if (pluginToggle[2] === 'enable') registry.enable(decodeURIComponent(pluginToggle[1])); else registry.disable(decodeURIComponent(pluginToggle[1]));
        return { status: 200, body: { ok: true, pluginId: decodeURIComponent(pluginToggle[1]), enabled: pluginToggle[2] === 'enable' } };
      }
      if (method === 'GET' && pathname === '/api/v3/plugins') {
        const registry = new PluginRegistry(this.ctx.db);
        const exams = new PluginExamService(this.ctx.db);
        const plugins = registry.list().map(p => {
          let exam = null;
          try { exam = exams.current(p.id, catalog(p.id as any).entry); } catch { exam = null; }
          return { id: p.id, name: p.name, version: p.version, enabled: Boolean(p.enabled), permissions: JSON.parse(p.manifest_json).permissions || [], cost: JSON.parse(p.manifest_json).cost || null, exam: exam ? { valid: Boolean(exam.valid), score: exam.score, reason: exam.reason || '' } : null };
        });
        return { status: 200, body: { plugins } };
      }
      if (method === 'GET' && pathname === '/api/v3/state-consistency') return { status: 200, body: this.ctx.stateConsistency.check() };
      const deliveryAccept = /^\/api\/v3\/deliveries\/([^/]+)\/accept$/.exec(pathname);
      if (method === 'POST' && deliveryAccept) {
        if (req.actor?.role !== 'BOSS') return { status: 403, body: { error: 'BOSS_REQUIRED' } };
        if (!req.body?.approvalId) return { status: 400, body: { error: 'APPROVAL_ID_REQUIRED' } };
        this.ctx.delivery.accept(decodeURIComponent(deliveryAccept[1]), String(req.body.approvalId));
        return { status: 200, body: { ok: true, deliveryId: decodeURIComponent(deliveryAccept[1]), status: 'DELIVERED' } };
      }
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
      /* ---------------- 本地简化模式 ----------------
         单机自用场景：跳过「成员考试」与「BOSS 签名审批」，
         但仍在审计日志里明确记 LOCAL_* 标记，保证可追溯。 */

      const planCreate = /^\/api\/v3\/projects\/([^/]+)\/plans$/.exec(pathname);
      if (method === 'POST' && planCreate) {
        if (req.actor?.role !== 'BOSS') return { status: 403, body: { error: 'BOSS_REQUIRED' } };
        const projectId = decodeURIComponent(planCreate[1]);
        const goal = String(req.body?.goal || '').trim();
        const rawTasks = Array.isArray(req.body?.tasks) ? req.body.tasks : [];
        if (!goal) return { status: 400, body: { error: 'GOAL_REQUIRED' } };
        if (!rawTasks.length) return { status: 400, body: { error: 'TASKS_REQUIRED' } };

        // 1) 需求：没有就新建并冻结
        let requirementVersionId = String(req.body?.requirementVersionId || '');
        if (!requirementVersionId) {
          const reqId = crypto.randomUUID();
          this.ctx.plans.createRequirement(projectId, reqId, goal);
          requirementVersionId = crypto.randomUUID();
          this.ctx.plans.freezeRequirement(reqId, requirementVersionId, { goal, text: goal });
        }

        // 2) 成员：没有就以本地模式补三个并直接置为 PASSED
        let members = this.ctx.projects.team(projectId);
        if (!members.length) {
          const defaults = [
            { id: 'agent-local-planner', name: '规划', role: 'planner' },
            { id: 'agent-local-dev', name: '开发', role: 'developer' },
            { id: 'agent-local-review', name: '审查', role: 'reviewer' },
            { id: 'agent-local-docs', name: '文档', role: 'documenter' },
            { id: 'agent-local-gpt', name: 'GPT', role: 'worker' },
            { id: 'agent-local-doubao', name: '豆包', role: 'worker' },
  { id: 'agent-local-ui', name: 'UI', role: 'designer' },
            { id: 'agent-local-workbuddy', name: 'WorkBuddy', role: 'worker' },
          ];
          for (const agent of defaults) {
            this.ctx.db.prepare("INSERT OR IGNORE INTO agents (id,name,role,exam_status,permissions_json) VALUES (?,?,?,'PASSED','[]')")
              .run(agent.id, agent.name, agent.role);
            this.ctx.db.prepare('INSERT OR IGNORE INTO project_agents (project_id,agent_id) VALUES (?,?)')
              .run(projectId, agent.id);
          }
          this.ctx.audit.append({ projectId, correlationId: crypto.randomUUID(), actorType: 'BOSS', action: 'LOCAL_AGENTS_CREATED', targetType: 'PROJECT', targetId: projectId, result: 'OK' });
          members = this.ctx.projects.team(projectId);
        }

        // 3) 计划
        const fallbackOwner = members[0]?.id || 'agent-local-dev';
        const agentIds = new Set(members.map((a: any) => a.id));
        const tasks = rawTasks.map((t: any, i: number) => ({
          taskKey: String(t?.key || `T${i + 1}`),
          title: String(t?.title || '').trim() || `任务 ${i + 1}`,
          ownerAgentId: agentIds.has(String(t?.ownerAgentId || '')) ? String(t.ownerAgentId) : fallbackOwner,
          dependsOn: Array.isArray(t?.dependsOn) ? t.dependsOn.map(String) : [],
          acceptance: Array.isArray(t?.acceptance) && t.acceptance.length ? t.acceptance.map(String) : ['完成并通过自检'],
          outputArtifacts: Array.isArray(t?.outputArtifacts) ? t.outputArtifacts.map(String) : [],
          estimatedEffort: Number(t?.estimatedEffort) || 1,
        }));
        const expectedArtifacts = Array.isArray(req.body?.expectedArtifacts) && req.body.expectedArtifacts.length
          ? req.body.expectedArtifacts
          : [{ path: 'README.md', required: false, minSize: 1 }];

        const planId = crypto.randomUUID();
        const proposed = this.ctx.plans.propose(planId, { projectId, requirementVersionId, goal, tasks, expectedArtifacts });
        return { status: 201, body: { ok: true, ...proposed } };
      }

      const approveLocal = /^\/api\/v3\/plans\/([^/]+)\/approve-local$/.exec(pathname);
      if (method === 'POST' && approveLocal) {
        if (req.actor?.role !== 'BOSS') return { status: 403, body: { error: 'BOSS_REQUIRED' } };
        const planVersionId = decodeURIComponent(approveLocal[1]);
        const row = this.ctx.db.prepare('SELECT * FROM plan_versions WHERE id=?').get(planVersionId) as any;
        if (!row) return { status: 404, body: { error: 'PLAN_NOT_FOUND' } };
        if (row.status !== 'PROPOSED') return { status: 409, body: { error: 'PLAN_NOT_PROPOSED' } };
        // 本地模式：补齐 BOSS 身份/会话/审批的占位记录，满足外键与触发器约束
        const localNow = Date.now();
        this.ctx.db.prepare("INSERT OR IGNORE INTO boss_identities (boss_id,public_key_pem,status,created_at) VALUES ('local-boss','local-mode-no-key','ACTIVE',?)").run(localNow);
        this.ctx.db.prepare("INSERT OR IGNORE INTO boss_sessions (session_id,boss_id,expires_at) VALUES ('local-session','local-boss',?)").run(localNow + 1000 * 60 * 60 * 24 * 3650);
        const approvalId = 'local-approval:' + planVersionId;
        this.ctx.db.prepare("INSERT OR IGNORE INTO boss_approvals (approval_id,boss_id,session_id,target_type,target_id,target_hash,purpose,decision,nonce,issued_at,expires_at,signature) VALUES (?, 'local-boss','local-session','PLAN',?,?,'PLAN_APPROVAL','APPROVED',?,?,?,'local-mode')").run(approvalId, planVersionId, row.content_hash, 'local-nonce:' + planVersionId, localNow, localNow + 1000 * 60 * 60 * 24 * 3650);
        this.ctx.db.prepare("INSERT OR REPLACE INTO plan_approvals (id,plan_version_id,approval_id,expected_hash,created_at) VALUES (?,?,?,?,?)").run(approvalId, planVersionId, approvalId, row.content_hash, localNow);
        transitionRow(this.ctx.db, 'Plan', 'plan_versions', planVersionId, 'PROPOSED', 'APPROVED');
        const projectId = (this.ctx.db.prepare('SELECT project_id FROM plans WHERE id=?').get(row.plan_id) as any)?.project_id;
        this.ctx.audit.append({ projectId, correlationId: crypto.randomUUID(), actorType: 'BOSS', action: 'PLAN_APPROVED_LOCAL', targetType: 'PLAN_VERSION', targetId: planVersionId, afterHash: row.content_hash, result: 'OK' });
        return { status: 200, body: { ok: true, planVersionId, status: 'APPROVED', mode: 'LOCAL' } };
      }

      const activateLocal = /^\/api\/v3\/plans\/([^/]+)\/activate-local$/.exec(pathname);
      if (method === 'POST' && activateLocal) {
        if (req.actor?.role !== 'BOSS') return { status: 403, body: { error: 'BOSS_REQUIRED' } };
        const planVersionId = decodeURIComponent(activateLocal[1]);
        const row = this.ctx.db.prepare('SELECT * FROM plan_versions WHERE id=?').get(planVersionId) as any;
        if (!row) return { status: 404, body: { error: 'PLAN_NOT_FOUND' } };
        if (row.status !== 'APPROVED') return { status: 409, body: { error: 'PLAN_NOT_APPROVED' } };
        const oldActive = this.ctx.db.prepare("SELECT id FROM plan_versions WHERE plan_id=? AND status='ACTIVE' AND id<>?").get(row.plan_id, planVersionId) as any;
        if (oldActive) transitionRow(this.ctx.db, 'Plan', 'plan_versions', oldActive.id, 'ACTIVE', 'SUPERSEDED');
        transitionRow(this.ctx.db, 'Plan', 'plan_versions', planVersionId, 'APPROVED', 'ACTIVE');
        const projectId = (this.ctx.db.prepare('SELECT project_id FROM plans WHERE id=?').get(row.plan_id) as any)?.project_id;
        this.ctx.audit.append({ projectId, correlationId: crypto.randomUUID(), actorType: 'BOSS', action: 'PLAN_ACTIVATED_LOCAL', targetType: 'PLAN_VERSION', targetId: planVersionId, afterHash: row.content_hash, result: 'OK' });
        // 无依赖的任务直接置为可开始
        this.ctx.db.prepare("UPDATE plan_tasks SET status='READY' WHERE plan_version_id=? AND status='PENDING' AND id NOT IN (SELECT task_id FROM task_dependencies)").run(planVersionId);
        return { status: 200, body: { ok: true, planVersionId, status: 'ACTIVE', mode: 'LOCAL' } };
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
  /** 需要异步执行的入口（本地执行器）。同步路由仍走 handle()。 */
  async handleAsync(req: ApiRequest): Promise<ApiResponse> {
    const method = req.method.toUpperCase();

    const pathname = req.pathname.replace(/\/+$/, '') || '/';
    const liveCode = /^\/api\/v3\/projects\/([^/]+)\/live-code$/.exec(pathname);
    if (method === 'GET' && liveCode) {
      const projectId = decodeURIComponent(liveCode[1]);
      const project = this.ctx.db.prepare('SELECT id, name, root_path AS rootPath FROM projects WHERE id = ?').get(projectId) as any;
      if (!project) return { status: 404, body: { error: 'PROJECT_NOT_FOUND' } };
      const running = this.ctx.db.prepare(`
        SELECT t.task_key AS taskKey, t.title, t.owner_agent_id AS agentId
          FROM plan_tasks t
          JOIN plan_versions v ON v.id = t.plan_version_id
          JOIN plans p ON p.id = v.plan_id
         WHERE p.project_id = ? AND t.status = 'RUNNING'
         LIMIT 1`).get(projectId) as any;
      let file: any = null;
      try {
        const root = String(project.rootPath || '');
        const walk = (dir: string, prefix: string, depth: number): any => {
          if (depth > 2) return null;
          let best: any = null;
          for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
            if (/^(node_modules|\.git|dist)$/.test(entry.name)) continue;
            const rel = prefix ? prefix + '/' + entry.name : entry.name;
            const full = path.join(dir, entry.name);
            if (entry.isDirectory()) {
              const inner = walk(full, rel, depth + 1);
              if (inner && (!best || inner.mtime > best.mtime)) best = inner;
            } else if (/\.(html|css|js|json|md|ts|txt)$/i.test(entry.name)) {
              const st = fs.statSync(full);
              if (!best || st.mtimeMs > best.mtime) best = { path: rel, full, mtime: st.mtimeMs, size: st.size };
            }
          }
          return best;
        };
        const newest = walk(root, '', 0);
        if (newest) {
          const content = fs.readFileSync(newest.full, 'utf8').split(/\r?\n/).slice(0, 120).join('\n');
          file = { path: newest.path, size: newest.size, content };
        }
      } catch { file = null; }
      return { status: 200, body: { running: running || null, file } };
    }
    const retryFailed = /^\/api\/v3\/projects\/([^/]+)\/retry-failed$/.exec(pathname);
    if (method === 'POST' && retryFailed) {
      if (req.actor?.role !== 'BOSS') return { status: 403, body: { error: 'BOSS_REQUIRED' } };
      const projectId = decodeURIComponent(retryFailed[1]);
      const version = this.ctx.db.prepare("SELECT v.id FROM plan_versions v JOIN plans p ON p.id = v.plan_id WHERE p.project_id = ? AND v.status = 'ACTIVE' ORDER BY v.created_at DESC LIMIT 1").get(projectId) as any;
      if (!version) return { status: 409, body: { error: '还没有已激活的计划' } };
      const changed = this.ctx.db.prepare("UPDATE plan_tasks SET status = 'READY' WHERE plan_version_id = ? AND status IN ('FAILED','RUNNING')").run(version.id);
      return { status: 200, body: { ok: true, reset: changed.changes || 0 } };
    }
    const runNext = /^\/api\/v3\/projects\/([^/]+)\/run-next$/.exec(pathname);
    if (method === 'POST' && runNext) {
      if (req.actor?.role !== 'BOSS') return { status: 403, body: { error: 'BOSS_REQUIRED' } };
      if (!this.ctx.localRunner) return { status: 409, body: { error: 'LOCAL_RUNNER_DISABLED' } };
      const result = await this.ctx.localRunner.runNext(decodeURIComponent(runNext[1]), (req.body || {}) as any);
      return { status: result.ok ? 200 : 409, body: result };
    }
    const runAll = /^\/api\/v3\/projects\/([^/]+)\/run-all$/.exec(pathname);
    if (method === 'POST' && runAll) {
      if (req.actor?.role !== 'BOSS') return { status: 403, body: { error: 'BOSS_REQUIRED' } };
      if (!this.ctx.localRunner) return { status: 409, body: { error: 'LOCAL_RUNNER_DISABLED' } };
      const maxTasks = Number((req.body as any)?.maxTasks) || 8;
      const runId = decodeURIComponent(runAll[1]);
      const maxTasksValue = Number((req.body as any)?.maxTasks) || 8;
      const result = await this.ctx.localRunner.runAll(runId, maxTasksValue, (req.body || {}) as any);
      // 没跑完就自动接着跑，最多续 40 次，避免死循环
      if (result.ok && result.completed < result.total) {
        this.chainRunAll(runId, 1).catch(() => null);
      }
      if (result.completed >= result.total && result.total > 0) {
        try { this.autoRecordDelivery(runId); } catch { /* 交付记录失败不影响执行 */ }
      }
      return { status: result.ok ? 200 : 409, body: result };
    }
    return this.handle(req);
  }
}