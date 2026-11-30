import { createHash } from 'node:crypto';
import { newId, nowIso } from './store';
import { DevelopmentPlan, PlannedTask, RepoScan } from './planner';
import { Project, ProviderKind, Task } from './types';
import { modelFor } from './model-config';
import { allowedCommandNames } from './security';
import {
  approvalFromFindings,
  formatFinding,
  parseReviewerResponse,
  ReviewOutputError,
} from './review-schema';

export class AiUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AiUnavailableError';
  }
}

interface LlmResponse {
  content: string;
  inputTokens?: number;
  outputTokens?: number;
}

type FetchLike = (input: string, init?: Record<string, unknown>) => Promise<{
  ok: boolean;
  status: number;
  text(): Promise<string>;
  json(): Promise<unknown>;
}>;

/**
 * 真正的 DeepSeek JSON 调用。没有 Key 时抛 AiUnavailableError，
 * 不允许回退成规则拆分并标记为 AI。
 */
export class DeepSeekPlanningClient {
  constructor(
    private readonly apiKey = process.env.DEEPSEEK_API_KEY || '',
    private readonly baseUrl = (process.env.DEEPSEEK_BASE_URL || 'https://api.deepseek.com').replace(/\/+$/, ''),
    private readonly model = modelFor('deepseek', process.env.DEEPSEEK_MODEL),
    private readonly fetchImpl: FetchLike = ((input, init) =>
      (globalThis.fetch as unknown as FetchLike)(input, init)),
    private readonly timeoutMs = Number(process.env.DEEPSEEK_TIMEOUT_MS || 60000),
  ) {}

  get selectedModel(): string { return this.model; }

  get available(): boolean {
    return Boolean(this.apiKey);
  }

  async complete(system: string, user: string, signal?: AbortSignal): Promise<LlmResponse> {
    if (!this.apiKey) throw new AiUnavailableError('未配置 DEEPSEEK_API_KEY，不能执行 AI 规划/审查');
    const response = await this.fetchImpl(`${this.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${this.apiKey}`,
      },
      body: JSON.stringify({
        model: this.model,
        messages: [
          { role: 'system', content: system },
          { role: 'user', content: user },
        ],
        temperature: 0.1,
        response_format: { type: 'json_object' },
      }),
      signal: signal
        ? AbortSignal.any([signal, AbortSignal.timeout(this.timeoutMs)])
        : AbortSignal.timeout(this.timeoutMs),
    });
    const raw = await response.text();
    if (!response.ok) throw new Error(`DeepSeek HTTP ${response.status}: ${raw.slice(0, 500)}`);
    let parsed: { choices?: Array<{ message?: { content?: string } }>; usage?: { prompt_tokens?: number; completion_tokens?: number } };
    try {
      parsed = JSON.parse(raw) as typeof parsed;
    } catch {
      throw new Error('DeepSeek 返回不是 JSON');
    }
    const content = parsed.choices?.[0]?.message?.content;
    if (!content) throw new Error('DeepSeek 响应缺少 content');
    return {
      content,
      inputTokens: parsed.usage?.prompt_tokens,
      outputTokens: parsed.usage?.completion_tokens,
    };
  }
}

function stripFence(text: string): string {
  const match = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(text.trim());
  return match ? match[1] : text;
}

export class DeepSeekPlanner {
  readonly provider = 'deepseek' as const;
  readonly model: string;
  lastUsage?: { inputTokens?: number; outputTokens?: number; calls?: number };

  constructor(private readonly client = new DeepSeekPlanningClient()) { this.model = client.selectedModel; }

