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
  return '';
}

function providerOptions(selected) {
  return (settings.providers || []).map((provider) => `<option value="${esc(provider.id)}" ${provider.id === selected ? 'selected' : ''}>${esc(provider.name || provider.kind)} (${esc(provider.kind)})</option>`).join('');
}

function renderProviders() {
  const rows = (settings.providers || []).map((provider) => {
    const connection = settings.providerConnections?.[provider.kind] || {};
    const verified = provider.verification?.status === 'verified' || connection.verification === 'model_call';
    const state = verified ? 'connected' : (connection.state || 'not_configured');
    const labels = { connected: '已连接', price_blocked: '待验证', auth_failed: '认证失败', not_configured: '未连接' };
    const models = (provider.models || []).filter((model) => model.enabled).map((model) => model.modelId).join(' / ');
    return `<div class="provider"><img src="${esc(logo(provider.name || provider.kind))}" alt=""><div class="grow"><b>${esc(provider.name || provider.kind)}</b><small>${esc(models || '没有启用模型')} · ${esc(provider.keyHint || '未配置 Key')}</small></div><span class="state ${state === 'connected' ? '' : 'off'}">${labels[state] || state}</span></div>`;
  }).join('');
  $('#providerList').innerHTML = rows || '<p class="muted">尚未配置服务商。</p>';
  if ($('#providerSelect')) {
    const current = $('#providerSelect').value;
    $('#providerSelect').innerHTML = providerOptions(current);
    const first = (settings.providers || [])[0];
    if (!current && first) $('#baseUrl').value = first.baseUrl || '';
  }
}

function showProviderForm() {
  $('#adminForm').innerHTML = `<div class="grid" style="background:#fbfdfb;border:1px solid #e3eee7;border-radius:8px;padding:9px"><label>服务商类型<select id="newKind"><option value="deepseek">DeepSeek</option><option value="openai">OpenAI</option><option value="qwen">Qwen</option><option value="claude">Anthropic / Claude</option><option value="doubao">豆包</option><option value="custom">OpenAI 兼容 / 自定义</option></select></label><label>显示名称<input id="newName" placeholder="例如 我的千问"></label><label class="full">Base URL（可选）<input id="newBase" placeholder="https://..."></label><label class="full">API Key（只提交后端）<input id="newKey" type="password" autocomplete="new-password"></label><div class="full row"><button class="primary" id="createProvider" type="button">创建服务商</button><span id="formStatus" class="status"></span></div></div>`;
  $('#createProvider').addEventListener('click', async () => {
    const body = { kind: $('#newKind').value, name: $('#newName').value.trim(), baseUrl: $('#newBase').value.trim() || undefined, apiKey: $('#newKey').value || undefined };
    if (!body.name) { $('#formStatus').textContent = '请填写显示名称'; return; }
    try {
      await api('/api/settings/providers', { method: 'POST', body: JSON.stringify(body) });
      await load();
      showModelForm();
      toast('服务商已创建');
    } catch (error) { $('#formStatus').textContent = '失败：' + error.message; }
  });
}

function showModelForm() {
  $('#adminForm').innerHTML = `<div class="grid" style="background:#fbfdfb;border:1px solid #e3eee7;border-radius:8px;padding:9px"><label>服务商<select id="modelProvider">${providerOptions((settings.providers || [])[0]?.id)}</select></label><label>模型 ID<input id="modelId" placeholder="例如 qwen-max"></label><label>显示名称<input id="modelName" placeholder="可选"></label><label>上下文长度<input id="modelContext" type="number" placeholder="64000"></label><div class="full row"><button class="primary" id="createModel" type="button">添加模型</button><span id="formStatus" class="status"></span></div></div>`;
  $('#createModel').addEventListener('click', async () => {
    const providerId = $('#modelProvider').value;
    const modelId = $('#modelId').value.trim();
    if (!modelId) { $('#formStatus').textContent = '模型 ID 必填'; return; }
    try {
      await api(`/api/settings/providers/${encodeURIComponent(providerId)}/models`, { method: 'POST', body: JSON.stringify({ modelId, name: $('#modelName').value.trim() || modelId, contextLimit: Number($('#modelContext').value) || undefined }) });
      await load();
      toast('模型已添加');
    } catch (error) { $('#formStatus').textContent = '失败：' + error.message; }
  });
}

function modelsFor(providerId) {
  const provider = (settings.providers || []).find((item) => item.id === providerId);
  return (provider?.models || []).map((model) => `<option value="${esc(model.id)}">${esc(model.modelId)}</option>`).join('');
}

function showPriceForm() {
  const first = (settings.providers || [])[0];
  $('#adminForm').innerHTML = `<div class="grid" style="background:#fbfdfb;border:1px solid #e3eee7;border-radius:8px;padding:9px"><label>服务商<select id="priceProvider">${providerOptions(first?.id)}</select></label><label>模型<select id="priceModel">${modelsFor(first?.id)}</select></label><label>输入单价 USD / 1M<input id="inputPrice" type="number" step="0.000001" placeholder="0.345"></label><label>输出单价 USD / 1M<input id="outputPrice" type="number" step="0.000001" placeholder="1.377"></label><label>缓存输入单价（可选）<input id="cachedPrice" type="number" step="0.000001"></label><label>币种<select id="priceCurrency"><option value="USD">USD</option><option value="CNY">CNY</option></select></label><label class="full">官方价格来源 https://...<input id="priceSource" placeholder="https://www.alibabacloud.com/help/zh/model-studio/qwen-max"></label><label>生效日期<input id="priceEffective" type="date"></label><label>非 USD 换算率<input id="priceFx" type="number" step="0.000001"></label><div class="full row"><button class="primary" id="savePrice" type="button">保存价格</button><span id="formStatus" class="status"></span></div></div>`;
  $('#priceEffective').value = new Date().toISOString().slice(0, 10);
  $('#priceProvider').addEventListener('change', () => { $('#priceModel').innerHTML = modelsFor($('#priceProvider').value); });
  $('#savePrice').addEventListener('click', async () => {
    const body = {
      inputPerMillion: Number($('#inputPrice').value), outputPerMillion: Number($('#outputPrice').value),
      cachedInputPerMillion: Number($('#cachedPrice').value) || undefined,
      currency: $('#priceCurrency').value, usdPerCurrencyUnit: Number($('#priceFx').value) || undefined,
      source: $('#priceSource').value.trim(), effectiveAt: new Date($('#priceEffective').value || Date.now()).toISOString(),
    };
    try {
      await api(`/api/settings/providers/${encodeURIComponent($('#priceProvider').value)}/models/${encodeURIComponent($('#priceModel').value)}/price`, { method: 'PUT', body: JSON.stringify(body) });
      toast('价格已保存');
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
    } catch (error) { $('#apiStatus').textContent = '失败：' + error.message; }
  });
  $('#showProvider').addEventListener('click', showProviderForm);
  $('#showModel').addEventListener('click', showModelForm);
  $('#showPrice')?.addEventListener('click', showPriceForm);
  $('#saveRoles').addEventListener('click', saveRoles);
  $('#saveBudget')?.addEventListener('click', saveBudget);
  $('#saveRule').addEventListener('click', saveRule);
  $('#closeBtn').addEventListener('click', () => window.close());
}

boot().catch((error) => { toast('设置加载失败：' + error.message); });
