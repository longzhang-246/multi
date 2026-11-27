'use strict';

const $ = (selector) => document.querySelector(selector);
const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
let token = '';
let settings = {};
let roleTemplates = {};

const ROLE_DEFS = [
  { key: 'plan', label: '方案制定', defaults: ['project.read', 'file.read', 'task.create'] },
  { key: 'build', label: '代码实现', defaults: ['project.read', 'file.read', 'file.write', 'terminal'] },
  { key: 'review', label: '代码审查', defaults: ['project.read', 'file.read'] },
  { key: 'test', label: '测试验证', defaults: ['project.read', 'file.read', 'terminal'] },
  { key: 'deliver', label: '交付/集成', defaults: ['project.read', 'file.read', 'file.write', 'git', 'terminal', 'task.integrate'] },
];
const PERMISSIONS = [
  ['project.read', '读项目'], ['file.read', '读文件'], ['file.write', '改文件'], ['terminal', '终端'],
  ['git', 'Git'], ['task.create', '创建任务'], ['task.integrate', '任务集成'], ['network', '外网'],
];

function toast(text) {
  const node = $('#toast');
  node.textContent = text;
  node.classList.add('show');
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => node.classList.remove('show'), 2600);
}

async function api(path, options = {}) {
  const response = await fetch(path, {
    ...options,
    headers: { 'content-type': 'application/json', 'x-mdc-token': token, ...(options.headers || {}) },
  });
  const text = await response.text();
  let data;
  try { data = text ? JSON.parse(text) : {}; } catch { data = { error: text }; }
  if (!response.ok) throw new Error(data.error || `${response.status} ${response.statusText}`);
  return data;
}

function logo(provider) {
  const value = String(provider || '').toLowerCase();
  if (value.includes('deepseek')) return 'assets/providers/deepseek.svg';
  if (value.includes('anthropic') || value.includes('claude')) return 'assets/providers/anthropic.svg';
  if (value.includes('qwen') || value.includes('千问')) return 'assets/providers/qwen.svg';
  if (value.includes('openai') || value.includes('gpt') || value.includes('codex')) return 'assets/providers/openai.svg';
  if (value.includes('doubao') || value.includes('豆包')) return 'assets/providers/doubao.png';
  if (value.includes('workbuddy') || value.includes('work buddy')) return 'assets/providers/workbuddy.svg';
  if (value.includes('kimi') || value.includes('moonshot')) return 'assets/providers/kimi.png';
  return 'assets/providers/generic.svg';
}

function providerOptions(selected) {
  return (settings.providers || []).map((provider) => `<option value="${esc(provider.id)}" ${provider.id === selected ? 'selected' : ''}>${esc(provider.name || provider.kind)} (${esc(provider.kind)})</option>`).join('');
}

function providerApiLink(provider) {
  const kind = String(provider?.kind || '').toLowerCase();
  const links = {
    deepseek: ['https://platform.deepseek.com/api_keys', 'API 控制台'],
    openai: ['https://platform.openai.com/api-keys', 'API 控制台'],
    qwen: ['https://bailian.console.aliyun.com/', 'API 控制台'],
    claude: ['https://console.anthropic.com/settings/keys', 'API 控制台'],
    doubao: ['https://console.volcengine.com/ark', 'API 控制台'],
    codex: ['https://developers.openai.com/codex/cli/', 'CLI 登录/对接'],
  };
  if (links[kind]) return links[kind];
  if (provider?.baseUrl) return [provider.baseUrl, '对接地址'];
  return ['', '自定义对接'];
}

