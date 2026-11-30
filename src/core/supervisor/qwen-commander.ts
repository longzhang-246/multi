import { newId, nowIso } from '../store';
import { DevelopmentPlan, PlannedTask, RepoScan } from '../planner';
import { Project, ProviderKind, ReviewFinding, Task } from '../types';
import { QwenChatMessage, QwenProvider } from '../providers/qwen-provider';
import { Commander } from './commander';
import {
  approvalFromFindings,
  formatFinding,
  parseReviewerResponse,
  ReviewOutputError,
} from '../review-schema';

function stripFence(text: string): string {
  const match = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(text.trim());
  return match ? match[1] : text.trim();
}

/** TODO/BOM/普通格式/命名/文档类问题不允许无条件升级为 High。 */
function calibrateFinding(finding: ReviewFinding): ReviewFinding {
  const text = `${finding.issueType} ${finding.explanation}`;
  const lowRisk = /todo|bom|格式|命名|注释|文档|documentation|format|naming|readability|可读性/i.test(text);
  if (lowRisk && finding.severity !== 'Critical') {
    return { ...finding, severity: 'Low', suggestedFix: finding.suggestedFix || '记录即可，不必阻止合并' };
  }
  return finding;
}

export interface CommanderPlanInput {
  project: Project;
  goal: string;
  scan: RepoScan;
}

export interface CommanderReviewInput {
  task: Task;
  diff: string;
  testPassed: boolean;
}

/**
 * Qwen 总指挥：通过现有 Orchestrator 的 aiPlanner/aiReviewer 接口工作。
 * 它只负责规划/审核，不直接写生产文件，也不绕过 Scheduler/AgentRuntime。
 */
export class QwenCommander implements Commander {
  readonly provider = 'qwen' as const;
  readonly role = 'commander' as const;
  readonly model: string;
  lastUsage?: { inputTokens?: number; outputTokens?: number; calls?: number };

  constructor(private readonly qwen = new QwenProvider()) {
    this.model = qwen.model;
  }

  status(): { configured: boolean; provider: 'qwen'; model: string } {
    return { configured: Boolean(process.env.DASHSCOPE_API_KEY), provider: 'qwen', model: this.model };
  }

  private async complete(system: string, user: string): Promise<{ content: string; usage?: { inputTokens?: number; outputTokens?: number; calls?: number } }> {
    const messages: QwenChatMessage[] = [
      { role: 'system', content: system },
      { role: 'user', content: user },
    ];
    const result = await this.qwen.chat(messages, { json: true });
    this.lastUsage = result.usage;
    return { content: result.content, usage: result.usage };
  }

  async acceptanceCases(goal: string): Promise<string[]> {
    const { content } = await this.complete(
      "你负责从需求提炼可执行的验收用例。只返回 JSON：{\"functionalCases\":[\"输入与操作 → 预期结果\"]}。数组不能为空，不输出任务或计划。",
      "原始需求：\n" + goal + "\n覆盖每项明确要求和有意义的异常输入。每条必须写出可观察结果。",
    );
    const cases: unknown = JSON.parse(stripFence(content)).functionalCases;
    if (!Array.isArray(cases)) throw new Error("验收用例必须是 functionalCases 数组");
    return cases.filter((item): item is string => typeof item === "string" && Boolean(item.trim())).slice(0, 12);
  }

