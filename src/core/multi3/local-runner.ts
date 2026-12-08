import fs from 'node:fs';
import path from 'node:path';

/**
 * 本地执行器（最小实现）
 *
 * 3.0 里 AutoRunner / CodexProvider 等执行链路都被替换成了占位实现，
 * 导致计划激活后任务永远停在 READY，没有任何东西去跑它。
 *
 * 这里提供一个可在本机直接使用的执行器：
 *   READY 任务 → 调用已配置的模型生成文件 → 写入项目目录 → 标记 COMPLETED → 推进后续任务
 *
 * 只写 project.rootPath 以内的相对路径，拒绝绝对路径与 `..`。
 */

export interface LocalChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface LocalChatResult {
  ok: boolean;
  content?: string;
  error?: string;
  model?: string;
  provider?: string;
}

export type LocalChat = (
  messages: LocalChatMessage[],
  options?: { maxOutputTokens?: number; json?: boolean; provider?: string; model?: string },
) => Promise<LocalChatResult>;

export interface LocalRunnerOptions {
  maxOutputTokens?: number;
  timeoutMs?: number;
}

// 多 AI 协同：按任务负责人把工作分派给不同服务商
const AGENT_ROUTING: Record<string, { provider: string; model: string; role: string; output: string }> = {
  'agent-local-planner': { provider: 'deepseek', model: 'deepseek-flash', role: '规划', output: '只输出 PLAN.md（需求拆解、页面结构、字段与规则），不要写页面代码' },
  'agent-local-dev': { provider: 'deepseek', model: 'deepseek-flash', role: '开发', output: '输出完整可运行的单文件 HTML（含内联样式与脚本），功能必须齐全可用' },
  'agent-local-review': { provider: 'openai', model: 'gpt-4o-mini', role: '审查', output: '只输出 REVIEW.md（问题清单 + 具体改进建议），不要重复实现页面' },
  'agent-local-docs': { provider: 'custom', model: 'kimi-k3', role: '文档', output: '只输出文档文件（README.md 或说明文档），不要写页面代码' },
  'agent-local-gpt': { provider: 'openai', model: 'gpt-4o-mini', role: '协助', output: '按任务要求产出文件' },
  'agent-local-doubao': { provider: 'doubao', model: 'ep-m-20261108105747-4ds8b', role: '协助', output: '按任务要求产出文件' },
  'agent-local-workbuddy': { provider: 'custom', model: 'auto', role: '协助', output: '按任务要求产出文件' },
  'agent-local-codex': { provider: 'codex', model: 'gpt-6.2-sol', role: '开发', output: '输出完整可运行的单文件 HTML/CSS/JS，功能齐全可用' },
  'agent-local-ui': { provider: 'qwen', model: 'qwen-max', role: 'UI', output: '输出完整可运行的单文件 HTML/CSS/JS，必须遵循 Apple 风格设计规范：按下即反馈、弹簧过渡、半透明材质、随字号变化的字距、完整状态（空/加载/错误/成功）、键盘可达' },
};
const SYSTEM_PROMPT = [
  '你是一名执行工程任务的 AI。',
  '只输出一个 JSON 对象，不要任何解释、不要 Markdown 代码块围栏。',
  'JSON 结构：{"summary":"一句话说明你做了什么","files":[{"path":"相对路径","content":"完整文件内容"}]}',
  '要求：',
  '1. path 必须是相对路径（例如 index.html），不能是绝对路径，不能包含 ..',
  '2. content 必须是可直接写盘的完整文件内容',
  '3. 页面类任务请输出可直接双击打开的单文件 HTML（内联 CSS/JS）',
  '4. 至少输出一个文件',
  '5. 如果任务或验收标准里点名了文件名，必须严格使用该文件名，禁止改名、禁止全部塞进 index.html',
].join('\n');

export class LocalRunner {
  constructor(
    private readonly db: any,
    private readonly audit: any,
    private readonly chat: LocalChat,
    private readonly deps: { plans?: any } = {},
  ) {}

  private activePlanVersion(projectId: string): any {
    return this.db.prepare(
      `SELECT v.id, v.version, v.status
         FROM plan_versions v JOIN plans p ON p.id = v.plan_id
        WHERE p.project_id = ? AND v.status = 'ACTIVE'
        ORDER BY v.created_at DESC, v.version DESC
        LIMIT 1`,
    ).get(projectId);
  }

  private nextReadyTask(planVersionId: string): any {
    return this.db.prepare(
      `SELECT * FROM plan_tasks
        WHERE plan_version_id = ? AND status = 'READY'
        ORDER BY task_key
        LIMIT 1`,
    ).get(planVersionId);
  }