function renderProviders() {
  const rows = (settings.providers || []).map((provider) => {
    const connection = settings.providerConnections?.[provider.kind] || {};
    const verified = provider.verification?.status === 'verified' || connection.verification === 'model_call';
    const state = verified ? 'connected' : (connection.state || 'not_configured');
    const labels = { connected: '已连接', price_blocked: '待验证', auth_failed: '认证失败', not_configured: '未连接' };
    const models = (provider.models || []).filter((model) => model.enabled).map((model) => model.modelId).join(' / ');
    const [link, label] = providerApiLink(provider);
    const linkHtml = link ? ` <a data-provider-link="${esc(link)}" href="${esc(link)}" target="_blank" rel="noopener" style="font-size:10px;color:#2d7456;text-decoration:none;border-bottom:1px dotted #9ec9b0;white-space:nowrap">${esc(label)} ↗</a>` : '';
    return `<div class="provider"><img src="${esc(logo(provider.name || provider.kind))}" alt=""><div class="grow"><b>${esc(provider.name || provider.kind)}</b><small>${esc(models || '没有启用模型')} · ${esc(provider.keyHint || '未配置 Key')}${linkHtml}</small></div><span class="state ${state === 'connected' ? '' : 'off'}">${labels[state] || state}</span></div>`;
  }).join('');
  $('#providerList').innerHTML = rows || '<p class="muted">尚未配置服务商。</p>';
  if ($('#providerSelect')) {
    const current = $('#providerSelect').value;
    $('#providerSelect').innerHTML = providerOptions(current);
    const selected = (settings.providers || []).find((item) => item.id === ($('#providerSelect').value || current))
      || (settings.providers || [])[0];
    if (selected) $('#baseUrl').value = selected.baseUrl || '';
  }
}

function showProviderForm() {
  $('#adminForm').innerHTML = `<div class="grid" style="background:#fbfdfb;border:1px solid #e3eee7;border-radius:8px;padding:9px"><label>服务商类型<select id="newKind"><option value="deepseek">DeepSeek</option><option value="openai">OpenAI</option><option value="qwen">Qwen</option><option value="claude">Anthropic / Claude</option><option value="doubao">豆包</option><option value="custom">OpenAI 兼容 / 自定义</option></select></label><label>显示名称<input id="newName" placeholder="例如 我的千问"></label><label class="full">Base URL（可选）<input id="newBase" placeholder="https://..."></label><label class="full">API Key（只提交后端）<input id="newKey" type="password" autocomplete="new-password"></label><div class="full row"><button class="primary" id="createProvider" type="button">创建服务商</button><span id="formStatus" class="status"></span></div></div>`;
  $('#createProvider').addEventListener('click', async () => {
    const body = { kind: $('#newKind').value, name: $('#newName').value.trim(), baseUrl: $('#newBase').value.trim() || undefined, apiKey: $('#newKey').value || undefined };
    if (!body.name) { $('#formStatus').textContent = '请填写显示名称'; return; }
    try {
      const created = await api('/api/settings/providers', { method: 'POST', body: JSON.stringify(body) });
      await load();
      if (body.apiKey && created?.provider?.id) {
        try { await autoDiscoverProvider(created.provider.id, { silent: true }); } catch { /* 目录失败不阻塞创建 */ }
      }
      showModelForm();
      toast('服务商已创建');
    } catch (error) { $('#formStatus').textContent = '失败：' + error.message; }
  });
}

function showModelForm() {
  $('#adminForm').innerHTML = `<div class="grid" style="background:#fbfdfb;border:1px solid #e3eee7;border-radius:8px;padding:9px"><label>服务商<select id="modelProvider">${providerOptions((settings.providers || [])[0]?.id)}</select></label><label>模型 ID<input id="modelId" placeholder="例如 qwen-max"></label><label>显示名称<input id="modelName" placeholder="可选"></label><label>上下文长度<input id="modelContext" type="number" placeholder="64000"></label><label class="full">强项标签（逗号分隔）<input id="modelStrengths" placeholder="例如：代码实现,长上下文,低成​​本"></label><div class="full row"><button class="primary" id="createModel" type="button">添加模型</button><span id="formStatus" class="status"></span></div></div>`;
  $('#createModel').addEventListener('click', async () => {
    const providerId = $('#modelProvider').value;
    const modelId = $('#modelId').value.trim();
    if (!modelId) { $('#formStatus').textContent = '模型 ID 必填'; return; }
    try {
      await api(`/api/settings/providers/${encodeURIComponent(providerId)}/models`, { method: 'POST', body: JSON.stringify({ modelId, name: $('#modelName').value.trim() || modelId, contextLimit: Number($('#modelContext').value) || undefined, strengths: $('#modelStrengths').value.split(/[,，\n]/).map((item) => item.trim()).filter(Boolean) }) });
      await load();
      toast('模型已添加');
    } catch (error) { $('#formStatus').textContent = '失败：' + error.message; }
  });
}

function modelsFor(providerId) {
  const provider = (settings.providers || []).find((item) => item.id === providerId);
  return (provider?.models || []).map((model) => `<option value="${esc(model.id)}">${esc(model.modelId)}</option>`).join('');
}

