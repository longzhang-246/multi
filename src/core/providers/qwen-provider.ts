import { isBuiltin } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { Provider, ProviderHealth, ProviderResult, ProviderRunContext } from '../types';
import { normalizeClaimPath } from '../security';
import { modelRules } from '../model-rules';
import { clipCodeText, TOKEN_BUDGET } from '../token-budget';

type FetchLike = (input: string, init?: Record<string, unknown>) => Promise<{
  ok: boolean;
  status: number;
  statusText: string;
  text(): Promise<string>;
  json(): Promise<unknown>;
}>;

export interface QwenOptions {
  apiKey?: string;
  baseUrl?: string;
  model?: string;
  timeoutMs?: number;
  fetchImpl?: FetchLike;
}

export interface QwenChatMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string;
  tool_call_id?: string;
}

export interface QwenChatResult {
  content: string;
  toolCalls?: unknown[];
  usage?: { inputTokens?: number; outputTokens?: number; cachedInputTokens?: number; calls?: number };
}

interface QwenResponse {
  choices?: Array<{ message?: { content?: string; tool_calls?: QwenToolCall[] } }>;
  usage?: QwenUsage;
  error?: { message?: string; type?: string };
}

interface QwenUsage {
  prompt_tokens?: number;
  completion_tokens?: number;
  prompt_tokens_details?: { cached_tokens?: number };
}

function qwenUsage(usage?: QwenUsage): NonNullable<QwenChatResult['usage']> {
  const cachedInputTokens = usage?.prompt_tokens_details?.cached_tokens;
  return {
    inputTokens: usage?.prompt_tokens,
    outputTokens: usage?.completion_tokens,
    ...(cachedInputTokens === undefined ? {} : { cachedInputTokens }),
    calls: 1,
  };
}

interface QwenToolCall {
  id?: string;
  type?: string;
  function?: { name?: string; arguments?: string };
}

const WRITE_FILES_TOOL = {
  type: 'function',
  function: {
    name: 'write_files',
    description: 'Write complete file contents for a coding task. All content must be valid source code.',
    parameters: {
      type: 'object',
      properties: {
        summary: { type: 'string' },
        files: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              path: { type: 'string' },
              content: { type: 'string' },
            },
            required: ['path', 'content'],
          },
        },
      },
      required: ['summary', 'files'],
    },
  },
};

function validateJavaScript(content: string, file: string): void {
  if (!/\.(js|cjs|mjs)$/i.test(file)) return;
  try {
    // Syntax-only validation; does not execute user/model code.
    new Function(content);
  } catch (error) {
    throw new Error(`生成的 JavaScript 语法无效 (${file}): ${(error as Error).message}`);
  }
}

function stripCodeFence(text: string): string {
  const trimmed = text.trim();
  const match = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(trimmed);
  return match ? match[1] : trimmed;
}

/** 仅修复 JSON 字符串内部未转义的控制字符，不改变代码内容。 */
function parseJsonTolerant(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    let output = '';
    let inString = false;
    let escaped = false;
    for (const char of text) {
      if (escaped) {
        output += char;
        escaped = false;
        continue;
      }
      if (char === '\\') {
        output += char;
        escaped = true;
        continue;
      }
      if (char === '"') {
        inString = !inString;
        output += char;
        continue;
      }
      if (inString && char === '\n') {
        output += '\\n';
        continue;
      }
      if (inString && char === '\r') {
        output += '\\r';
        continue;
      }
      if (inString && char === '\t') {
        output += '\\t';
        continue;
      }
      output += char;
    }
    return JSON.parse(output);
  }
}

/**
 * 阿里云百炼 Qwen（OpenAI Compatible）Provider。
 * 任务执行沿用现有 JSON 文件编辑协议，所有真实调用通过 ProviderRunContext 上报 usage。
 */
export class QwenProvider implements Provider {
  readonly id = 'qwen';
  readonly kind = 'qwen' as const;
  private readonly apiKey: string;
  private readonly baseUrl: string;
  readonly model: string;
  private readonly timeoutMs: number;
  private readonly fetchImpl: FetchLike;