  private promote(planVersionId: string): string[] {
    const tasks = this.db.prepare(
      'SELECT id, task_key, status FROM plan_tasks WHERE plan_version_id = ? ORDER BY task_key',
    ).all(planVersionId) as any[];
    const done = new Set(tasks.filter((t) => t.status === 'COMPLETED').map((t) => t.id));
    const deps = new Map<string, string[]>();
    for (const row of this.db.prepare('SELECT task_id, depends_on_task_id FROM task_dependencies').all() as any[]) {
      if (!deps.has(row.task_id)) deps.set(row.task_id, []);
      deps.get(row.task_id)!.push(row.depends_on_task_id);
    }
    const promoted: string[] = [];
    for (const task of tasks) {
      if (task.status !== 'PENDING') continue;
      const need = deps.get(task.id) || [];
      if (need.every((id) => done.has(id))) {
        this.db.prepare("UPDATE plan_tasks SET status = 'READY' WHERE id = ? AND status = 'PENDING'").run(task.id);
        promoted.push(task.task_key);
      }
    }
    return promoted;
  }

  private safeTarget(rootPath: string, relative: string): string {
    const clean = String(relative || '').replace(/\\/g, '/').trim();
    if (!clean) throw new Error('EMPTY_PATH');
    if (clean.startsWith('/') || /^[a-zA-Z]:/.test(clean)) throw new Error('ABSOLUTE_PATH_REJECTED:' + clean);
    const target = path.resolve(rootPath, clean);
    const root = path.resolve(rootPath);
    if (target !== root && !target.startsWith(root + path.sep)) throw new Error('PATH_ESCAPE_REJECTED:' + clean);
    return target;
  }

  private parseFiles(raw: string): { summary: string; files: Array<{ path: string; content: string }> } {
    let text = String(raw || '').trim();
    text = text.replace(/^``[a-zA-Z]*\s*/,'').replace(/\s*``$/,'');
    const start = text.indexOf('{');
    const end = text.lastIndexOf('}');
    if (start < 0 || end <= start) throw new Error('MODEL_OUTPUT_NOT_JSON');
    const slice = text.slice(start, end + 1);
    const parsed = JSON.parse(slice) as any;
    const files = Array.isArray(parsed.files) ? parsed.files : [];
    const cleaned = files
      .filter((f: any) => f && typeof f.path === 'string' && typeof f.content === 'string')
      .map((f: any) => ({ path: f.path, content: f.content }));
    if (!cleaned.length) throw new Error('MODEL_OUTPUT_NO_FILES');
    return { summary: String(parsed.summary || ''), files: cleaned };
  }