function showStrengthsForm() {
  const providers = settings.providers || [];
  $('#adminForm').innerHTML = `<div class="grid" style="background:#fbfdfb;border:1px solid #e3eee7;border-radius:8px;padding:9px"><label>服务商<select id="strengthProvider">${providerOptions(providers[0]?.id)}</select></label><label>模型<select id="strengthModel"></select></label><label class="full">强项标签（逗号分隔）<input id="strengthTags" placeholder="例如：代码实现,长上下文,低成本"></label><div class="full row"><button class="primary" id="saveStrengths" type="button">保存强项</button><span id="strengthStatus" class="status"></span></div></div>`;
  const fill = () => {
    const provider = providers.find((item) => item.id === $('#strengthProvider')?.value);
    $('#strengthModel').innerHTML = (provider?.models || []).map((model) => `<option value="${esc(model.id)}" data-tags="${esc((model.strengths || []).join(','))}">${esc(model.modelId)}</option>`).join('');
    const first = provider?.models?.[0];
    if (first) $('#strengthTags').value = (first.strengths || []).join(', ');
  };
  $('#strengthProvider')?.addEventListener('change', fill);
  $('#strengthModel')?.addEventListener('change', () => {
    const option = $('#strengthModel')?.selectedOptions?.[0];
    if (option) $('#strengthTags').value = option.dataset.tags || '';
  });
  fill();
  $('#saveStrengths')?.addEventListener('click', async () => {
    const providerId = $('#strengthProvider')?.value;
    const modelId = $('#strengthModel')?.value;
    if (!providerId || !modelId) return;
    try {
      const strengths = $('#strengthTags').value.split(/[,，\n]/).map((item) => item.trim()).filter(Boolean);
      await api(`/api/settings/providers/${encodeURIComponent(providerId)}/models/${encodeURIComponent(modelId)}`, { method: 'PATCH', body: JSON.stringify({ strengths }) });
      $('#strengthStatus').textContent = '已保存';
      await load();
    } catch (error) { $('#strengthStatus').textContent = '失败：' + error.message; }
  });
}
function isChatModelId(modelId, providerName) {
  const id = String(modelId || '').toLowerCase();
  if (!id) return false;
  if (/embedding|embed|whisper|tts|dall-e|moderation|rerank|bge|transcribe|realtime|audio|image|video|sora|computer-use/.test(id)) return false;
  const provider = String(providerName || '').toLowerCase();
  if (provider.includes('openai') || provider.includes('gpt')) return /^(gpt|o\d|chatgpt)/.test(id);
  if (provider.includes('deepseek')) return id.startsWith('deepseek');
  if (provider.includes('qwen') || provider.includes('通义')) return id.startsWith('qwen');
  if (provider.includes('kimi') || provider.includes('moonshot')) return id.startsWith('kimi') || id.startsWith('moonshot');
  return true;
}

async function autoDiscoverProvider(providerId, options = {}) {
  const provider = (settings.providers || []).find((item) => item.id === providerId);
  if (!provider) return { added: 0, models: [] };
  if (!provider.hasKey && !provider.keyHint && provider.kind !== 'codex') return { added: 0, models: [], skipped: 'no-key' };
  const result = await api(`/api/settings/providers/${encodeURIComponent(providerId)}/models/discover`, { method: 'POST', body: '{}' });
  const existing = new Set((provider.models || []).map((item) => item.modelId));
  const candidates = [...new Set((result.models || []).filter((id) => isChatModelId(id, provider.name || provider.kind)))]
    .filter((id) => !existing.has(id))
    .slice(0, 40);
  for (const modelId of candidates) {
    await api(`/api/settings/providers/${encodeURIComponent(providerId)}/models`, {
      method: 'POST',
      body: JSON.stringify({ modelId, name: modelId, contextLimit: 128000, strengths: [] }),
    });
  }
  await load();
  if (!options.silent) toast(candidates.length ? `已自动补充 ${candidates.length} 个模型` : '没有发现新的聊天模型');
  return { added: candidates.length, models: candidates };
}

