'use strict';
Object.defineProperty(exports, '__esModule', { value: true });
exports.generateDoubaoImage = generateDoubaoImage;
exports.getDoubaoImageStatus = getDoubaoImageStatus;

const fs = require('node:fs');
const path = require('node:path');
const { SettingsCenter } = require('./settings-center');

function dataDir() {
  return path.join(process.env.APPDATA || '', 'Multi-AI Studio', 'studio', 'data');
}

function resolveProvider() {
  const settings = new SettingsCenter(dataDir());
  const provider = settings.listProviders().find((item) => item.kind === 'doubao' && item.enabled);
  if (!provider) throw new Error('未配置豆包服务商');
  const secret = settings.providerSecret(provider.id);
  if (secret.storage !== 'readable' || !secret.apiKey) throw new Error('豆包 API Key 不可读');
  const baseUrl = (provider.baseUrl || 'https://ark.cn-beijing.volces.com/api/v3').replace(/\/+$/, '');
  return { provider, apiKey: secret.apiKey, baseUrl };
}

function getDoubaoImageStatus() {
  try {
    const { provider } = resolveProvider();
    return { ok: true, available: true, provider: provider.name, defaultModel: 'doubao-seedream-5-5-261028' };
  } catch (error) {
    return { ok: false, available: false, error: error.message };
  }
}

async function generateDoubaoImage(spec, outputPath, options = {}) {
  const model = String(spec?.model || options.model || 'doubao-seedream-5-5-261028');
  const prompt = String(spec?.prompt || '').trim();
  if (!prompt) return { ok: false, error: '缺少图片提示词 prompt' };
  let resolved;
  try { resolved = resolveProvider(); } catch (error) { return { ok: false, error: error.message }; }
  const body = {
    model,
    prompt,
    size: String(spec?.size || spec?.resolution || '2K'),
    response_format: 'url',
    output_format: String(spec?.format || 'png'),
    watermark: spec?.watermark === true,
  };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), Math.min(180000, Number(spec?.timeoutMs || 120000)));
  try {
    const response = await fetch(`${resolved.baseUrl}/images/generations`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${resolved.apiKey}` },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    const raw = await response.text();
    let data;
    try { data = JSON.parse(raw); } catch { data = null; }
    if (!response.ok) {
      const message = data?.error?.message || data?.message || raw.slice(0, 800);
      return { ok: false, error: `豆包图片 HTTP ${response.status}: ${message}`, model };
    }
    const item = data?.data?.[0];
    if (!item) return { ok: false, error: '豆包图片接口没有返回 data[0]', model };
    let bytes;
    if (item.b64_json) {
      bytes = Buffer.from(item.b64_json, 'base64');
    } else if (item.url) {
      const imageResponse = await fetch(item.url, { signal: controller.signal });
      if (!imageResponse.ok) return { ok: false, error: `下载豆包图片失败：HTTP ${imageResponse.status}`, model };
      bytes = Buffer.from(await imageResponse.arrayBuffer());
    } else {
      return { ok: false, error: '豆包图片响应既没有 url 也没有 b64_json', model };
    }
    fs.mkdirSync(path.dirname(outputPath), { recursive: true });
    fs.writeFileSync(outputPath, bytes);
    return { ok: true, path: outputPath, bytes: bytes.length, model, url: item.url, revisedPrompt: item.revised_prompt };
  } catch (error) {
    return { ok: false, error: error.name === 'AbortError' ? '豆包图片请求超时' : error.message, model };
  } finally {
    clearTimeout(timer);
  }
}