  async runNext(projectId: string, options: LocalRunnerOptions = {}): Promise<any> {
    const project = this.db.prepare('SELECT id, name, root_path FROM projects WHERE id = ?').get(projectId) as any;
    if (!project) throw new Error('PROJECT_NOT_FOUND');
    const rootPath = String(project.root_path || '');
    if (!rootPath || !fs.existsSync(rootPath)) throw new Error('PROJECT_ROOT_NOT_FOUND');

    const plan = this.activePlanVersion(projectId);
    if (!plan) throw new Error('NO_ACTIVE_PLAN');

    const task = this.nextReadyTask(plan.id);
    if (!task) {
      const total = (this.db.prepare('SELECT COUNT(*) AS n FROM plan_tasks WHERE plan_version_id = ?').get(plan.id) as any).n;
      const done = (this.db.prepare("SELECT COUNT(*) AS n FROM plan_tasks WHERE plan_version_id = ? AND status = 'COMPLETED'").get(plan.id) as any).n;
      return { ok: true, done: true, planVersionId: plan.id, total, completed: done, message: '没有可执行的任务' };
    }

    const requiredFiles: string[] = (() => {
      try {
        const raw = JSON.parse(String(task.output_artifacts_json || '[]'));
        return Array.isArray(raw) ? raw.map((x: any) => String(x)).filter(Boolean) : [];
      } catch { return []; }
    })();
    const acceptance = (() => {
      try { return JSON.parse(task.acceptance_json || '[]').join('；'); } catch { return ''; }
    })();

    const route = AGENT_ROUTING[String(task.owner_agent_id)];
    const doneTasks = this.db.prepare(
      "SELECT task_key, title FROM plan_tasks WHERE plan_version_id = ? AND status = 'COMPLETED' ORDER BY task_key",
    ).all(task.plan_version_id) as any[];

    const fileList: string[] = (() => {
      const out: string[] = [];
      const walk = (dir: string, prefix: string, depth: number): void => {
        if (depth > 2 || out.length >= 40) return;
        let entries: any[] = [];
        try { entries = fs.readdirSync(dir, { withFileTypes: true }) as any[]; } catch { return; }
        for (const entry of entries) {
          if (out.length >= 40) return;
          const rel = prefix ? prefix + '/' + entry.name : entry.name;
          if (entry.isDirectory()) {
            if (!/^(node_modules|\.git|dist)$/.test(entry.name)) walk(path.join(dir, entry.name), rel, depth + 1);
          } else {
            try {
              const size = fs.statSync(path.join(dir, entry.name)).size;
              out.push(rel + ' (' + size + 'B)');
            } catch { /* ignore */ }
          }
        }
      };
      walk(rootPath, '', 0);
      return out;
    })();

    const planDoc = (() => {
      try {
        const p = path.join(rootPath, 'PLAN.md');
        if (fs.existsSync(p)) return fs.readFileSync(p, 'utf8').slice(0, 4000);
      } catch { /* ignore */ }
      return '';
    })();

    const messages: LocalChatMessage[] = [
      { role: 'system', content: SYSTEM_PROMPT },
      {
        role: 'user',
        content: [
          '项目：' + project.name,
          '任务：' + task.task_key + ' ' + task.title,
          acceptance ? '验收标准：' + acceptance : '',
          route ? ('你的角色：' + route.role + '。' + route.output) : '',
          doneTasks.length ? ('已完成的任务：' + doneTasks.map((row: any) => row.task_key + ' ' + row.title).join('；')) : '',
          fileList.length ? ('项目现有文件：\n' + fileList.join('\n')) : '项目目录目前为空。',
          planDoc ? ('参考 PLAN.md 内容：\n' + planDoc) : '',
          requiredFiles.length ? ('本任务必须产出的文件（文件名必须完全一致）：' + requiredFiles.join(', ')) : '',
          '请在尊重现有文件的前提下，产出本任务需要的文件（路径相对项目根目录）。',
        ].filter(Boolean).join('\n'),
      },
    ];

      this.db.prepare("UPDATE plan_tasks SET status = 'RUNNING' WHERE id = ?").run(task.id);

    let reply = await this.chat(messages, { maxOutputTokens: options.maxOutputTokens || 8192, json: true, ...(AGENT_ROUTING[String(task.owner_agent_id)] || {}) });
    if (reply.ok && reply.content) {
      try { this.parseFiles(reply.content); }
      catch (probe) {
        if (String((probe as Error).message).includes('JSON')) {
          const retry = messages.concat([
            { role: 'assistant', content: String(reply.content).slice(0, 4000) },
            { role: 'user', content: '你的输出被截断了，JSON 不完整。请重新输出完整且合法的 JSON：content 里的换行请用 \\n 转义，不要输出任何多余文字。' },
          ]);
          const second = await this.chat(retry, { maxOutputTokens: 16384, json: true, ...(AGENT_ROUTING[String(task.owner_agent_id)] || {}) });
          if (second.ok) reply = second;
        }
      }
    }
    if (!reply.ok) {
      this.db.prepare("UPDATE plan_tasks SET status = 'FAILED' WHERE id = ?").run(task.id);
      this.audit.append({
        projectId, correlationId: `local-run-${Date.now()}`, actorType: 'SYSTEM',
        action: 'LOCAL_TASK_FAILED', targetType: 'PLAN_TASK', targetId: task.id, result: 'ERROR',
      });
      return { ok: false, error: reply.error || 'MODEL_CALL_FAILED', taskKey: task.task_key, taskId: task.id };
    }

    let parsed: { summary: string; files: Array<{ path: string; content: string }> };
    try {
      parsed = this.parseFiles(String(reply.content || ''));
    } catch (error) {
      return { ok: false, error: (error as Error).message, taskKey: task.task_key, taskId: task.id, raw: String(reply.content || '').slice(0, 400) };
    }

    const written: Array<{ path: string; bytes: number }> = [];
    for (const file of parsed.files) {
      const target = this.safeTarget(rootPath, file.path);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, file.content, 'utf8');
      written.push({ path: path.relative(rootPath, target).replace(/\\/g, '/'), bytes: Buffer.byteLength(file.content, 'utf8') });
    }

