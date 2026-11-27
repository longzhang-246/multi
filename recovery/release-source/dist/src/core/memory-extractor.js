'use strict';
Object.defineProperty(exports, '__esModule', { value: true });
exports.extractMemories = extractMemories;

const { SettingsCenter } = require('./settings-center');
const { chatWithProvider } = require('./provider-probe');
const path = require('node:path');

function pickProvider(settings) {
  const providers = settings.listProviders();
  for (const kind of ['doubao', 'deepseek', 'qwen', 'openai']) {
    const provider = providers.find((item) => item.kind === kind && item.enabled !== false);
    if (!provider) continue;
    const model = (provider.models || []).find((item) => item.enabled !== false);
    if (!model) continue;
    const secret = settings.providerSecret(provider.id);
    if (secret.storage === 'readable' && secret.apiKey) return { provider, model, apiKey: secret.apiKey };
  }
  return null;
}

async function extractMemories(agentName, text, dataDir) {
  const input = String(text || '').trim().slice(0, 12000);
  if (!input) return { ok: false, error: '缺少要提炼的文本', memories: [] };
  const settings = new SettingsCenter(dataDir || path.join(process.env.APPDATA || '', 'Multi-AI Studio', 'studio', 'data'));
  const selected = pickProvider(settings);
  if (!selected) return { ok: false, error: '没有可用的豆包/DeepSeek/Qwen/OpenAI Provider', memories: [] };
  try {
    const reply = await chatWithProvider({
      kind: selected.provider.kind,
      apiKey: selected.apiKey,
      model: selected.model.modelId,
      baseUrl: selected.provider.baseUrl,
      messages: [
        { role: 'system', content: '你是长期记忆提炼器。只从用户对话中提取稳定的长期偏好、事实和约束，忽略一次性任务；最多 3 条，每条不超过 80 字，不重复。只输出 JSON 数组，例如 ["用户偏好先看结论","不要自动创建付费资源"]；没有长期信息就输出 []。' },
        { role: 'user', content: `Agent：${agentName}\n对话/记录：\n${input}` },
      ],
      timeoutMs: 45000,
      maxOutputTokens: 512,
    });
    if (!reply.ok) return { ok: false, error: reply.reason || '模型调用失败', memories: [] };
    const content = String(reply.content || '');
    const match = content.match(/\[[\s\S]*\]/);
    if (!match) return { ok: false, error: '模型没有返回 JSON 数组', memories: [] };
    const parsed = JSON.parse(match[0]);
    const memories = [...new Set((Array.isArray(parsed) ? parsed : []).map((item) => String(item || '').trim()).filter((item) => item && item.length <= 300))].slice(0, 3);
    return { ok: true, memories, model: selected.model.modelId, provider: selected.provider.name };
  } catch (error) {
    return { ok: false, error: error.message, memories: [] };
  }
}