  constructor(options: QwenOptions = {}) {
    this.apiKey = options.apiKey ?? process.env.DASHSCOPE_API_KEY ?? '';
    this.baseUrl = (options.baseUrl?.trim() || process.env.QWEN_BASE_URL || 'https://dashscope.aliyuncs.com/compatible-mode/v1').replace(/\/+$/, '');
    this.model = options.model ?? process.env.QWEN_MODEL ?? 'qwen-max';
    this.timeoutMs = options.timeoutMs ?? 300000;
    this.fetchImpl = options.fetchImpl
      ?? ((input, init) => (globalThis.fetch as unknown as FetchLike)(input, init));
  }

  async health(): Promise<ProviderHealth> {
    if (!this.apiKey) {
      return {
        id: this.id,
        kind: this.kind,
        available: false,
        authenticated: false,
        reason: '未配置 DASHSCOPE_API_KEY',
      };
    }
    return {
      id: this.id,
      kind: this.kind,
      available: true,
      authenticated: true,
      reason: `已配置 Key（${this.model}）`,
    };
  }

  /** 供 Commander/Supervisor 使用的 OpenAI Compatible 对话调用。 */
  async chat(
    messages: QwenChatMessage[],
    options: {
      signal?: AbortSignal;
      json?: boolean;
      maxOutputTokens?: number;
      tools?: unknown[];
      stream?: boolean;
      onDelta?: (delta: string) => void;
    } = {},
  ): Promise<QwenChatResult> {
    if (!this.apiKey) {
      throw new Error('Qwen API 未配置 DASHSCOPE_API_KEY');
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    const onAbort = () => controller.abort();
    options.signal?.addEventListener('abort', onAbort, { once: true });
    try {
      const response = await this.fetchImpl(`${this.baseUrl}/chat/completions`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${this.apiKey}`,
        },
        body: JSON.stringify({
          model: this.model,
          messages,
          temperature: 0,
          ...(options.maxOutputTokens ? { max_tokens: options.maxOutputTokens } : {}),
          ...(options.json ? { response_format: { type: 'json_object' } } : {}),
          ...(options.tools?.length ? { tools: options.tools } : {}),
          ...(options.stream ? { stream: true } : {}),
        }),
        signal: controller.signal,
      });
      const raw = await response.text();
      if (!response.ok) {
        let message = `HTTP ${response.status} ${response.statusText}`;
        try {
          const parsed = JSON.parse(raw) as QwenResponse;
          if (parsed.error?.message) message = parsed.error.message;
        } catch { /* ignore */ }
        const error = new Error(message) as Error & { status?: number; errorCode?: string; retryable?: boolean };
        error.status = response.status;
        error.errorCode = response.status === 401 || response.status === 403 ? 'auth'
          : response.status === 402 || /quota|balance|insufficient/i.test(message) ? 'quota'
            : response.status === 429 ? 'rate_limit' : 'provider_error';
        error.retryable = response.status === 429 || response.status >= 500;
        throw error;
      }
      if (options.stream) {
        // OpenAI-compatible SSE; caller receives deltas and a final concatenated content.
        let content = '';
        let usage: QwenChatResult['usage'];
        for (const line of raw.split('\n')) {
          if (!line.startsWith('data: ')) continue;
          const data = line.slice(6).trim();
          if (!data || data === '[DONE]') continue;
          try {
            const chunk = JSON.parse(data) as {
              choices?: Array<{ delta?: { content?: string } }>;
              usage?: QwenUsage;
            };
            const delta = chunk.choices?.[0]?.delta?.content || '';
            if (delta) { content += delta; options.onDelta?.(delta); }
            if (chunk.usage) usage = qwenUsage(chunk.usage);
          } catch { /* ignore malformed keepalive */ }
        }
        return { content, usage };
      }
      let parsed: QwenResponse;
      try {
        parsed = JSON.parse(raw) as QwenResponse;
      } catch {
        throw new Error('Qwen 返回非 JSON 响应');
      }
      const content = parsed.choices?.[0]?.message?.content;
      if (!content) throw new Error('Qwen 响应缺少 content');
      return {
        content,
        toolCalls: parsed.choices?.[0]?.message?.tool_calls,
        usage: qwenUsage(parsed.usage),
      };
    } finally {
      clearTimeout(timer);
      options.signal?.removeEventListener('abort', onAbort);
    }
  }

  async run(ctx: ProviderRunContext): Promise<ProviderResult> {
    if (!this.apiKey) {
      return { ok: false, summary: '未配置 DASHSCOPE_API_KEY', errorCode: 'auth', retryable: false, blocked: true };
    }
    const fileContext: Array<{ path: string; content: string }> = [];
    const references = ctx.task.acceptance.referenceFiles || [];
    const jsonOnly = Boolean(ctx.task.acceptance.requiredCases?.length || /不(?:是合法|合法的) JSON|文件编辑协议/.test(ctx.task.lastError || ""));
    for (const claim of new Set([...ctx.task.fileClaims, ...references])) {
      const normalized = normalizeClaimPath(claim);
      try {
        fileContext.push({ path: normalized, content: clipCodeText(await ctx.tools.readFile(normalized), TOKEN_BUDGET.fileChars) });
      } catch {
        fileContext.push({ path: normalized, content: '[文件尚不存在]' });
      }
    }
    const prompt = [
      '你是软件工程 Worker Agent（Qwen），只实现用户当前需求。除非用户明确要求，否则禁止创建开发控制台、管理面板或任务配置页。',,
      ...modelRules(ctx.task),
      `目标：${ctx.task.title}`,
      `用户原始冻结需求（最高优先级，不得改写或替换）：${ctx.task.requirement || ctx.task.description}`,
      ctx.task.description,
      ctx.task.lastError ? "上一轮没有通过，请修正以下错误，并用最短的完整 JSON 写文件：" + ctx.task.lastError : "",
      references.length ? "仅供阅读的前置成果：" + references.join(", ") : "",
      `只允许修改这些文件：${ctx.task.fileClaims.join(', ')}`,
      `验收命令（由控制平面执行）：${ctx.task.acceptance.display}`,
      ctx.handoffPrompt || '',      '',
      '已有文件内容：',
      ...fileContext.map((file) => `--- ${file.path} ---\n${file.content}`),
      '',
      jsonOnly ? '只输出 JSON 对象，不调用工具。content 解码后必须是可执行的源码。' :
        '只返回 JSON 或调用 write_files 工具。优先调用 write_files，所有文件内容必须是完整、可执行的源码。',
      '用 JSON 标准换行转义，解码后的 content 应当有实际换行符，不能包含字面反斜杠和 r/n 充当换行。',
      ctx.task.acceptance.requiredCases?.length ? '测试只用 node:test、node:assert/strict、node:fs、node:vm 等 Node 内置模块。禁止 jsdom、浏览器包、npm 安装。用最小 document 元素替身运行实际页面脚本并断言结果，避免注释和大段样板。' : '',
      '{"summary":"一句话说明","files":[{"path":"src/x.js","content":"完整文件内容"}]}',
      'path 必须在上面的允许列表中。允许创建本任务声明的新测试，保护已有验收测试。',
      ctx.task.fileClaims.some((file) => /\.cjs$/i.test(file)) ? '.cjs 文件必须使用 CommonJS require，不要使用 import/export。' : '',
    ].join('\n');
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    const onAbort = () => controller.abort();
    ctx.signal.addEventListener('abort', onAbort, { once: true });
    try {
      ctx.log({ type: 'qwen.request', message: `POST ${this.baseUrl}/chat/completions`, at: new Date().toISOString() });
      const response = await this.fetchImpl(`${this.baseUrl}/chat/completions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${this.apiKey}` },
        body: JSON.stringify({
          model: this.model,
          messages: [
            { role: 'system', content: jsonOnly
              ? '只返回合法 JSON 对象，顶层字段为 summary 和 files。files 每项包含 path 和完整源码 content。正确转义源码内的反斜杠和换行。'
              : '你是严格 JSON 代码编辑 Agent。优先调用 write_files 工具，只输出完整文件内容。' },
            { role: 'user', content: prompt },
          ],
          temperature: 0,
          ...(jsonOnly ? { response_format: { type: 'json_object' } } : { tools: [WRITE_FILES_TOOL], tool_choice: 'auto' }),
        }),
        signal: controller.signal,
      });
      const rawText = await response.text();
      fs.mkdirSync(ctx.artifactDir, { recursive: true });
      fs.writeFileSync(path.join(ctx.artifactDir, 'qwen-response.json'), rawText, 'utf8');
      if (!response.ok) {
        let message = `HTTP ${response.status} ${response.statusText}`;
        try {
          const parsed = JSON.parse(rawText) as QwenResponse;
          if (parsed.error?.message) message = parsed.error.message;
        } catch { /* ignore */ }
        const quota = response.status === 402 || /quota|balance|insufficient/i.test(message);
        const auth = response.status === 401 || response.status === 403;
        return {
          ok: false,
          summary: message,
          errorCode: quota ? 'quota' : auth ? 'auth' : response.status === 429 ? 'network' : 'provider_error',
          retryable: response.status === 429 || response.status >= 500,
          blocked: quota || auth,
        };
      }
      let parsed: QwenResponse;
      try {
        parsed = JSON.parse(rawText) as QwenResponse;
      } catch {
        return { ok: false, summary: 'Qwen 返回非 JSON 响应', errorCode: 'provider_error', retryable: true };
      }
      const content = parsed.choices?.[0]?.message?.content;
      const toolCalls = parsed.choices?.[0]?.message?.tool_calls;
      const usage = qwenUsage(parsed.usage);
      ctx.reportUsage?.(usage);
      let edit: { summary?: string; files?: Array<{ path?: string; content?: string }> } | null = null;
      if (toolCalls?.length) {
        const call = toolCalls.find((entry) => entry.function?.name === 'write_files');
        if (call?.function?.arguments) {
          try {
            edit = parseJsonTolerant(call.function.arguments) as typeof edit;
          } catch {
            return { ok: false, summary: 'Qwen write_files 参数不是合法 JSON', errorCode: 'file_validation', retryable: true, usage };
          }
        }
      }
      if (!edit && content) {
        try {
          edit = parseJsonTolerant(stripCodeFence(content)) as typeof edit;
        } catch {
          return { ok: false, summary: '模型输出不是合法 JSON 文件编辑协议', errorCode: 'file_validation', retryable: true, usage };
        }
      }
      if (!edit) {
        return { ok: false, summary: '模型没有返回任何文件修改', errorCode: 'file_validation', retryable: true, usage };
      }
      const editData: { summary?: string; files: Array<{ path?: string; content?: string }> } = edit;
      if (!Array.isArray(editData.files) || !editData.files.length) {
        return { ok: false, summary: '模型没有返回任何文件修改', errorCode: 'file_validation', retryable: true, usage };
      }
      // 全部文件先验证，再写入，避免半写入。
      const writes: Array<{ path: string; content: string }> = [];
      for (const file of editData.files) {
        if (!file.path || typeof file.content !== 'string') {
          return { ok: false, summary: '文件修改项缺少 path/content', errorCode: 'file_validation', retryable: true, usage };
        }
        const normalized = normalizeClaimPath(file.path);
        if (!ctx.task.fileClaims.map(normalizeClaimPath).includes(normalized)) {
          return {
            ok: false,
            summary: `模型试图修改未声明文件: ${normalized}`,
            errorCode: 'policy',
            retryable: false,
            blocked: true,
            usage,
          };
        }
        try {
          if (ctx.task.acceptance.requiredCases?.length && /\.(?:[cm]?js)$/i.test(normalized)) {
            const dependency = [...file.content.matchAll(/\brequire\s*\(\s*[\x27"]([^\x27"\r\n]+)[\x27"]\s*\)/g)]
              .map((match) => match[1]).find((name) => !isBuiltin(name));
            if (dependency) throw new Error("验收测试使用了非内置依赖 " + dependency + "，请用 Node 内置模块和页面 DOM 替身");
          }
          validateJavaScript(file.content, normalized);
        } catch (error) {
          return {
            ok: false,
            summary: (error as Error).message,
            errorCode: 'file_validation',
            retryable: true,
            usage,
          };
        }
        writes.push({ path: normalized, content: file.content });
      }
      for (const write of writes) {
        await ctx.tools.writeFile(write.path, write.content);
        ctx.log({ type: 'qwen.file_written', message: write.path, at: new Date().toISOString() });
      }
      return {
        ok: true,
        summary: editData.summary || 'Qwen 已写入文件，等待控制平面验收',
        usage,
      };
    } catch (error) {
      const aborted = controller.signal.aborted;
      return {
        ok: false,
        summary: aborted ? 'Qwen 请求超时/取消' : `Qwen 请求失败: ${(error as Error).message}`,
        errorCode: aborted ? 'timeout' : 'network',
        retryable: true,
      };
    } finally {
      clearTimeout(timer);
      ctx.signal.removeEventListener('abort', onAbort);
    }
  }
}