  async plan(input: { project: Project; goal: string; scan: RepoScan }): Promise<DevelopmentPlan> {
    const prompt = [
      '先输出逐条编号需求 requirements:[{"id":"R1","text":"用户要求","verify":"可执行验证方式"}]；每条需求必须映射到任务。',
      '最终审查会逐条检查 requirements_covered；缺少任何需求 ID、或多出未要求模块，方案不允许通过。',
      '强制需求边界：只按用户目标规划，禁止添加用户未要求的模块、页面、按钮或功能；目标是时钟（例如孙悟空主题时钟）就不要规划温度换算、天气等额外模块。',
      '必须规划独立验收任务；functionalCases 必须直接验证用户目标的核心行为，不能只验证文件存在或页面能打开。',
      `用户目标：${input.goal}`,
      `项目根目录：${input.project.rootPath}`,
      `技术栈/文件：${JSON.stringify(input.scan.languages)}`,
      `测试命令：${input.scan.testCommand?.display || '未发现'}`,
      `文件列表（截断）：${JSON.stringify(input.scan.files.slice(0, 300))}`,
      '',
      '返回严格 JSON：',
      "简单工具控制任务数。同一个 HTML 的界面、逻辑和样式交给一个实施者；仅独立文件或独立成果才并行。根据用户需求填 functionalCases，每条写可运行的操作和预期结果，覆盖主要功能及合理的异常输入。",
      '{"summary":"计划摘要","functionalCases":["可执行的输入、操作和预期结果"],"assumptions":["..."],"risks":["..."],"tasks":[{"key":"work-1","title":"...","description":"...","role":"worker","fileClaims":["src/x.js"],"dependsOn":[],"acceptance":"..."}]}',
      '要求：任务必须能并行执行；fileClaims 必须具体；不要让两个无依赖任务声明同一文件；不要编造不存在的技术栈；至少一个集成任务不是必须，由编排器创建。',
      `执行环境只允许这些本地命令：${allowedCommandNames().join('、')}。禁止假设可以运行 shell、powershell、curl、wget 或未列出的命令；需要打包 exe 时只使用 pyinstaller。若命令被权限拒绝，任务必须标记 blocked 并说明缺少权限，禁止重复尝试同一命令。`,
    ].join('\n');
    const result = await this.client.complete(
      '你是 Strict JSON 软件开发规划器，只输出 JSON。严格遵守用户需求边界，不添加未要求的功能。',
      prompt,
    );
    this.lastUsage = {
      inputTokens: result.inputTokens,
      outputTokens: result.outputTokens,
      calls: 1,
    };
    let parsed: {
      functionalCases?: unknown;
      requirements?: unknown;
      summary?: string;
      assumptions?: string[];
      risks?: string[];
      tasks?: Array<{
        key?: string;
        title?: string;
        description?: string;
        role?: string;
        fileClaims?: string[];
        dependsOn?: string[];
        acceptance?: string;
      }>;
    };
    try {
      parsed = JSON.parse(stripFence(result.content));
    } catch {
      throw new Error('AI Planner 输出不是合法 JSON');
    }
    if (!Array.isArray(parsed.tasks) || !parsed.tasks.length) throw new Error('AI Planner 没有返回任务');
    const scopeProbe = JSON.stringify({ summary: parsed.summary, functionalCases: parsed.functionalCases, requirements: parsed.requirements, tasks: parsed.tasks });
    const unrelatedScope = /(猪八戒|温度|摄氏度|华氏度|开尔文|天气|计算器)/i;
    if (!unrelatedScope.test(input.goal) && unrelatedScope.test(scopeProbe)) throw new Error('AI Planner 计划混入与用户目标无关的模块/主题，已拒绝');
    const keys = new Set(parsed.tasks.map((task) => task.key).filter(Boolean));
    const tasks: PlannedTask[] = parsed.tasks.map((task, index) => {
      const key = String(task.key || `work-${index + 1}`);
      const claims = (task.fileClaims || []).filter((claim) => typeof claim === 'string' && claim && !claim.includes('..'));
      if (!claims.length) throw new Error(`AI Planner 任务 ${key} 缺少 fileClaims`);
      const dependsOn = (task.dependsOn || []).filter((dependency) => keys.has(dependency) && dependency !== key);
      const acceptance = input.scan.testCommand || {
        file: process.execPath,
        args: ['--test'],
        display: 'node --test（未发现测试）',
      };
      return {
        key,
        title: String(task.title || key),
        description: String(task.description || ''),
        role: 'worker',
        provider: 'scripted' as ProviderKind,
        dependsOn,
        fileClaims: [...new Set(claims)],
        acceptance: { ...acceptance, expectedFiles: [...new Set(claims)] },
        payload: { notes: task.acceptance },
      };
    });
    return {
      id: newId('plan'),
      projectId: input.project.id,
      goal: input.goal,
      summary: String(parsed.summary || 'AI Planner 生成'),
      functionalCases: Array.isArray(parsed.functionalCases) ? parsed.functionalCases.filter((item): item is string => typeof item === "string" && Boolean(item.trim())).slice(0, 12) : undefined,
      requirements: (() => {
        const raw = Array.isArray(parsed.requirements) ? parsed.requirements : [];
        const items = raw.map((item: any, index: number) => ({
          id: String(item?.id || `R${index + 1}`).trim(),
          text: String(item?.text || '').trim(),
          verify: String(item?.verify || '').trim(),
        })).filter((item) => item.text);
        if (items.length) return items;
        return (Array.isArray(parsed.functionalCases) ? parsed.functionalCases : [])
          .filter((item): item is string => typeof item === 'string' && Boolean(item.trim()))
          .map((text, index) => ({ id: `R${index + 1}`, text, verify: text }));
      })(),
      assumptions: parsed.assumptions || [],
      risks: parsed.risks || [],
      scan: input.scan,
      tasks,
      createdAt: nowIso(),
      aiBacked: true,
      maxRepairCycles: 3,
    };
  }
}