    this.db.prepare("UPDATE plan_tasks SET status = 'COMPLETED' WHERE id = ?").run(task.id);
    // 审查完成后自动生成返工计划（新版本，需重新审批）
    let rework: any = null;
    const isReview = String(task.owner_agent_id) === 'agent-local-review' || requiredFiles.some((f) => /REVIEW\.md$/i.test(f));
    if (isReview && this.deps?.plans) {
      try {
        const reviewPath = path.join(rootPath, 'REVIEW.md');
        const reviewText = fs.existsSync(reviewPath) ? fs.readFileSync(reviewPath, 'utf8') : '';
        const issues = reviewText
          .split(/\r?\n/)
          .map((line) => line.trim())
          .filter((line) => /^([-*+]|\d+[.)]|)\s*\S/.test(line) && line.length > 8 && !/^#/.test(line) && !/^>/.test(line) && !/^项目：/.test(line) && !/^[-*+]\s*$/.test(line))
          .slice(0, 5);
        if (issues.length) {
          const version = this.db.prepare('SELECT plan_id, snapshot_json FROM plan_versions WHERE id = ?').get(task.plan_version_id) as any;
          if (version) {
            const snapshot = JSON.parse(version.snapshot_json);
            const fixKey = 'FIX' + (Array.isArray(snapshot.tasks) ? snapshot.tasks.length + 1 : 1);
            snapshot.tasks = Array.isArray(snapshot.tasks) ? snapshot.tasks : [];
            snapshot.tasks.push({
              taskKey: fixKey,
              title: '按 REVIEW 修复：' + String(issues[0]).replace(/^[-*+\s\d.)]+/, '').slice(0, 40),
              ownerAgentId: 'agent-local-dev',
              dependsOn: [task.task_key],
              acceptance: issues,
              outputArtifacts: [],
              estimatedEffort: 1,
            });
            if (!Array.isArray(snapshot.expectedArtifacts) || !snapshot.expectedArtifacts.length) {
              snapshot.expectedArtifacts = [{ path: 'README.md', required: false, minSize: 1 }];
            }
            const proposed = this.deps.plans.propose(version.plan_id, snapshot);
            // 继承已完成状态：返工版本只跑新增任务，不重复执行已完成任务
            try {
              const dones = this.db.prepare("SELECT task_key FROM plan_tasks WHERE plan_version_id = ? AND status = 'COMPLETED'").all(task.plan_version_id) as any[];
              for (const row2 of dones) {
                this.db.prepare("UPDATE plan_tasks SET status = 'COMPLETED' WHERE plan_version_id = ? AND task_key = ?").run(proposed.planVersionId, row2.task_key);
              }
              this.promote(proposed.planVersionId);
            } catch { /* ignore */ }
            rework = { planVersionId: proposed.planVersionId, taskKey: fixKey, issues };
            this.audit.append({
              projectId, correlationId: `rework-${Date.now()}`, actorType: 'SYSTEM',
              action: 'REWORK_PROPOSED', targetType: 'PLAN_VERSION', targetId: proposed.planVersionId, result: 'OK',
            });
          }
        }
      } catch { /* 返工失败不影响主流程 */ }
    }
    const promoted = this.promote(plan.id);
    this.audit.append({
      projectId, correlationId: `local-run-${Date.now()}`, actorType: 'SYSTEM',
      action: 'LOCAL_TASK_COMPLETED', targetType: 'PLAN_TASK', targetId: task.id, result: 'OK',
    });

    const done = (this.db.prepare("SELECT COUNT(*) AS n FROM plan_tasks WHERE plan_version_id = ? AND status = 'COMPLETED'").get(plan.id) as any).n;
    const total = (this.db.prepare('SELECT COUNT(*) AS n FROM plan_tasks WHERE plan_version_id = ?').get(plan.id) as any).n;

    return {
      ok: true,
      done: false,
      planVersionId: plan.id,
      taskId: task.id,
      taskKey: task.task_key,
      title: task.title,
      summary: parsed.summary,
      files: written,
      promoted,
      rework,
      completed: done,
      total,
      agent: task.owner_agent_id,
      provider: reply.provider,
      model: reply.model,
    };
  }

  /** 一次性把计划里所有可推进的任务跑完（最多 maxTasks 个） */
  async runAll(projectId: string, maxTasks = 8, options: LocalRunnerOptions = {}): Promise<any> {
    const results: any[] = [];
    for (let i = 0; i < maxTasks; i++) {
      const result = await this.runNext(projectId, options);
      results.push(result);
      if (!result.ok || result.done) break;
    }
    const last = results[results.length - 1] || {};
    return {
      ok: results.every((r) => r.ok),
      ran: results.filter((r) => r.ok && !r.done).length,
      completed: last.completed ?? 0,
      total: last.total ?? 0,
      results,
    };
  }
}
