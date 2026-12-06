import fs from 'node:fs';
import path from 'node:path';
import { clipCodeText, clipText, TOKEN_BUDGET } from '../token-budget';
import { modelRules } from '../model-rules';
import { Provider, ProviderHealth, ProviderResult, ProviderRunContext } from '../types';
import { normalizeClaimPath } from '../security';
import { FileContentValidationError, validateTextFileEdit } from '../file-content-validator';
import { OpenAiGptProvider } from '../supervisor/gpt-supervisor';

function stripCodeFence(text: string): string {
  const trimmed = text.trim();
  const fenced = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(trimmed);
  if (fenced) return fenced[1].trim();
  return trimmed;
}

/** 仅修复字符串内部未转义控制字符。 */
function parseJsonLoose(text: string): unknown {
  const trimmed = stripCodeFence(text);
  try { return JSON.parse(trimmed); } catch { /* tolerant pass */ }
  let output = '';
  let inString = false;
  let escaped = false;
  for (const char of trimmed) {
    if (escaped) { output += char; escaped = false; continue; }
    if (char === '\\') { output += char; escaped = true; continue; }
    if (char === '"') { inString = !inString; output += char; continue; }
    if (inString && char === '\n') { output += '\\n'; continue; }
    if (inString && char === '\r') { output += '\\r'; continue; }
    if (inString && char === '\t') { output += '\\t'; continue; }
    output += char;
  }
  return JSON.parse(output);
}

/**
 * GPT 执行 Provider：使用 JSON 文件编辑协议，不声称拥有 native tools。
 * Qwen 仍是 Commander；GPT 只作为显式分配的执行/审查候选。
 */
export class OpenAiProvider implements Provider {
  readonly id = 'openai';
  readonly kind = 'openai' as const;
  readonly model: string;
  private readonly client: OpenAiGptProvider;

  constructor(options: { apiKey?: string; baseUrl?: string; model?: string; maxOutputTokens?: number; timeoutMs?: number; fetchImpl?: any } = {}) {
    this.client = new OpenAiGptProvider({
      ...options,
      maxOutputTokens: options.maxOutputTokens ?? Number(process.env.OPENAI_DEVELOPER_MAX_OUTPUT_TOKENS || 1024),
    });
    this.model = this.client.model;
  }

  async health(): Promise<ProviderHealth> {
    const health = await this.client.checkConnection();
    return {
      id: this.id,
      kind: this.kind,
      available: health.available,
      authenticated: health.authenticated,
      reason: health.reason,
    };
  }

