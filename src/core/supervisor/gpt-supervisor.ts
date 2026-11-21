import { RepoScan } from '../planner';
import { Task } from '../types';
import { BudgetManager } from '../budget-manager';

export interface GptHealth {
  available: boolean;
  authenticated: boolean;
  configured: boolean;
  reason: string;
  model?: string;
  checkedAt?: string;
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
  readonly maxOutputTokens: number;
  private readonly tokenLimitParam: 'max_tokens' | 'max_completion_tokens';
  private readonly temperature: number | undefined;
  private readonly fetchImpl: FetchLike;
  private checked: { at: number; value: GptHealth } | null = null;

  constructor(options: {
    apiKey?: string;
    baseUrl?: string;
    model?: string;
    maxOutputTokens?: number;
    tokenLimitParam?: 'max_tokens' | 'max_completion_tokens';
    temperature?: number;
    fetchImpl?: FetchLike;
  } = {}) {
    this.apiKey = options.apiKey ?? process.env.OPENAI_API_KEY ?? process.env.GPT_API_KEY ?? '';
    this.baseUrl = (options.baseUrl ?? process.env.OPENAI_BASE_URL ?? 'https://api.openai.com/v1').replace(/\/+$/, '');
    this.model = options.model ?? process.env.OPENAI_MODEL ?? 'gpt-4o-mini';
    this.maxOutputTokens = Math.max(1, Math.min(4096, options.maxOutputTokens ?? Number(process.env.OPENAI_MAX_OUTPUT_TOKENS || 256)));
    const configured = options.tokenLimitParam || process.env.OPENAI_TOKEN_LIMIT_PARAM;
    this.tokenLimitParam = configured === 'max_tokens' || configured === 'max_completion_tokens'
      ? configured
      : (/^(gpt-6|gpt-5|o\d)/i.test(this.model) ? 'max_completion_tokens' : 'max_tokens');
    const envTemperature = process.env.OPENAI_TEMPERATURE;
    this.temperature = options.temperature !== undefined
      ? options.temperature
      : envTemperature !== undefined
        ? Number(envTemperature)
        : (/^(gpt-6|gpt-5|o\d)/i.test(this.model) ? undefined : 0);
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

  /** 真实 GET /models 检查；不消耗 chat token，不把 Key 存在当成可用。 */
  async checkConnection(): Promise<GptHealth> {
    if (!this.apiKey) return this.health();
    if (this.checked && Date.now() - this.checked.at < 60000) return this.checked.value;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    try {
      const response = await this.fetchImpl(`${this.baseUrl}/models`, {
        method: 'GET',
        headers: { authorization: `Bearer ${this.apiKey}` },
        signal: controller.signal,
      });
      const text = await response.text();
      const value: GptHealth = response.ok
        ? {
            available: true,
            authenticated: true,
            configured: true,
            reason: 'OpenAI /models 真实请求成功',
            model: this.model,
            checkedAt: new Date().toISOString(),
          }
        : {
            available: false,
            authenticated: false,
            configured: true,
            reason: `OpenAI /models HTTP ${response.status}: ${text.slice(0, 300)}`,
            model: this.model,
            checkedAt: new Date().toISOString(),
          };
      this.checked = { at: Date.now(), value };
      return value;
    } catch (error) {
      const value: GptHealth = {
        available: false,
        authenticated: false,
        configured: true,
        reason: `OpenAI 连接失败: ${(error as Error).message}`,
        model: this.model,
        checkedAt: new Date().toISOString(),
      };
      this.checked = { at: Date.now(), value };
      return value;
    } finally {
      clearTimeout(timer);
    }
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
        temperature: this.temperature,
        [this.tokenLimitParam]: this.maxOutputTokens,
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
