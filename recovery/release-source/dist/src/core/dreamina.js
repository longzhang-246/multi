'use strict';
Object.defineProperty(exports, '__esModule', { value: true });
exports.findExecutable = findExecutable;
exports.getMediaStatus = getMediaStatus;
exports.generateMedia = generateMedia;

const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');

const STATE_FILE = path.join(process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming'), 'Multi-AI Studio', 'studio', 'data', 'dreamina-media.json');

function findExecutable() {
  const candidates = [
    process.env.DREAMINA_CANVAS_EXE,
    path.join(os.homedir(), 'bin', 'dreamina-canvas.exe'),
    'dreamina-canvas.exe',
    'dreamina-canvas',
  ].filter(Boolean);
  for (const candidate of candidates) {
    try {
      const result = spawnSync(candidate, ['version'], { encoding: 'utf8', windowsHide: true, timeout: 15000 });
      if (result.status === 0) return candidate;
    } catch { /* try next */ }
  }
  return null;
}

function runCli(args, timeoutMs = 180000) {
  const exe = findExecutable();
  if (!exe) return { ok: false, error: '未找到 dreamina-canvas CLI；请安装并确保 dreamina-canvas 在 PATH 中。' };
  const result = spawnSync(exe, ['--format', 'json', '--non-interactive', ...args], {
    encoding: 'utf8',
    windowsHide: true,
    timeout: timeoutMs,
    maxBuffer: 16 * 1024 * 1024,
  });
  const stdout = String(result.stdout || '').trim();
  const stderr = String(result.stderr || '').trim();
  let data = null;
  try { data = stdout ? JSON.parse(stdout) : null; } catch { /* leave null */ }
  if (result.error) return { ok: false, error: result.error.message, raw: stdout || stderr };
  if (!data) return { ok: false, error: stderr || stdout || `CLI exited ${result.status}`, raw: stdout || stderr };
  if (data.ok === false || result.status !== 0) {
    const detail = data?.error?.diagnostics?.map((item) => item.detail).filter(Boolean).join('; ');
    return { ok: false, error: data?.error?.message || stderr || `CLI exited ${result.status}`, diagnostics: detail, raw: data };
  }
  return { ok: true, data };
}

function readState() {
  try { return JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')); } catch { return {}; }
}
function writeState(value) {
  fs.mkdirSync(path.dirname(STATE_FILE), { recursive: true });
  fs.writeFileSync(STATE_FILE, JSON.stringify(value, null, 2), 'utf8');
}

function ensureCanvas() {
  const saved = readState();
  if (saved.projectId) return saved;
  const created = runCli(['canvas', 'create', 'Multi 媒体生成'], 60000);
  if (!created.ok) throw new Error(`创建即梦画布失败：${created.error}`);
  const project = created.data?.data?.project || created.data?.data?.canvas;
  if (!project?.projectId) throw new Error('创建即梦画布失败：CLI 未返回 projectId');
  const value = { projectId: project.projectId, name: project.name || 'Multi 媒体生成', webUrl: project.webUrl || '', updatedAt: new Date().toISOString() };
  writeState(value);
  return value;
}

function getMediaStatus() {
  const exe = findExecutable();
  if (!exe) return { ok: false, available: false, error: '未安装 dreamina-canvas CLI' };
  const auth = runCli(['auth', 'status'], 20000);
  if (!auth.ok) return { ok: false, available: false, error: auth.error };
  const loggedIn = Boolean(auth.data?.data?.loggedIn);
  if (!loggedIn) return { ok: false, available: false, loggedIn: false, error: '即梦 CLI 未登录，请运行 dreamina-canvas auth login' };
  const account = runCli(['auth', 'account'], 20000);
  const accountData = account.ok ? account.data?.data : null;
  const canvas = ensureCanvas();
  return {
    ok: true,
    available: true,
    loggedIn: true,
    displayName: accountData?.displayName || '',
    credits: accountData?.credits?.available || accountData?.availableCredits || '0',
    vip: Boolean(accountData?.isVip),
    canvas,
  };
}

function nodeIdFrom(data) {
  return data?.data?.node?.nodeId || data?.data?.nodeId || data?.node?.nodeId;
}
function resourceFrom(waitData) {
  const resources = waitData?.data?.resources || [];
  return resources.find((item) => item.resourceId && (!item.state || item.state === 'succeeded')) || resources[0];
}

function generateMedia(spec, outputPath, options = {}) {
  const kind = String(spec?.kind || 'image').toLowerCase();
  if (!['image', 'video'].includes(kind)) return { ok: false, error: '只支持 image 或 video' };
  const prompt = String(spec?.prompt || '').trim();
  if (!prompt) return { ok: false, error: '缺少生成提示词 prompt' };
  const review = spec?.promptReview;
  if (!review || review.approved !== true || !String(review.reviewer || '').trim() || !String(review.reason || '').trim()) {
    return { ok: false, error: '即梦生成前必须由大脑审核提示词：需要 promptReview.approved=true、reviewer、reason，未审核不扣积分、不生成。' };
  }
  const exe = findExecutable();
  if (!exe) return { ok: false, error: '未找到 dreamina-canvas CLI' };
  const status = getMediaStatus();
  if (!status.ok) return { ok: false, error: status.error };
  const canvas = ensureCanvas();
  const maxCredits = Math.max(1, Math.min(500, Number(spec?.maxCredits || (kind === 'video' ? 30 : 5))));
  const model = String(spec?.model || (kind === 'video' ? 'seedance_2.5_flash' : 'high_aes_general_v50_flash'));
  const count = Math.max(1, Math.min(4, Number(spec?.count || 1)));
  const createArgs = ['node', 'create', kind, '--project-id', canvas.projectId, '--mode', kind === 'video' ? 't2v' : 't2i', '--model', model,
    '--prompt', prompt, '--ratio', String(spec?.ratio || '16:9'), '--resolution', String(spec?.resolution || (kind === 'video' ? '480p' : '2K')),
    '--count', String(count), '--title', String(spec?.title || prompt).slice(0, 120)];
  if (kind === 'video') createArgs.push('--duration', String(Math.max(4, Math.min(30, Number(spec?.duration || 4)))));
  const created = runCli(createArgs, 120000);
  if (!created.ok) return { ok: false, error: `创建即梦节点失败：${created.error}` };
  const nodeId = nodeIdFrom(created.data);
  if (!nodeId) return { ok: false, error: '创建即梦节点失败：未返回 nodeId' };
  const quoted = runCli(['node', 'quote', '--project-id', canvas.projectId, '--node-id', nodeId], 30000);
  if (!quoted.ok) return { ok: false, error: `即梦报价失败：${quoted.error}`, nodeId };
  const quote = quoted.data?.data || {};
  const total = Number(quote.totalMaxCredits || 0);
  if (total > maxCredits) return { ok: false, error: `即梦报价 ${total} 积分，超过本次上限 ${maxCredits}，已停止，不扣积分`, nodeId, credits: total, maxCredits };
  let creditToken;
  if (quote.confirmationRequired) {
    const confirmed = runCli(['node', 'confirm', '--project-id', canvas.projectId, '--node-id', nodeId, '--credit-ceiling', String(maxCredits)], 30000);
    if (!confirmed.ok) return { ok: false, error: `即梦积分确认失败：${confirmed.error}`, nodeId, credits: total };
    creditToken = confirmed.data?.data?.creditConfirmationToken || confirmed.data?.data?.token;
    if (!creditToken) return { ok: false, error: '即梦积分确认失败：未返回确认凭证', nodeId, credits: total };
  }
  const submitId = crypto.randomUUID();
  const runArgs = ['node', 'run', '--project-id', canvas.projectId, '--node-id', nodeId, '--submit-id', submitId];
  if (creditToken) runArgs.push('--credit-token', creditToken);
  const ran = runCli(runArgs, 60000);
  if (!ran.ok) return { ok: false, error: `即梦提交失败：${ran.error}`, nodeId, credits: total };
  const operationRef = ran.data?.data?.items?.[0]?.submitId || submitId;
  const waited = runCli(['operation', 'wait', operationRef, '--project-id', canvas.projectId, '--timeout', '10m', '--interval', '5s'], 660000);
  if (!waited.ok) return { ok: false, error: `即梦生成失败：${waited.error}`, nodeId, operationRef, credits: total };
  const resource = resourceFrom(waited.data);
  if (!resource?.resourceId) return { ok: false, error: '即梦生成结束但没有产物 resourceId', nodeId, operationRef, credits: total };
  const downloaded = runCli(['resource', 'download', resource.resourceId, '--project-id', canvas.projectId, '-o', outputPath], 120000);
  if (!downloaded.ok) return { ok: false, error: `即梦产物下载失败：${downloaded.error}`, nodeId, resourceId: resource.resourceId, credits: total };
  return {
    ok: true,
    kind,
    path: outputPath,
    resourceId: resource.resourceId,
    nodeId,
    operationRef,
    credits: Number(resource.creditsAmount || total || 0),
    maxCredits,
    width: resource.width,
    height: resource.height,
    format: resource.format,
    canvas,
    webUrl: canvas.webUrl,
  };
}