  async run(ctx: ProviderRunContext): Promise<ProviderResult> {
    const health = await this.health();
    if (!health.available || !health.authenticated) {
      return {
        ok: false,
        summary: health.reason || 'OpenAI GPT 不可用',
        errorCode: 'auth',
        retryable: false,
        blocked: true,
      };
    }

    const files: Array<{ path: string; content: string }> = [];
    let fileCharsUsed = 0;
    const references = ctx.task.acceptance.referenceFiles || [];
    for (const claim of new Set([...ctx.task.fileClaims, ...references])) {
      const normalized = normalizeClaimPath(claim);
      try {
        const remaining = Math.max(0, TOKEN_BUDGET.totalFileChars - fileCharsUsed);
        const content = clipCodeText(await ctx.tools.readFile(normalized), Math.min(TOKEN_BUDGET.fileChars, remaining));
        fileCharsUsed += content.length;
        files.push({ path: normalized, content });
      } catch {
        files.push({ path: normalized, content: '[文件尚不存在]' });
      }
    }

    const prompt = [
      '你是软件工程 Developer Agent，只实现用户当前需求，只输出严格 JSON，不输出 Markdown。除非用户明确要求，否则禁止创建开发控制台、管理面板或任务配置页。',
      ...modelRules(ctx.task),
      ctx.handoffPrompt || '',
      `目标：${ctx.task.title}`,
      `用户原始冻结需求（最高优先级，不得改写或替换）：${ctx.task.requirement || ctx.task.description}`,
      clipText(ctx.task.description, TOKEN_BUDGET.descriptionChars),
      `只允许修改：${ctx.task.fileClaims.join(', ')}`,
      `验收命令（由控制平面执行）：${clipText(ctx.task.acceptance.display, 500)}`,
      '',
      '已有文件：',
      ...files.map((file) => `--- ${file.path} ---\n${file.content}`),
      '',
      '返回协议：',
      '{"summary":"一句话","files":[{"path":"src/x.js","content":"完整文件内容"}]}',
      'path 必须在允许列表中。可以创建当前任务声明的新测试，保护已有验收测试。',
      references.length ? '仅供读取的前置成果：' + references.join('、') : '',
      ctx.task.acceptance.requiredCases?.length && ctx.task.fileClaims.every((file) => !/\.html?$/i.test(file)) ? '测试只用 Node 内置模块。使用 require 及最小 DOM 替身运行实际页面脚本，逐项断言结果，不安装依赖。' : '',
      'content 必须是完整、可运行的源码；禁止输出 NUL（U+0000）、\\u0000 转义、占位符或空白内容。',
      '输出前自检 files[].content 是否包含真实实现；校验失败会被拒绝，不会写入。',
    ].join('\n');

    try {
      const result = await this.client.completeWithUsage(
        '你是严格 JSON 软件工程师，只输出 JSON。',
        prompt,
        ctx.signal,
      );
      ctx.reportUsage?.({ inputTokens: result.usage?.inputTokens, outputTokens: result.usage?.outputTokens, calls: 1 });
      fs.writeFileSync(path.join(ctx.artifactDir, 'openai-response.json'), result.rawResponse || result.content, 'utf8');
      let edit: { summary?: string; files?: Array<{ path?: string; content?: string }> };
      try {
        edit = parseJsonLoose(result.content) as typeof edit;
      } catch {
        return { ok: false, summary: 'GPT 输出不是合法 JSON 文件编辑协议', errorCode: 'provider_error', retryable: true };
      }
      if (!Array.isArray(edit.files) || !edit.files.length) {
        return { ok: false, summary: 'GPT 没有返回文件修改', errorCode: 'provider_error', retryable: true };
      }
      for (const file of edit.files) {
        if (!file.path || typeof file.content !== 'string') {
          return { ok: false, summary: 'GPT 文件修改缺少 path/content', errorCode: 'provider_error', retryable: true };
        }
        const normalized = normalizeClaimPath(file.path);
        try {
          validateTextFileEdit({
            path: normalized,
            content: file.content,
            existingContent: files.find((candidate) => normalizeClaimPath(candidate.path) === normalized)?.content,
            existingExists: files.some((candidate) => normalizeClaimPath(candidate.path) === normalized),
            allowedPaths: ctx.task.fileClaims,
          });
        } catch (error) {
          const message = error instanceof FileContentValidationError ? error.message : String(error);
          ctx.log({ type: 'openai.file_rejected', message, at: new Date().toISOString() });
          return { ok: false, summary: message, errorCode: 'file_validation', retryable: true };
        }
        if (!ctx.task.fileClaims.map(normalizeClaimPath).includes(normalized)) {
          return {
            ok: false,
            summary: `GPT 试图修改未声明文件: ${normalized}`,
            errorCode: 'policy',
            retryable: false,
            blocked: true,
          };
        }
        await ctx.tools.writeFile(normalized, file.content);
        ctx.log({ type: 'openai.file_written', message: normalized, at: new Date().toISOString() });
      }
      return {
        ok: true,
        summary: edit.summary || 'GPT 已写入文件',
        usage: { inputTokens: result.usage?.inputTokens, outputTokens: result.usage?.outputTokens, calls: 1 },
      };
    } catch (error) {
      return {
        ok: false,
        summary: `GPT 请求失败: ${(error as Error).message}`,
        errorCode: 'network',
        retryable: true,
      };
    }
  }
}
