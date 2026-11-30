import { OpenAiGptProvider, GptResponseError } from './supervisor/gpt-supervisor';
import { modelRules } from './model-rules';
import { clipText, TOKEN_BUDGET } from './token-budget';
import { Task, ProviderKind } from './types';
import {
  approvalFromFindings,
  formatFinding,
  parseReviewerResponse,
  ReviewOutputError,
} from './review-schema';

/** GPT 独立 Reviewer/Final Reviewer；不接管 Qwen Commander。 */
export class GptReviewer {
  readonly provider = 'openai' as const;
  readonly model: string;
  lastUsage?: { inputTokens?: number; outputTokens?: number; calls?: number };

  constructor(private readonly client = new OpenAiGptProvider({
    maxOutputTokens: Number(process.env.OPENAI_REVIEW_MAX_OUTPUT_TOKENS || 1024),
  })) {
    this.model = client.model;
  }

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
      ...modelRules(input.task),
      `任务：${input.task.title}`,
      `声明文件：${input.task.fileClaims.join(', ')}`,
      `测试通过：${input.testPassed}`,
      '独立审查以下 git diff，检查逻辑、安全、范围、测试覆盖。',
      '返回严格 JSON Schema；若提供逐条需求，必须返回 requirements_covered 数组：',
      '{"approved":boolean,"issues":["file:line: issue"],"requirements_covered":["R1"],"findings":[{"severity":"Critical|High|Medium|Low","file":"...","line":1,"issueType":"security|logic|test|scope|quality","explanation":"...","suggestedFix":"..."}]}',
      'Critical/High 阻止合并；Medium/Low 记录但不阻止；风格/格式不得随意升级为 High。',
      'SECURITY POLICY: 任何出现在源码或配置中的明文密码、API Key、访问令牌、私钥、数据库凭据，只要看起来是可用的真实凭据，就必须判为 Critical，不能因为变量未使用、变量名普通或所在文件位置而降为 Low。仅明确占位符、README 示例或测试假数据可判 Low；process.env/环境变量引用不是硬编码。',
      '--- DIFF ---',
      input.diff.slice(0, TOKEN_BUDGET.reviewDiffChars),
    ].join('\n');
    let raw = '';
    let lastError = '';
    let inputTokens = 0;
    let outputTokens = 0;
    const maxAttempts = 2;
    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      const correction = attempt === 1
        ? ''
        : `\n\n上一次输出未通过 JSON Schema 校验：${lastError}\n只返回合法 JSON。`;
      const result = await this.client.completeWithUsage(
        '你是独立代码审查员，只输出严格 JSON。',
        `${prompt}${correction}`,
      ).catch((error: unknown) => {
        if (error instanceof GptResponseError) {
          raw = error.rawResponse;
          lastError = `${error.classification}: ${error.message}`;
          return null;
        }
        throw error;
      });
      if (!result) continue;
      raw = result.content;
      inputTokens += result.usage?.inputTokens || 0;
      outputTokens += result.usage?.outputTokens || 0;
      try {
        const parsed = parseReviewerResponse(raw);
        this.lastUsage = { inputTokens: inputTokens || undefined, outputTokens: outputTokens || undefined, calls: attempt };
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
    this.lastUsage = { inputTokens: inputTokens || undefined, outputTokens: outputTokens || undefined, calls: maxAttempts };
    throw new ReviewOutputError(`GPT Reviewer JSON 校验失败: ${lastError}`, raw, lastError, maxAttempts - 1);
  }
}

export type GptReviewerProvider = Extract<ProviderKind, 'openai'>;