async function autoDiscoverAll() {
  const target = $('#formStatus') || $('#providerStatus');
  const providers = (settings.providers || []).filter((provider) => provider.hasKey || provider.keyHint || provider.kind === 'codex');
  let added = 0;
  if (target) target.textContent = `正在检查 ${providers.length} 个服务商…`;
  for (const provider of providers) {
    try {
      const result = await autoDiscoverProvider(provider.id, { silent: true });
      added += result.added || 0;
      if (target) target.textContent = `${provider.name}：补充 ${result.added || 0} 个`;
    } catch (error) {
      if (target) target.textContent = `${provider.name}：${error.message}`;
    }
  }
  if (target) target.textContent = added ? `已自动补充 ${added} 个模型` : '没有发现新的聊天模型';
  toast(added ? `已自动补充 ${added} 个模型` : '模型已是最新');
}
function showDiscoverForm() {
  const providers = settings.providers || [];
  $('#adminForm').innerHTML = `<div class="grid" style="background:#fbfdfb;border:1px solid #e3eee7;border-radius:8px;padding:9px"><label>从服务商目录获取<select id="discoverProvider">${providerOptions(providers[0]?.id)}</select></label><div class="full row"><button class="primary" id="runDiscover" type="button">获取模型列表</button><span id="formStatus" class="status"></span></div><div id="discoverResult" class="full" style="font-size:10px"></div></div>`;
  $('#runDiscover').addEventListener('click', async () => {
    const providerId = $('#discoverProvider').value;
    $('#formStatus').textContent = '正在请求服务商模型目录…';
    try {
      const result = await api(`/api/settings/providers/${encodeURIComponent(providerId)}/models/discover`, { method: 'POST', body: '{}' });
      const existing = new Set(((settings.providers || []).find((item) => item.id === providerId)?.models || []).map((item) => item.modelId));
      $('#discoverResult').innerHTML = `<div class="row" style="margin:5px 0">${result.models.map((id) => `<label style="display:flex;align-items:center;gap:3px;font-weight:400;font-size:10px"><input type="checkbox" data-discovered="${esc(id)}" ${existing.has(id) ? 'disabled' : ''}> ${esc(id)}${existing.has(id) ? '（已有）' : ''}</label>`).join('') || '<span class="muted">服务商没有返回模型</span>'}</div><button class="primary" id="addDiscovered" type="button">添加选中模型</button>`;
      $('#formStatus').textContent = `发现 ${result.models.length} 个模型`;
      $('#addDiscovered')?.addEventListener('click', async () => {
        const ids = [...document.querySelectorAll('[data-discovered]:checked')].map((input) => input.dataset.discovered);
        if (!ids.length) return;
        for (const modelId of ids) await api(`/api/settings/providers/${encodeURIComponent(providerId)}/models`, { method: 'POST', body: JSON.stringify({ modelId, name: modelId }) });
        await load();
        toast(`已添加 ${ids.length} 个模型`);
      });
    } catch (error) { $('#formStatus').textContent = '失败：' + error.message; }
  });
}

function renderRoles() {
  $('#roles').innerHTML = ROLE_DEFS.map((role) => {
    const selected = roleTemplates[role.key] || role.defaults;
    const checks = PERMISSIONS.map(([value, label]) => `<label><input type="checkbox" data-role="${role.key}" data-perm="${value}" ${selected.includes(value) ? 'checked' : ''}>${label}</label>`).join('');
    return `<div class="role"><h3>${role.label}</h3><div class="checks">${checks}</div></div>`;
  }).join('');
}

async function saveRoles() {
  const next = {};
  for (const role of ROLE_DEFS) {
    const permissions = [...document.querySelectorAll(`[data-role="${role.key}"]:checked`)].map((input) => input.dataset.perm);
    if (!permissions.length) { $('#roleStatus').textContent = `${role.label} 至少选择一个权限`; return; }
    if (permissions.includes('file.write') && !permissions.includes('file.read')) { $('#roleStatus').textContent = `${role.label} 改文件必须同时读文件`; return; }
    if (permissions.includes('terminal') && !permissions.includes('file.read')) { $('#roleStatus').textContent = `${role.label} 终端必须同时读文件`; return; }
    next[role.key] = permissions;
  }
  roleTemplates = next;
  try {
    const saved = await api('/api/settings/role-templates', { method: 'PATCH', body: JSON.stringify(next) });
    roleTemplates = saved.templates || next;
  } catch (error) {
    $('#roleStatus').textContent = '保存失败：' + error.message;
    return;
  }
  localStorage.setItem('mdcRoleTemplates', JSON.stringify(next));
  $('#roleStatus').textContent = '已保存到后端，后续新建群生效';
  toast('职务权限模板已保存');
}

