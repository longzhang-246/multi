import { Provider, ProviderHealth, ProviderRunContext, ProviderResult } from '../types';

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(new Error('aborted'));
      return;
    }
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new Error('aborted'));
    };
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

/**
 * 仅用于验证调度/工作区/测试链路。
 * 它不会调用任何模型，Dashboard 必须标注为 scripted。
 */
export class ScriptedProvider implements Provider {
  readonly id = 'scripted';
  readonly kind = 'scripted' as const;

  constructor(private readonly delayMs = Number(process.env.MDC_SCRIPTED_DELAY_MS || 1200)) {}

  async health(): Promise<ProviderHealth> {
    return {
      id: this.id,
      kind: this.kind,
      available: true,
      authenticated: true,
      reason: 'scripted provider：不调用 AI，仅用于验证控制平面',
    };
  }

  async run(ctx: ProviderRunContext): Promise<ProviderResult> {
    const files = ctx.task.payload?.files || [];
    if (!files.length) {
      return { ok: false, summary: 'scripted 任务没有 payload.files', errorCode: 'config', retryable: false };
    }

    ctx.log({ type: 'scripted.started', message: `准备写入 ${files.length} 个文件`, at: new Date().toISOString() });
    if (this.delayMs > 0) await sleep(this.delayMs, ctx.signal);

    for (const file of files) {
      await ctx.tools.writeFile(file.path, file.content);
      ctx.log({
        type: 'scripted.file_written',
        message: file.path,
        data: { path: file.path, bytes: Buffer.byteLength(file.content, 'utf8') },
        at: new Date().toISOString(),
      });
    }

    await ctx.checkpoint('provider_done', `已写入 ${files.length} 个文件`, {
      files: files.map((file) => file.path),
    });
    const testTokens = Number(process.env.MDC_SCRIPTED_TOKENS || 0);
    if (testTokens > 0) {
      ctx.reportUsage?.({ inputTokens: testTokens, outputTokens: 0, calls: 1 });
      return {
        ok: true,
        summary: `scripted 已写入 ${files.map((file) => file.path).join(', ')}`,
        usage: { inputTokens: testTokens, outputTokens: 0, calls: 1 },
      };
    }
    return {
      ok: true,
      summary: `scripted 已写入 ${files.map((file) => file.path).join(', ')}`,
    };
  }
}
