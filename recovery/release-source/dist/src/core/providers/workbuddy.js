'use strict';
Object.defineProperty(exports, '__esModule', { value: true });
exports.findWorkBuddyCli = findWorkBuddyCli;

const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawn, spawnSync } = require('node:child_process');

function findWorkBuddyCli() {
  const candidates = [
    process.env.MDC_WORKBUDDY_CLI,
    path.join(process.env.LOCALAPPDATA || '', 'manju-tools', 'node20', 'codebuddy.cmd'),
    'codebuddy.cmd',
    'codebuddy',
  ].filter(Boolean);
  for (const candidate of candidates) {
    if (candidate !== 'codebuddy.cmd' && candidate !== 'codebuddy' && !fs.existsSync(candidate)) continue;
    try {
      const result = spawnSync(candidate, ['--version'], { encoding: 'utf8', windowsHide: true, timeout: 15000, shell: true });
      if (result.status === 0) return candidate;
    } catch { /* try next */ }
  }
  return null;
}

class WorkBuddyProvider {
  id = 'workbuddy';
  kind = 'custom';
  model;
  cliPath;
  timeoutMs;
  effort;

  constructor(options = {}) {
    this.cliPath = options.cliPath || findWorkBuddyCli();
    this.model = options.model || 'auto';
    this.timeoutMs = options.timeoutMs || 600000;
    this.effort = options.effort || 'high';
  }

  async health() {
    if (!this.cliPath || !fs.existsSync(this.cliPath)) {
      return { id: this.id, kind: this.kind, available: false, authenticated: false, reason: 'WorkBuddy/CodeBuddy CLI 不存在' };
    }
    try {
      const result = spawnSync(this.cliPath, ['--version'], { encoding: 'utf8', windowsHide: true, timeout: 15000, shell: true });
      if (result.status === 0) return { id: this.id, kind: this.kind, available: true, authenticated: true, reason: `WorkBuddy CLI ${String(result.stdout || '').trim()}` };
      return { id: this.id, kind: this.kind, available: false, authenticated: false, reason: String(result.stderr || '').slice(0, 300) };
    } catch (error) {
      return { id: this.id, kind: this.kind, available: false, authenticated: false, reason: error.message };
    }
  }

  async run(ctx) {
    const health = await this.health();
    if (!health.available) return { ok: false, summary: health.reason, errorCode: 'config', retryable: false };
    const task = ctx.task;
    const fileList = (task.fileClaims || []).join(', ') || '（未声明，只读）';
    const permissionList = (task.agentPermissions || []).join(', ') || '只读';
    const prompt = `你是 WorkBuddy/CodeBuddy 的执行 Agent。请直接在当前工作区独立完成任务，不要只给摘要、大纲或计划。\n\n目标：${task.title}\n${task.description || ''}\n\n允许修改的文件：${fileList}\n权限：${permissionList}\n验收：${task.acceptance?.display || '按任务验收'}\n\n要求：\n- 使用你自己的工具读写文件、运行命令/测试；不要等别人替你执行。\n- 需要 PPT/Word/Excel 时，必须生成真实可打开的文件，并检查页数/工作表/段落。\n- 内容要丰富具体：PPT 至少 8 页，每页 4-6 个信息块，每块说明为什么重要或有什么影响，不要只列功能名。\n- 不要伪造执行结果；最后简短报告文件路径、产物大小、验证结果。`;
    const args = ['-p', '--output-format', 'json', '--permission-mode', 'bypassPermissions', '-y', '--no-session-persistence', '--model', this.model || 'auto', '--effort', String(task.reasoningEffort || this.effort || 'high'), '--max-turns', '30'];
    ctx.log?.({ type: 'workbuddy.agent.start', message: this.model, at: new Date().toISOString() });
    return await new Promise((resolve) => {
      const child = spawn(this.cliPath, args, { cwd: ctx.workspacePath, windowsHide: true, env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1' }, shell: true });
      let stdout = '';
      let stderr = '';
      let finished = false;
      const timer = setTimeout(() => {
        if (finished) return;
        finished = true;
        child.kill();
        resolve({ ok: false, summary: 'WorkBuddy CLI 执行超时', errorCode: 'timeout', retryable: true });
      }, this.timeoutMs);
      child.stdout.on('data', (chunk) => { stdout += chunk.toString(); });
      child.stderr.on('data', (chunk) => { stderr += chunk.toString(); });
      child.on('error', (error) => {
        if (finished) return;
        finished = true;
        clearTimeout(timer);
        resolve({ ok: false, summary: `WorkBuddy CLI 启动失败：${error.message}`, errorCode: 'config', retryable: false });
      });
      child.on('close', (code) => {
        if (finished) return;
        finished = true;
        clearTimeout(timer);
        let parsed = null;
        try {
          parsed = JSON.parse(stdout);
        } catch {
          const lines = String(stdout || '').trim().split(/\r?\n/).filter(Boolean);
          for (const line of lines) {
            try { parsed = JSON.parse(line); break; } catch { /* next */ }
          }
        }
        const items = Array.isArray(parsed) ? parsed : (parsed ? [parsed] : []);
        const resultNode = items.find((item) => item?.type === 'result') || items.find((item) => item?.subtype === 'success');
        const content = String(resultNode?.result || '').trim();
        ctx.reportUsage?.({ inputTokens: resultNode?.usage?.input_tokens, outputTokens: resultNode?.usage?.output_tokens, calls: 1 });
        ctx.log?.({ type: 'workbuddy.agent.done', message: `exit ${code}`, at: new Date().toISOString() });
        if (code !== 0 && !content)
          return resolve({ ok: false, summary: (stderr || stdout || `WorkBuddy CLI 退出码 ${code}`).slice(0, 2000), errorCode: 'provider_error', retryable: true });
        if (resultNode?.is_error)
          return resolve({ ok: false, summary: content.slice(0, 2000), errorCode: 'provider_error', retryable: true });
        if (!content)
          return resolve({ ok: false, summary: (stderr || stdout || 'WorkBuddy CLI 没有返回结果').slice(0, 2000), errorCode: 'provider_error', retryable: true });
        resolve({ ok: true, summary: content.slice(0, 8000), usage: { inputTokens: resultNode?.usage?.input_tokens, outputTokens: resultNode?.usage?.output_tokens, calls: 1 } });
      });
      child.stdin.write(prompt);
      child.stdin.end();
    });
  }
}
exports.WorkBuddyProvider = WorkBuddyProvider;
