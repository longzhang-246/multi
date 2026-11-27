'use strict';
Object.defineProperty(exports, '__esModule', { value: true });
exports.applyToolActions = applyToolActions;

const { normalizeClaimPath } = require('./security');

function permissionSet(task) {
  return new Set(Array.isArray(task?.agentPermissions) ? task.agentPermissions : []);
}

async function applyToolActions(ctx, payload, label = '模型') {
  const commands = Array.isArray(payload?.commands) ? payload.commands : [];
  const decks = Array.isArray(payload?.pptx) ? payload.pptx : [];
  const docs = Array.isArray(payload?.docx) ? payload.docx : [];
  const sheets = Array.isArray(payload?.xlsx) ? payload.xlsx : [];
  const images = Array.isArray(payload?.images) ? payload.images : [];
  const dreamina = Array.isArray(payload?.dreamina) ? payload.dreamina : [];
  const doubaoImages = Array.isArray(payload?.doubaoImage) ? payload.doubaoImage : [];
  const arkcliGens = Array.isArray(payload?.arkcliGen) ? payload.arkcliGen : [];
  const mcpCalls = Array.isArray(payload?.mcp) ? payload.mcp : [];
  const outputs = [];
  if (commands.length) {
    if (!permissionSet(ctx.task).has('terminal'))
      return { ok: false, errorCode: 'policy', blocked: true, summary: `${label} 请求运行命令，但任务没有 terminal 权限` };
    for (const item of commands.slice(0, 8)) {
      const command = typeof item === 'string' ? item : String(item?.command || '');
      if (!command.trim()) continue;
      try {
        const result = await ctx.tools.runCommand(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', command]);
        const output = String(result || '').slice(-6000);
        outputs.push({ command, output });
        ctx.log?.({ type: 'tool.command', message: command, at: new Date().toISOString() });
      } catch (error) {
        const detail = String(error?.stdout || error?.message || error).slice(-4000);
        return { ok: false, errorCode: 'command_failed', retryable: true, summary: `${label} 命令失败：${command}\n${detail}` };
      }
    }
  }
  if (decks.length || docs.length || sheets.length || images.length || dreamina.length || doubaoImages.length || arkcliGens.length) {
    if (!permissionSet(ctx.task).has('file.write'))
      return { ok: false, errorCode: 'policy', blocked: true, summary: `${label} 请求生成 Office/图片/视频文件，但任务没有 file.write 权限` };
    const jobs = [
      ...decks.map((item) => ({ kind: 'pptx', item, tool: ctx.tools.makePptx })),
      ...docs.map((item) => ({ kind: 'docx', item, tool: ctx.tools.makeDocx })),
      ...sheets.map((item) => ({ kind: 'xlsx', item, tool: ctx.tools.makeXlsx })),
      ...images.map((item) => ({ kind: 'image', item, tool: ctx.tools.makeImage })),
      ...dreamina.map((item) => ({ kind: 'dreamina', item, tool: ctx.tools.makeDreamina })),
      ...doubaoImages.map((item) => ({ kind: 'doubaoImage', item, tool: ctx.tools.makeDoubaoImage })),
      ...arkcliGens.map((item) => ({ kind: 'arkcliGen', item, tool: ctx.tools.makeArkcliGen })),
    ];
    const claims = (ctx.task.fileClaims || []).map(normalizeClaimPath);
    for (const job of jobs.slice(0, 8)) {
      const { item, kind, tool } = job;
      const output = String(item?.output || item?.path || '').trim();
      if (!output) return { ok: false, errorCode: 'policy', summary: `${label} 的 ${kind} 动作缺少输出路径` };
      const normalized = normalizeClaimPath(output);
      if (!claims.includes(normalized))
        return { ok: false, errorCode: 'policy', blocked: true, summary: `${label} 试图生成未声明文件：${normalized}` };
      try {
        const result = await tool(normalized, item);
        outputs.push({ command: `make_${kind} ${normalized}`, output: JSON.stringify(result) });
        ctx.log?.({ type: `tool.${kind}`, message: normalized, at: new Date().toISOString() });
      } catch (error) {
        return { ok: false, errorCode: `${kind}_failed`, retryable: true, summary: `${label} 生成 ${kind} 失败：${error.message}` };
      }
    }
  }
  if (mcpCalls.length) {
    const allowed = {
      'ppt-skill-bridge': ['generate_ppt'],
      arkcli: ['ark_media_status', 'ark_generate_media'],
    };
    if (!ctx.tools.callMcp)
      return { ok: false, errorCode: 'policy', summary: `${label} 请求 MCP，但当前执行器没有 MCP 客户端` };
    for (const call of mcpCalls.slice(0, 4)) {
      const server = String(call?.server || '');
      const tool = String(call?.tool || '');
      if (!allowed[server]?.includes(tool))
        return { ok: false, errorCode: 'policy', blocked: true, summary: `${label} 请求了未授权的 MCP 工具：${server}.${tool}` };
      const args = call?.arguments && typeof call.arguments === 'object' ? call.arguments : {};
      const output = String(args.output_path || args.output || '').trim();
      if (output) {
        if (!permissionSet(ctx.task).has('file.write'))
          return { ok: false, errorCode: 'policy', blocked: true, summary: `${label} 的 MCP 工具要写文件，但任务没有 file.write 权限` };
        const normalized = normalizeClaimPath(output);
        const claims = (ctx.task.fileClaims || []).map(normalizeClaimPath);
        if (!claims.includes(normalized))
          return { ok: false, errorCode: 'policy', blocked: true, summary: `${label} 的 MCP 工具试图写未声明文件：${normalized}` };
      }
      try {
        const result = await ctx.tools.callMcp(server, tool, args);
        outputs.push({ command: `mcp ${server}.${tool}`, output: JSON.stringify(result) });
        ctx.log?.({ type: 'tool.mcp', message: `${server}.${tool}`, at: new Date().toISOString() });
      } catch (error) {
        return { ok: false, errorCode: 'mcp_failed', retryable: true, summary: `${label} 调用 MCP ${server}.${tool} 失败：${error.message}` };
      }
    }
  }
  return { ok: true, outputs };
}
