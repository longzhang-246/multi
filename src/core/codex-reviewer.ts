import { runProcess } from './exec';
import { findExecutable } from './providers/codex';
import { Task } from './types';
import { modelRules } from './model-rules';
import { TOKEN_BUDGET } from './token-budget';

/**
 * Codex Reviewer：用于 Codex + DeepSeek 异模型反向协作。
 * 需要 Codex CLI 额度；当前额度耗尽时会在运行期返回真实失败，不伪造通过。
 */
export class CodexReviewer {
  readonly provider = 'codex' as const;
  readonly model = 'codex-cli';
  lastUsage?: { inputTokens?: number; outputTokens?: number; calls?: number };

  async review(input: {
    task: Task;
    diff: string;
    testPassed: boolean;
    workspacePath?: string;
    requirements?: Array<{ id: string; text: string; verify: string }>;
  }): Promise<{ approved: boolean; issues: string[] }> {
    const exe = findExecutable();
    if (!exe) throw new Error('未找到 Codex CLI，无法执行 Codex Reviewer');
    if (!input.workspacePath) throw new Error('Codex Reviewer 缺少 workspacePath');
    const prompt = [
      '你是独立代码审查员，不能修改文件，只输出严格 JSON。',
      ...(input.requirements?.length ? ['逐条需求清单（必须在 requirements_covered 返回全部 id；缺任何一条或多出未要求模块，approved=false）：', ...input.requirements.map((item) => item.id + '｜' + item.text + '｜验证：' + item.verify)] : []),
      ...modelRules(input.task),
      `任务：${input.task.title}`,
      `测试：${input.testPassed ? 'passed' : 'failed'}`,
      '检查 diff 的逻辑、安全、文件范围、测试覆盖。',
      '返回 {"approved":true|false,"issues":["file:line: issue"]}。',
      '--- DIFF ---',
      input.diff.slice(0, TOKEN_BUDGET.reviewDiffChars),
    ].join('\n');
    const result = await runProcess(
      {
        file: exe,
        args: ['exec', '--ephemeral', '--json', '--sandbox', 'read-only', '-C', input.workspacePath, prompt],
        display: 'codex exec (reviewer)',
      },
      {
        cwd: input.workspacePath,
        timeoutMs: 300000,
        enforceAllowlist: false,
        maxOutputBytes: 4 * 1024 * 1024,
      },
    );
    if (result.exitCode !== 0) {
      throw new Error(`Codex Reviewer 失败: exit ${result.exitCode} ${result.stderr.slice(0, 500)}`);
    }
    const candidates = result.stdout
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line.startsWith('{'))
      .map((line) => {
        try { return JSON.parse(line) as Record<string, unknown>; } catch { return null; }
      })
      .filter(Boolean) as Array<Record<string, unknown>>;
    let parsed: { approved?: boolean; issues?: string[] } | null = null;
    for (const event of candidates.reverse()) {
      const text = typeof event.message === 'string'
        ? event.message
        : typeof (event as { text?: unknown }).text === 'string'
          ? String((event as { text?: string }).text)
          : '';
      const match = text.match(/\{[\s\S]*"approved"[\s\S]*\}/);
      if (match) {
        try { parsed = JSON.parse(match[0]) as { approved?: boolean; issues?: string[] }; break; } catch { /* next */ }
      }
    }
    if (!parsed) {
      const match = result.stdout.match(/\{[\s\S]*"approved"[\s\S]*\}/);
      if (match) {
        try { parsed = JSON.parse(match[0]) as { approved?: boolean; issues?: string[] }; } catch { /* ignore */ }
      }
    }
    if (!parsed) throw new Error('Codex Reviewer 没有返回合法 JSON');
    return {
      approved: parsed.approved === true,
      issues: Array.isArray(parsed.issues) ? parsed.issues.map(String) : [],
    };
  }
}

