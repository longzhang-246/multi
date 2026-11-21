import { newId, nowIso } from '../store';
import { DevelopmentPlan, PlannedTask, RepoScan } from '../planner';
import { Project, ProviderKind, ReviewFinding, Task } from '../types';
import { QwenChatMessage, QwenProvider } from '../providers/qwen-provider';
import { Commander } from './commander';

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

  async plan(input: CommanderPlanInput): Promise<DevelopmentPlan> {
    const prompt = [
      `用户目标：${input.goal}`,
      `项目根目录：${input.project.rootPath}`,
      `技术栈：${JSON.stringify(input.scan.languages)}`,
      `测试命令：${input.scan.testCommand?.display || '未发现'}`,
      `文件列表（截断）：${JSON.stringify(input.scan.files.slice(0, 300))}`,
      '',
      '返回严格 JSON：',
      '{"summary":"计划摘要","assumptions":["..."],"risks":["..."],"tasks":[{"key":"work-1","title":"...","description":"...","executor":"deepseek|qwen","fileClaims":["src/x.js"],"dependsOn":[],"acceptance":"..."}]}',
      '要求：任务必须可并行；fileClaims 必须具体；不要让两个无依赖任务声明同一文件；不要编造不存在的技术栈。',
      '如果存在两个独立开发任务，必须把它们分别分配给 deepseek 和 qwen，各一个，以便双模型并行。',
    ].join('\n');
    const result = await this.complete('你是 Qwen 总指挥/规划器，只输出严格 JSON。', prompt);
    const parsed = JSON.parse(stripFence(result.content)) as {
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
      const rawClaims = task.fileClaims as unknown;
      const claims = (Array.isArray(rawClaims) ? rawClaims : typeof rawClaims === 'string' ? [rawClaims] : [])
        .filter((claim) => typeof claim === 'string' && claim && !claim.includes('..'));
      if (!claims.length) throw new Error(`Qwen Commander 任务 ${key} 缺少 fileClaims`);
      const acceptance = input.scan.testCommand || { file: process.execPath, args: ['--test'], display: 'node --test' };
      const rawDepends = task.dependsOn as unknown;
      const dependsOn = (Array.isArray(rawDepends) ? rawDepends : typeof rawDepends === 'string' ? [rawDepends] : [])
        .filter((dependency) => typeof dependency === 'string' && keys.has(dependency) && dependency !== key);
      const executor = task.executor === 'qwen' ? 'qwen' : task.executor === 'deepseek' ? 'deepseek' : 'scripted';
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
      assumptions: parsed.assumptions || [],
      risks: parsed.risks || [],
      scan: input.scan,
      tasks,
      createdAt: nowIso(),
      aiBacked: true,
      maxRepairCycles: 3,
    };
  }

  async review(input: CommanderReviewInput): Promise<{ approved: boolean; issues: string[]; findings?: ReviewFinding[] }> {
    const prompt = [
      `任务：${input.task.title}`,
      `开发者声明文件：${input.task.fileClaims.join(', ')}`,
      `测试是否通过：${input.testPassed}`,
      '独立审查以下 git diff，检查逻辑、安全、范围、测试覆盖。',
      '返回 JSON：{"approved":true|false,"findings":[{"severity":"Critical|High|Medium|Low","file":"...","line":1,"issueType":"security|logic|test|scope|quality","explanation":"...","suggestedFix":"..."}]}',
      'Critical/High 不得 approved。',
      '--- DIFF ---',
      input.diff.slice(0, 120000),
    ].join('\n');
    const result = await this.complete('你是独立代码审查官，只输出 JSON。', prompt);
    const parsed = JSON.parse(stripFence(result.content)) as {
      approved?: boolean;
      issues?: string[];
      findings?: ReviewFinding[];
    };
    const findings = Array.isArray(parsed.findings) ? parsed.findings.map(calibrateFinding) : undefined;
    const issues = Array.isArray(parsed.issues) ? parsed.issues.map(String)
      : (findings || []).map((finding) => `${finding.file || ''}${finding.line ? `:${finding.line}` : ''}: ${finding.explanation}`);
    const blocking = (findings || []).some((finding) => finding.severity === 'Critical' || finding.severity === 'High');
    const onlyNonBlocking = Boolean(findings?.length) && findings!.every((finding) => finding.severity === 'Low' || finding.severity === 'Medium');
    return {
      approved: !blocking && (parsed.approved === true || onlyNonBlocking),
      issues,
      findings,
    };
  }
}