  async plan(input: CommanderPlanInput): Promise<DevelopmentPlan> {
    const prompt = [
      `用户目标：${input.goal}`,
      `项目根目录：${input.project.rootPath}`,
      `技术栈：${JSON.stringify(input.scan.languages)}`,
      `测试命令：${input.scan.testCommand?.display || '未发现'}`,
      `文件列表（截断）：${JSON.stringify(input.scan.files.slice(0, 300))}`,
      '',
      '返回严格 JSON：',
      "简单工具控制任务数。同一个 HTML 的界面、逻辑和样式交给一个实施者；仅独立文件或独立成果才并行。根据用户需求填 functionalCases，每条写可运行的操作和预期结果，覆盖主要功能及合理的异常输入。",
      '{"summary":"计划摘要","functionalCases":["可执行的输入、操作和预期结果"],"assumptions":["..."],"risks":["..."],"tasks":[{"key":"work-1","title":"...","description":"...","executor":"deepseek|qwen|openai","fileClaims":["src/x.js"],"dependsOn":[],"acceptance":"..."}]}',
      '要求：任务必须可并行；fileClaims 必须具体；不要让两个无依赖任务声明同一文件；不要编造不存在的技术栈。',
      '如果用户要求三个模型并行，必须生成三个互不冲突的开发任务，分别把 executor 设为 deepseek、qwen、openai，各一个。',
      '不要让 Codex 自动参与；Codex quota unknown。',
      '只有在需要 GPT 独立执行/审查时才分配 openai；Qwen 始终是 Commander。',
    ].join('\n');
    const result = await this.complete('你是 Qwen 总指挥/规划器，只输出严格 JSON。', prompt);
    const parsed = JSON.parse(stripFence(result.content)) as {
      functionalCases?: unknown;
      summary?: string;
      assumptions?: string[];
      risks?: string[];
      tasks?: Array<{
        key?: string; title?: string; description?: string; executor?: string; fileClaims?: string[]; dependsOn?: string[]; acceptance?: string;
      }>;
    };
    if (!Array.isArray(parsed.tasks) || !parsed.tasks.length) throw new Error('Qwen Commander 没有返回任务');
    const keys = new Set(parsed.tasks.map((task) => task.key).filter(Boolean));
    const tasks: PlannedTask[] = parsed.tasks.map((task, index) => {
      const key = String(task.key || `work-${index + 1}`);
      let rawClaims = task.fileClaims as unknown;
      if (typeof rawClaims === 'string') {
        const text = rawClaims.trim();
        if (text.startsWith('[')) {
          try { const parsed = JSON.parse(text); if (Array.isArray(parsed)) rawClaims = parsed; } catch { /* keep raw string */ }
        }
      }
      const projectRoot = String(input.project.rootPath || '').replace(/\\/g, '/').replace(/\/+$/, '');
      const claims = (Array.isArray(rawClaims) ? rawClaims : typeof rawClaims === 'string' ? [rawClaims] : [])
        .filter((claim): claim is string => typeof claim === 'string' && Boolean(claim) && !claim.includes('..'))
        .map((claim) => {
          let normalized = claim.replace(/\\/g, '/').replace(/^\.\/+/, '');
          if (projectRoot && normalized.startsWith(`${projectRoot}/`)) normalized = normalized.slice(projectRoot.length + 1);
          return normalized;
        });
      if (!claims.length) {
        const text = `${task.title || ''} ${task.description || ''} ${input.goal}`;
        const inferred = [...text.matchAll(/(?:[A-Za-z0-9_.-]+\/)*[A-Za-z0-9_.-]+\.(?:md|txt|js|ts|tsx|jsx|json|css|html|yml|yaml|py|go|rs|java|c|cpp|h|sql|sh)\b/g)]
          .map((match) => match[0].replace(/^\.\//, ''));
        if (inferred.length) claims.push(...inferred);
      }
      if (!claims.length) throw new Error(`Qwen Commander 任务 ${key} 缺少 fileClaims`);
      const acceptance = (() => {
        const claimBases = claims
          .map((claim) => String(claim).replace(/\\/g, '/').split('/').pop() || '')
          .map((name) => name.replace(/\.[^.]+$/, ''))
          .filter(Boolean);
        const matchingTest = input.scan.files.find((file) => {
          const normalized = file.replace(/\\/g, '/');
          if (!/^tests?\//i.test(normalized) || !/\.(test|spec)\.[a-z]+$/i.test(normalized)) return false;
          const base = normalized.split('/').pop()?.replace(/\.(test|spec)\.[a-z]+$/i, '') || '';
          return claimBases.includes(base);
        });
        if (matchingTest) {
          return {
            file: process.execPath,
            args: ['--test', matchingTest],
            display: `node --test ${matchingTest}`,
            timeoutMs: 120000,
            expectedFiles: [...new Set(claims)],
          };
        }
        return {
          ...(input.scan.testCommand || { file: process.execPath, args: ['--test'], display: 'node --test' }),
          expectedFiles: [...new Set(claims)],
        };
      })();
      const rawDepends = task.dependsOn as unknown;
      const dependsOn = (Array.isArray(rawDepends) ? rawDepends : typeof rawDepends === 'string' ? [rawDepends] : [])
        .filter((dependency) => typeof dependency === 'string' && keys.has(dependency) && dependency !== key);
      const executor = task.executor === 'qwen' ? 'qwen'
        : task.executor === 'deepseek' ? 'deepseek'
          : task.executor === 'openai' ? 'openai'
            : 'scripted';
      return {
        key,
        title: String(task.title || key),
        description: String(task.description || ''),
        role: 'worker',
        provider: executor,
        providerLocked: executor !== 'scripted',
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
      summary: String(parsed.summary || 'Qwen Commander 生成'),
      functionalCases: Array.isArray(parsed.functionalCases) ? parsed.functionalCases.filter((item): item is string => typeof item === "string" && Boolean(item.trim())).slice(0, 12) : undefined,
      assumptions: parsed.assumptions || [],
      risks: parsed.risks || [],
      scan: input.scan,
      tasks,
      createdAt: nowIso(),
      aiBacked: true,
      maxRepairCycles: 3,
    };
  }

  async review(input: CommanderReviewInput & { requirements?: Array<{ id: string; text: string; verify: string }> }): Promise<{
    approved: boolean;
    issues: string[];
    findings?: ReviewFinding[];
    rawResponse?: string;
    parseError?: string;
    repairAttempts?: number;
  }> {
    const prompt = [
      ...(input.requirements?.length ? ['逐条需求清单（必须在 requirements_covered 返回全部 id；缺任何一条或多出未要求模块，approved=false）：', ...input.requirements.map((item) => item.id + '｜' + item.text + '｜验证：' + item.verify)] : []),
      `任务：${input.task.title}`,
          `开发者声明文件：${input.task.fileClaims.join(', ')}`,
      `测试是否通过：${input.testPassed}`,
      '独立审查以下 git diff，检查逻辑、安全、范围、测试覆盖。',
      '返回严格 JSON Schema：',
      '{"approved":boolean,"issues":["file:line: issue"],"findings":[{"severity":"Critical|High|Medium|Low","file":"...","line":1,"issueType":"security|logic|test|scope|quality","explanation":"...","suggestedFix":"..."}]}',
      '严重性定义：Critical=安全漏洞/注入/严重数据风险；High=真实功能错误/测试失败/严重逻辑；Medium=有实际影响但不阻止核心功能；Low=风格/命名/格式/普通文档。',
      '只有 Critical/High 阻止合并；Medium/Low 必须记录但不得随意升级为 High。',
      '不能修改测试或声明范围。',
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
      const result = await this.complete('你是独立代码审查员，只输出严格 JSON。', `${prompt}${correction}`);
      raw = result.content;
      inputTokens += result.usage?.inputTokens || 0;
      outputTokens += result.usage?.outputTokens || 0;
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
      `Qwen Reviewer JSON 校验失败: ${lastError}`,
      raw,
      lastError,
      maxAttempts - 1,
    );
  }
}