function renderBudget() {
  if (!$('#budgetDaily')) return;
  const config = settings.budget?.config || {};
  $('#budgetDaily').value = config.dailyCostUsd ?? 2;
  $('#budgetTask').value = config.maxCostPerTask ?? 1;
  $('#budgetDailyCalls').value = config.dailyCalls ?? 100;
  $('#budgetTaskCalls').value = config.maxCallsPerTask ?? 20;
}

async function saveBudget() {
  const body = {
    dailyCostUsd: Number($('#budgetDaily').value), maxCostPerTask: Number($('#budgetTask').value),
    dailyCalls: Number($('#budgetDailyCalls').value), maxCallsPerTask: Number($('#budgetTaskCalls').value),
    reason: $('#budgetReason').value.trim(),
  };
  if (!body.reason) { $('#budgetStatus').textContent = '请填写修改原因'; return; }
  try {
    await api('/api/settings/budget', { method: 'PATCH', body: JSON.stringify(body) });
    await load();
    $('#budgetStatus').textContent = '已保存';
    toast('费用限额已保存');
  } catch (error) { $('#budgetStatus').textContent = '失败：' + error.message; }
}

async function renderRules() {
  try {
    const data = await api('/api/rules');
    const rules = (data.rules || []).slice(0, 6);
    const errors = (data.errors || []).slice(0, 5);
    $('#rules').innerHTML = [...rules.map((rule) => `<div class="rule"><b>${esc(rule.title || rule.name || rule.id)}</b><small>${esc(rule.status || 'ACTIVE')}</small></div>`), ...errors.map((error) => `<div class="rule"><b>${esc(error.title)}</b><small>${esc(error.description || '经验')}</small></div>`)].join('') || '<div class="muted">暂无规则经验。</div>';
  } catch (error) { $('#rules').innerHTML = `<div class="muted">规则读取失败：${esc(error.message)}</div>`; }
}

async function saveRule() {
  const title = $('#ruleTitle').value.trim();
  const description = $('#ruleDescription').value.trim();
  if (!title || !description) { $('#ruleStatus').textContent = '标题和描述必填'; return; }
  try {
    await api('/api/rules/errors', { method: 'POST', body: JSON.stringify({ title, description, source: 'user' }) });
    $('#ruleTitle').value = ''; $('#ruleDescription').value = '';
    $('#ruleStatus').textContent = '已记录';
    await renderRules();
    toast('经验已记录');
  } catch (error) { $('#ruleStatus').textContent = '失败：' + error.message; }
}

async function load() {
  const response = await api('/api/settings');
  settings = {
    ...response,
    ...(response.settings || {}),
    providers: response.providers || response.settings?.providers || [],
    providerConnections: response.providerConnections || {},
  };
  renderProviders();
  renderBudget();
  $('#researchEnabled').checked = settings.research?.enabled !== false;
  $('#researchMaxResults').value = settings.research?.maxResults || 5;
  $('#researchFetchPages').value = settings.research?.fetchPages ?? 3;
  $('#executorPreference').value = settings.executorPreference || 'deepseek';
}