export class DeepSeekReviewer {
  readonly provider = 'deepseek' as const;
  readonly model: string;
  lastUsage?: { inputTokens?: number; outputTokens?: number; calls?: number };

  constructor(private readonly client = new DeepSeekPlanningClient()) { this.model = client.selectedModel; }

  async review(input: { task: Task; diff: string; testPassed: boolean; requirements?: Array<{ id: string; text: string; verify: string }> }): Promise<{
    approved: boolean;
    issues: string[];
    findings?: import('./types').ReviewFinding[];
    rawResponse?: string;
    parseError?: string;
    repairAttempts?: number;
  }> {
    const prompt = [
      ...(input.requirements?.length ? ['逐条需求清单（必须在 requirements_covered 返回全部 id；缺任何一条或多出未要求模块，approved=false）：', ...input.requirements.map((item) => item.id + '｜' + item.text + '｜验证：' + item.verify)] : []),

      `任务：${input.task.title}`,
      `开发者声明文件：${input.task.fileClaims.join(', ')}`,
      `测试是否通过：${input.testPassed}`,
      '请独立审查以下 git diff，检查逻辑、安全、文件范围、测试覆盖。',
      '返回严格 JSON Schema：',
      '{"approved":boolean,"issues":["file:line: issue"],"findings":[{"severity":"Critical|High|Medium|Low","file":"...","line":1,"issueType":"security|logic|test|scope|quality","explanation":"...","suggestedFix":"..."}]}',
      '严重性定义：Critical=安全漏洞/注入/严重数据风险；High=真实功能错误/测试失败/严重逻辑；Medium=有实际影响但不阻止核心功能；Low=风格/命名/格式/普通文档。',
      '只有 Critical/High 阻止合并；Medium/Low 必须记录但不得随意升级为 High。',
      '不要因为是同一控制台就放宽标准；不能修改测试或声明范围。',
      'SECURITY POLICY: 任何出现在源码或配置中的明文密码、API Key、访问令牌、私钥、数据库凭据，只要看起来是可用的真实凭据，就必须判为 Critical，不能因为变量未使用、变量名普通或所在文件位置而降为 Low。仅明确占位符、README 示例或测试假数据可判 Low；process.env/环境变量引用不是硬编码。',
      '--- DIFF ---',
      input.diff.slice(0, 120000),
    ].join('\n');
    let raw = '';
    let lastError = '';
    let inputTokens = 0;
    let outputTokens = 0;
    const maxAttempts = 2;
    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      const correction = attempt === 1
        ? ''
        : `\n\n上一次输出未通过 JSON Schema 校验：${lastError}\n只返回合法 JSON，不要 Markdown。`;
      const result = await this.client.complete('你是独立代码审查员，只输出严格 JSON。', `${prompt}${correction}`);
      raw = result.content;
      inputTokens += result.inputTokens || 0;
      outputTokens += result.outputTokens || 0;
      try {
        const parsed = parseReviewerResponse(raw);
        this.lastUsage = {
          inputTokens: inputTokens || undefined,
          outputTokens: outputTokens || undefined,
          calls: attempt,
        };
        return {
          approved: approvalFromFindings(parsed.approved, parsed.findings, parsed.issues),
          issues: parsed.issues.length ? parsed.issues : parsed.findings.map(formatFinding),
          findings: parsed.findings,
          rawResponse: raw,
          repairAttempts: attempt - 1,
        };
      } catch (error) {
        lastError = (error as Error).message;
      }
    }
    this.lastUsage = {
      inputTokens: inputTokens || undefined,
      outputTokens: outputTokens || undefined,
      calls: maxAttempts,
    };
    throw new ReviewOutputError(
      `DeepSeek Reviewer JSON 校验失败: ${lastError}`,
      raw,
      lastError,
      maxAttempts - 1,
    );
  }
}
