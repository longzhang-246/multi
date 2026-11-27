'use strict';
Object.defineProperty(exports, '__esModule', { value: true });
exports.generateArkcliMedia = generateArkcliMedia;
exports.getArkcliStatus = getArkcliStatus;
exports.findArkcli = findArkcli;

const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawn, spawnSync } = require('node:child_process');

function findArkcli() {
  const candidates = [
    process.env.MDC_ARKCLI,
    path.join(process.env.LOCALAPPDATA || '', 'manju-tools', 'node20', 'arkcli.cmd'),
    path.join(process.env.APPDATA || '', 'npm', 'arkcli.cmd'),
    'arkcli.cmd',
  ].filter(Boolean);
  for (const candidate of candidates) {
    if (candidate !== 'arkcli.cmd' && !fs.existsSync(candidate)) continue;
    try {
      const result = spawnSync(candidate, ['--version'], { encoding: 'utf8', windowsHide: true, timeout: 15000, shell: true });
      if (result.status === 0) return candidate;
    } catch { /* next */ }
  }
  return null;
}

function tempDir() {
  const dir = path.join(process.env.LOCALAPPDATA || os.tmpdir(), 'Multi-AI Studio', 'arkcli-temp');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function freeConfigPath() {
  return path.join(process.env.APPDATA || '', 'Multi-AI Studio', 'studio', 'data', 'arkcli-free.json');
}

function isFreeDefault(cli) {
  try {
    const config = JSON.parse(fs.readFileSync(freeConfigPath(), 'utf8'));
    if (!Array.isArray(config.endpoints) || !config.endpoints.length) return false;
    const result = spawnSync(cli, ['resources', 'list', '--modality', 'image', '--format', 'json'], {
      encoding: 'utf8', windowsHide: true, timeout: 20000, shell: true,
      env: { ...process.env, TEMP: tempDir(), TMP: tempDir(), ARKCLI_NO_UPDATE_NOTIFIER: '1' },
    });
    const data = JSON.parse(String(result.stdout || '{}'));
    return config.endpoints.includes(data.current_default);
  } catch {
    return false;
  }
}

function getArkcliStatus() {
  const cli = findArkcli();
  if (!cli) return { ok: false, available: false, error: '未找到 arkcli' };
  try {
    const result = spawnSync(cli, ['auth', 'status', '--format', 'json'], {
      encoding: 'utf8', windowsHide: true, timeout: 20000, shell: true,
      env: { ...process.env, TEMP: tempDir(), TMP: tempDir(), ARKCLI_NO_UPDATE_NOTIFIER: '1' },
    });
    const data = JSON.parse(String(result.stdout || '{}'));
    let defaultImageEndpoint;
    try {
      const resources = spawnSync(cli, ['resources', 'list', '--modality', 'image', '--format', 'json'], {
        encoding: 'utf8', windowsHide: true, timeout: 15000, shell: true,
        env: { ...process.env, TEMP: tempDir(), TMP: tempDir(), ARKCLI_NO_UPDATE_NOTIFIER: '1' },
      });
      defaultImageEndpoint = JSON.parse(String(resources.stdout || '{}')).current_default;
    } catch { /* optional */ }
    return { ok: Boolean(data.logged_in), available: true, loggedIn: Boolean(data.logged_in), profile: data.active_profile?.name, region: data.active_profile?.region, defaultImageEndpoint, error: data.logged_in ? undefined : 'ArkCLI 未登录' };
  } catch (error) {
    return { ok: false, available: true, loggedIn: false, error: error.message };
  }
}

function parseJsonOutput(stdout) {
  const text = String(stdout || '').trim();
  try { return JSON.parse(text); } catch { /* find last JSON object */ }
  const start = text.lastIndexOf('\n{');
  if (start >= 0) {
    try { return JSON.parse(text.slice(start + 1)); } catch { /* ignore */ }
  }
  return null;
}

async function generateArkcliMedia(spec, outputPath, options = {}) {
  const kind = String(spec?.kind || 'image').toLowerCase();
  if (!['image', 'video', 'audio'].includes(kind)) return { ok: false, error: 'arkcliGen.kind 必须是 image/video/audio' };
  const prompt = String(spec?.prompt || '').trim();
  if (!prompt) return { ok: false, error: '缺少生成提示词 prompt' };
  const review = spec?.promptReview;
  if (!review || review.approved !== true || !String(review.reviewer || '').trim() || !String(review.reason || '').trim()) {
    return { ok: false, error: 'arkcli 生成前必须由大脑审核提示词：需要 promptReview.approved=true、reviewer、reason。' };
  }
  const cli = findArkcli();
  if (!cli) return { ok: false, error: '未找到 arkcli，请先安装 ArkCLI' };
  const requestedModel = String(spec.model || options.model || '');
  const paidModel = /seedream-5-5|ep-20261126094303-zbzkt/i.test(requestedModel);
  if (paidModel && spec.allowPaid !== true) {
    return { ok: false, error: '任务显式指定了 ArkCLI 的 5.5 付费 Endpoint。免费优先策略下必须明确 allowPaid:true 并确认费用。' };
  }
  if (spec.allowPaid !== true && spec.freeQuota !== true) {
    const freeDefault = isFreeDefault(cli);
    if (!freeDefault) {
      return { ok: false, error: 'ArkCLI 当前默认图片 Endpoint 不是免费额度资源。免费优先策略下默认拒绝付费；请改用免费额度/即梦积分，或在任务中明确 allowPaid:true 并确认费用。' };
    }
  }
  const work = fs.mkdtempSync(path.join(tempDir(), 'gen-'));
  const args = ['+gen', prompt, '--no-open', '--save-to', work];
  if (spec.model || options.model) args.push('--model', String(spec.model || options.model));
  if (spec.size) args.push('--size', String(spec.size));
  if (spec.ratio) args.push('--ratio', String(spec.ratio));
  if (spec.resolution) args.push('--resolution', String(spec.resolution));
  if (spec.duration) args.push('--duration', String(spec.duration));
  if (spec.imageCount || spec.count) args.push('--image-count', String(spec.imageCount || spec.count));
  if (spec.format) args.push('--output-format', String(spec.format));
  if (kind === 'audio') {
    args.push('--modality', 'audio');
    if (spec.speaker) args.push('--speaker', String(spec.speaker));
  }
  const env = {
    ...process.env,
    TEMP: tempDir(), TMP: tempDir(),
    ARKCLI_NO_UPDATE_NOTIFIER: '1',
    ARKCLI_CALLER_TYPE: 'ai_agent',
    ARKCLI_CALLER_NAME: 'multi',
    ARKCLI_SKILL_NAME: 'arkcli-gen',
  };
  const timeoutMs = Math.min(600000, Number(spec.timeoutMs || (kind === 'video' ? 480000 : 180000)));
  return await new Promise((resolve) => {
    const child = spawn(cli, args, { windowsHide: true, shell: true, env });
    let stdout = '';
    let stderr = '';
    let done = false;
    const timer = setTimeout(() => {
      if (done) return;
      done = true;
      child.kill();
      resolve({ ok: false, error: 'ArkCLI 生成超时' });
    }, timeoutMs);
    child.stdout.on('data', (chunk) => { stdout += chunk.toString(); });
    child.stderr.on('data', (chunk) => { stderr += chunk.toString(); });
    child.on('error', (error) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve({ ok: false, error: `ArkCLI 启动失败：${error.message}` });
    });
    child.on('close', (code) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      const parsed = parseJsonOutput(stdout);
      const localPath = parsed?.local_path || parsed?.local_paths?.[0];
      if (code !== 0 || !parsed || parsed.ok === false) {
        const detail = parsed?.error?.message || stderr.trim() || stdout.trim() || `ArkCLI 退出码 ${code}`;
        return resolve({ ok: false, error: `ArkCLI 生成失败：${detail}`.slice(0, 1200) });
      }
      if (!localPath || !fs.existsSync(localPath)) {
        return resolve({ ok: false, error: `ArkCLI 返回成功但没有找到文件：${localPath || '无 local_path'}` });
      }
      try {
        fs.mkdirSync(path.dirname(outputPath), { recursive: true });
        fs.copyFileSync(localPath, outputPath);
        const result = {
          ok: true, path: outputPath, bytes: fs.statSync(outputPath).size,
          model: parsed.model, status: parsed.status, url: parsed.output_url,
          kind, sourcePath: localPath,
        };
        fs.rmSync(work, { recursive: true, force: true });
        return resolve(result);
      } catch (error) {
        return resolve({ ok: false, error: `保存 ArkCLI 产物失败：${error.message}` });
      }
    });
    child.stdin.end();
  });
}