async function boot() {
  try { token = await window.mdcAuth.getToken(); } catch { token = ''; }
  try { roleTemplates = JSON.parse(localStorage.getItem('mdcRoleTemplates') || 'null') || {}; } catch { roleTemplates = {}; }
  try {
    const templates = await api('/api/settings/role-templates');
    if (templates.templates && Object.keys(templates.templates).length) roleTemplates = templates.templates;
  } catch { /* keep local fallback */ }
  renderRoles();
  await load();
  await renderRules();
  $('#providerSelect').addEventListener('change', () => {
    const provider = (settings.providers || []).find((item) => item.id === $('#providerSelect').value);
    $('#baseUrl').value = provider?.baseUrl || '';
  });
  $('#saveProvider').addEventListener('click', async () => {
    const id = $('#providerSelect').value;
    const patch = {};
    if ($('#baseUrl').value.trim()) patch.baseUrl = $('#baseUrl').value.trim();
    if ($('#apiKey').value) patch.apiKey = $('#apiKey').value;
    try {
      if (Object.keys(patch).length) await api(`/api/settings/providers/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(patch) });
      $('#apiStatus').textContent = '正在验证…';
      const result = await api(`/api/settings/providers/${encodeURIComponent(id)}/test`, { method: 'POST', body: '{}' });
      $('#apiKey').value = '';
      await load();
      $('#apiStatus').textContent = result.result?.ok ? `验证通过 · ${result.result.httpStatus || 200}` : `失败：${result.result?.error || '未通过'}`;
      toast(result.result?.ok ? '连接验证通过' : '连接验证未通过');
      if (result.result?.ok) {
        try { await autoDiscoverProvider(id, { silent: true }); } catch { /* 模型目录失败不阻塞保存 */ }
      }
    } catch (error) { $('#apiStatus').textContent = '失败：' + error.message; }
  });
  $('#showProvider').addEventListener('click', showProviderForm);
  $('#showModel').addEventListener('click', showModelForm);
  $('#showPrice')?.addEventListener('click', showPriceForm);
  $('#discoverModels').addEventListener('click', showDiscoverForm);
  $('#autoDiscoverModels')?.addEventListener('click', autoDiscoverAll);
  $('#editStrengths')?.addEventListener('click', showStrengthsForm);
  $('#saveRoles').addEventListener('click', saveRoles);
  $('#saveBudget')?.addEventListener('click', saveBudget);
  $('#saveRule').addEventListener('click', saveRule);
  async function renderQuota(force = false) {
    const target = $('#quotaCards');
    if (!target) return;
    target.innerHTML = '<p class="muted">正在读取…</p>';
    try {
      const result = await api(`/api/quotas${force ? '?refresh=1' : ''}`);
      const q = result.quotas || {};
      const deepseek = q.deepseek || {};
      const codex = q.codex || {};
      const openai = q.openai || {};
      const qwen = q.qwen || {};
      const p5 = codex.ok ? Math.max(0, 100 - Number(codex.primaryUsed || 0)) : null;
      const pw = codex.ok ? Math.max(0, 100 - Number(codex.secondaryUsed || 0)) : null;
      const manualOpenai = (settings.providers || []).filter((provider) => provider.kind === 'openai').flatMap((provider) => (provider.models || []).map((model) => ({ provider, model }))).find((item) => typeof item.model.balanceUsd === 'number');
      const openaiLabel = openai.ok ? `$${Number(openai.creditUsd || 0).toFixed(2)}` : manualOpenai ? `$${Number(manualOpenai.model.balanceUsd || 0).toFixed(2)}` : '—';
      target.innerHTML = `<div class="quota-card"><div class="quota-top"><b>DeepSeek 余额</b><span>${deepseek.ok ? esc(deepseek.currency || '') : '不可用'}</span></div><div class="quota-value">${deepseek.ok ? esc(String(Number(deepseek.total || 0).toFixed(2))) : '—'}</div><small>${deepseek.ok ? '可用' : esc(deepseek.error || '未配置')}</small></div><div class="quota-card"><div class="quota-top"><b>OpenAI 余额</b><span>API</span></div><div class="quota-value">${esc(openaiLabel)}</div><small>${openai.ok ? 'credit grants' : manualOpenai ? '手动余额' : esc(openai.error || '需手动')}</small></div><div class="quota-card"><div class="quota-top"><b>Qwen 额度</b><span>API</span></div><div class="quota-value">${qwen.ok ? esc(String(Number(qwen.remaining || 0).toFixed(2))) : '—'}</div><small>${qwen.ok ? '剩余' : esc(qwen.error || '需手动')}</small></div><div class="quota-card"><div class="quota-top"><b>Codex 5 小时</b><span>${codex.ok ? esc(codex.plan || '') : '不可用'}</span></div><div class="quota-value">${p5 === null ? '—' : p5.toFixed(0) + '%'}</div><small>${codex.ok ? '剩余' : esc(codex.error || '未登录')}</small></div><div class="quota-card"><div class="quota-top"><b>Codex 每周</b><span>${codex.ok ? esc(codex.plan || '') : '不可用'}</span></div><div class="quota-value">${pw === null ? '—' : pw.toFixed(0) + '%'}</div><small>${codex.ok ? '剩余' : esc(codex.error || '未登录')}</small></div>`;
      $('#quotaStatus').textContent = q.ok ? '已更新' : '部分不可用';
    } catch (error) { target.innerHTML = `<p class="muted">读取失败：${esc(error.message)}</p>`; }
  }
  function fillManualQuota() {
    const providers = settings.providers || [];
    const p = $('#manualQuotaProvider');
    if (!p) return;
    const current = p.value;
    p.innerHTML = providers.map((provider) => `<option value="${esc(provider.id)}">${esc(provider.name || provider.kind)}</option>`).join('');
    if (current && providers.some((provider) => provider.id === current)) p.value = current;
    const provider = providers.find((item) => item.id === p.value) || providers[0];
    const m = $('#manualQuotaModel');
    if (m) m.innerHTML = (provider?.models || []).filter((model) => model.enabled).map((model) => `<option value="${esc(model.id)}">${esc(model.modelId)}</option>`).join('');
  }
  $('#manualQuotaProvider')?.addEventListener('change', fillManualQuota);
  $('#saveManualQuota')?.addEventListener('click', async () => {
    const providerId = $('#manualQuotaProvider')?.value;
    const modelId = $('#manualQuotaModel')?.value;
    if (!providerId || !modelId) return;
    const rawBalance = $('#manualQuotaBalance').value.trim();
    const rawLimit = $('#manualQuotaLimit').value.trim();
    const body = {};
    if (rawBalance !== '') { body.balanceUsd = Number(rawBalance); body.balanceCurrency = $('#manualQuotaCurrency')?.value || 'USD'; }
    if (rawLimit !== '') body.quotaUsd = Number(rawLimit);
    try {
      await api(`/api/settings/providers/${encodeURIComponent(providerId)}/models/${encodeURIComponent(modelId)}/balance`, { method: 'POST', body: JSON.stringify(body) });
      $('#manualQuotaStatus').textContent = '已保存';
      await load();
      await renderQuota(true);
    } catch (error) { $('#manualQuotaStatus').textContent = '失败：' + error.message; }
  });
  fillManualQuota();
  $('#refreshQuota').addEventListener('click', () => renderQuota(true));
  renderQuota();
  try {
    const billing = await api('/api/settings/billing');
    if (billing.openaiConfigured) $('#openaiAdminKeyStatus').textContent = '已保存 Admin Key，正在查询余额…';
    else $('#openaiAdminKeyStatus').textContent = '未配置 Admin Key';
    if (billing.aliyunConfigured) $('#aliyunBillingStatus').textContent = '已保存阿里云只读 AccessKey';
    else $('#aliyunBillingStatus').textContent = '未配置阿里云 AccessKey';
    if (billing.volcengineConfigured) $('#volcBillingStatus').textContent = '已保存火山引擎只读 AccessKey';
    else $('#volcBillingStatus').textContent = '未配置火山引擎 AccessKey';
    if (billing.volcFreeQuotaTokens) $('#volcFreeQuotaTokens').value = String(billing.volcFreeQuotaTokens);
  } catch { /* optional */ }
  $('#saveVolcFreeQuota').addEventListener('click', async () => {
    const total = Number($('#volcFreeQuotaTokens').value);
    if (!Number.isFinite(total) || total <= 0) { $('#volcFreeQuotaStatus').textContent = '请输入正数 token 总量'; return; }
    try {
      await api('/api/settings/billing/volc-quota', { method: 'POST', body: JSON.stringify({ freeQuotaTokens: total }) });
      $('#volcFreeQuotaStatus').textContent = '已保存，正在计算剩余';
      await load();
      await renderQuota(true);
      $('#volcFreeQuotaStatus').textContent = '已显示免费剩余 token';
    } catch (error) { $('#volcFreeQuotaStatus').textContent = '失败：' + error.message; }
  });
  $('#saveVolcBilling').addEventListener('click', async () => {
    const id = $('#volcAccessKeyId').value.trim();
    const secret = $('#volcSecretKey').value.trim();
    if (!id || !secret) { $('#volcBillingStatus').textContent = '请填写 AccessKey ID 和 Secret'; return; }
    try {
      await api('/api/settings/billing/volcengine', { method: 'POST', body: JSON.stringify({ accessKeyId: id, secretKey: secret }) });
      $('#volcSecretKey').value = '';
      $('#volcBillingStatus').textContent = '已加密保存，正在查询火山余额…';
      await load();
      await renderQuota(true);
      $('#volcBillingStatus').textContent = '已保存并刷新余额';
    } catch (error) { $('#volcBillingStatus').textContent = '失败：' + error.message; }
  });
  $('#saveAliyunBilling').addEventListener('click', async () => {
    const id = $('#aliyunAccessKeyId').value.trim();
    const secret = $('#aliyunAccessKeySecret').value.trim();
    if (!id || !secret) { $('#aliyunBillingStatus').textContent = '请填写 AccessKey ID 和 Secret'; return; }
    try {
      await api('/api/settings/billing/aliyun', { method: 'POST', body: JSON.stringify({ accessKeyId: id, accessKeySecret: secret }) });
      $('#aliyunAccessKeySecret').value = '';
      $('#aliyunBillingStatus').textContent = '已加密保存，正在查询阿里云余额…';
      await load();
      await renderQuota(true);
      $('#aliyunBillingStatus').textContent = '已保存并刷新余额';
    } catch (error) { $('#aliyunBillingStatus').textContent = '失败：' + error.message; }
  });
  $('#saveOpenAiAdminKey').addEventListener('click', async () => {
    const key = $('#openaiAdminKey').value.trim();
    if (!key) { $('#openaiAdminKeyStatus').textContent = '请输入 Admin Key'; return; }
    try {
      await api('/api/settings/billing/openai', { method: 'POST', body: JSON.stringify({ adminKey: key }) });
      $('#openaiAdminKey').value = '';
      $('#openaiAdminKeyStatus').textContent = '已加密保存，正在验证余额…';
      await load();
      await renderQuota(true);
      $('#openaiAdminKeyStatus').textContent = '已保存并刷新余额';
    } catch (error) { $('#openaiAdminKeyStatus').textContent = '失败：' + error.message; }
  });
  let leadershipProject = null;
  try {
    const projects = await api('/api/projects?size=50&includeArchived=1');
    leadershipProject = (projects.items || []).find((item) => item.projectType === 'leadership-software') || null;
    if (leadershipProject) {
      const detail = await api(`/api/projects/${encodeURIComponent(leadershipProject.id)}`);
      $('#leadershipRoot').value = detail.project?.rootPath || '';
    }
  } catch { /* optional section */ }
  $('#browseLeadershipRoot').addEventListener('click', async () => {
    try { const folder = await window.mdcDesktop?.chooseFolder?.(); if (folder) $('#leadershipRoot').value = folder; }
    catch (error) { $('#leadershipRootStatus').textContent = '选择失败：' + error.message; }
  });
  $('#saveLeadershipRoot').addEventListener('click', async () => {
    if (!leadershipProject) { $('#leadershipRootStatus').textContent = '领导群尚未创建'; return; }
    try {
      await api(`/api/projects/${encodeURIComponent(leadershipProject.id)}`, { method: 'PATCH', body: JSON.stringify({ rootPath: $('#leadershipRoot').value.trim() }) });
      $('#leadershipRootStatus').textContent = '已保存；之后领导群任务在该源码仓库创建候选分支';
    } catch (error) { $('#leadershipRootStatus').textContent = '失败：' + error.message; }
  });
  $('#saveResearch').addEventListener('click', async () => {
    try {
      await api('/api/settings', { method: 'PATCH', body: JSON.stringify({ research: { enabled: $('#researchEnabled').checked, maxResults: Number($('#researchMaxResults').value) || 5, fetchPages: Number($('#researchFetchPages').value) || 0 } }) });
      await load();
      $('#researchStatus').textContent = '已保存；研究类问题会自动检索';
    } catch (error) { $('#researchStatus').textContent = '保存失败：' + error.message; }
  });
  $('#saveExecutorPreference').addEventListener('click', async () => {
    try {
      await api('/api/settings', { method: 'PATCH', body: JSON.stringify({ executorPreference: $('#executorPreference').value }) });
      await load();
      $('#executorPreferenceStatus').textContent = '已保存；后续分配立即生效';
    } catch (error) { $('#executorPreferenceStatus').textContent = '保存失败：' + error.message; }
  });
  $('#closeBtn').addEventListener('click', () => { window.location.href = '/group-chat.html'; });
  document.addEventListener('click', (event) => {
    const link = event.target.closest('[data-provider-link]');
    if (!link) return;
    event.preventDefault();
    if (window.mdcDesktop?.openExternal) window.mdcDesktop.openExternal(link.dataset.providerLink);
    else window.open(link.dataset.providerLink, '_blank', 'noopener');
  }, true);
}

boot().catch((error) => { toast('设置加载失败：' + error.message); });
