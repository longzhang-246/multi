import { RepoScan } from '../planner';
import { Task } from '../types';
import { BudgetManager } from '../budget-manager';

export interface GptHealth {
  available: boolean;
  authenticated: boolean;
  configured: boolean;
  reason: string;
  model?: string;
}

export interface GptPlanDecision {
  summary: string;
  assignments: Array<{ taskKey: string; executor: 'deepseek' | 'codex'; reason: string }>;
  reviewRequired: boolean;
  maxRepairCycles: number;
}

export class GptUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'GptUnavailableError';
  }
}

type FetchLike = (input: string, init?: Record<string, unknown>) => Promise<{
  ok: boolean;
  status: number;
  text(): Promise<string>;
}>;

/**
 * GPT 总指挥 Provider。只能通过 OpenAI API Key 接入；
 * ChatGPT/Codex CLI 登录状态不能当作 GPT API 已接通。
 */
export class OpenAiGptProvider {
  readonly role = 'commander' as const;
  private readonly apiKey: string;
  private readonly baseUrl: string;
  readonly model: string;
  private readonly fetchImpl: FetchLike;

  constructor(options: {
    apiKey?: string;
    baseUrl?: string;
    model?: string;
    fetchImpl?: FetchLike;
  } = {}) {
    this.apiKey = options.apiKey ?? process.env.OPENAI_API_KEY ?? process.env.GPT_API_KEY ?? '';
    this.baseUrl = (options.baseUrl ?? process.env.OPENAI_BASE_URL ?? 'https://api.openai.com/v1').replace(/\/+$/, '');
    this.model = options.model ?? process.env.OPENAI_MODEL ?? 'gpt-4o-mini';
    this.fetchImpl = options.fetchImpl
      ?? ((input, init) => (globalThis.fetch as unknown as FetchLike)(input, init));
  }

  health(): GptHealth {
    if (!this.apiKey) {
      return {
        available: false,
        authenticated: false,
        configured: false,
        reason: '未配置 OPENAI_API_KEY / GPT_API_KEY；GPT 总指挥 Blocked',
        model: this.model,
      };
    }
    return {
      available: true,
      authenticated: true,
      configured: true,
      reason: '已配置 GPT API Key',
      model: this.model,
    };
  }

  async complete(system: string, user: string, signal?: AbortSignal): Promise<string> {
    return (await this.completeWithUsage(system, user, signal)).content;
  }

  async completeWithUsage(
    system: string,
    user: string,
    signal?: AbortSignal,
  ): Promise<{ content: string; usage?: { inputTokens?: number; outputTokens?: number } }> {
    if (!this.apiKey) throw new GptUnavailableError('GPT API 未配置，不能模拟总指挥');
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
        temperature: 0,
        response_format: { type: 'json_object' },
      }),
      signal,
    });
    const text = await response.text();
    if (!response.ok) throw new Error(`GPT HTTP ${response.status}: ${text.slice(0, 500)}`);
    let parsed: {
      choices?: Array<{ message?: { content?: string } }>;
      usage?: { prompt_tokens?: number; completion_tokens?: number };
    };
    try {
      parsed = JSON.parse(text) as typeof parsed;
    } catch {
      throw new Error('GPT 响应不是 JSON');
    }
    const content = parsed.choices?.[0]?.message?.content;
    if (!content) throw new Error('GPT 响应缺少 content');
    const usage = typeof parsed.usage?.prompt_tokens === 'number' || typeof parsed.usage?.completion_tokens === 'number'
      ? { inputTokens: parsed.usage?.prompt_tokens, outputTokens: parsed.usage?.completion_tokens }
      : undefined;
    return { content, usage };
  }
}

export class GptSupervisor {
  readonly role = 'commander' as const;
  constructor(
    readonly provider = new OpenAiGptProvider(),
    private readonly budget?: BudgetManager,
  ) {}

  status(): GptHealth & { role: 'commander'; executorModels: string[] } {
    return {
      ...this.provider.health(),
      role: this.role,
      executorModels: ['deepseek', 'codex'],
    };
  }

  private requireAvailable(): void {
    if (!this.provider.health().available) {
      throw new GptUnavailableError('GPT Supervisor 未配置，整个三方协作必须 Blocked');
    }
  }

  async plan(input: { goal: string; scan: RepoScan }): Promise<GptPlanDecision> {
    this.requireAvailable();
    this.budget?.preflightCall({ provider: 'openai' });
    const result = await this.provider.completeWithUsage(
      '你是唯一总指挥 GPT。只输出 JSON。',
      [
        `目标：${input.goal}`,
        `技术栈：${JSON.stringify(input.scan.languages)}`,
        '输出 {"summary":"","assignments":[{"taskKey":"","executor":"deepseek|codex","reason":""}],"reviewRequired":true,"maxRepairCycles":2}',
      ].join('\n'),
    );
    this.record(result.usage, 'gpt-supervisor-plan');
    return JSON.parse(result.content) as GptPlanDecision;
  }

  async review(input: { task: Task; diff: string; testPassed: boolean }): Promise<{ approved: boolean; issues: string[] }> {
    this.requireAvailable();
    this.budget?.preflightCall({ provider: 'openai', taskId: input.task.id });
    const result = await this.provider.completeWithUsage(
      '你是唯一总指挥 GPT，独立审核代码；只输出 JSON。',
      [
        `任务：${input.task.title}`,
        `测试通过：${input.testPassed}`,
        '输出 {"approved":true|false,"issues":["file:line: issue"]}',
        '--- DIFF ---',
        input.diff.slice(0, 120000),
      ].join('\n'),
    );
    this.record(result.usage, 'gpt-supervisor-review');
    return JSON.parse(result.content) as { approved: boolean; issues: string[] };
  }

  private record(usage: { inputTokens?: number; outputTokens?: number } | undefined, purpose: string): void {
    this.budget?.record({
      provider: 'openai',
      model: this.provider.model,
      purpose,
      usage,
    });
  }
}
