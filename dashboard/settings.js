'use strict';

/* UI-05 settings, provider/model registry, dynamic agents and onboarding. */
(() => {
  const root = document.getElementById('settingsCenter');
  if (!root) return;
  const shell = document.querySelector('.app');
  if (shell && root.parentElement !== shell) shell.appendChild(root);
  const $ = (selector) => root.querySelector(selector);
  const $$ = (selector) => [...root.querySelectorAll(selector)];
  const $d = (selector) => document.querySelector(selector);
  const $$d = (selector) => [...document.querySelectorAll(selector)];
  const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
  const time = (value) => value ? new Date(value).toLocaleString('zh-CN', { hour12: false }) : '—';
  const permissionLabels = { 'project.read': '项目读取', 'file.read': '文件读取', 'file.write': '文件修改', git: 'Git 操作', terminal: '终端执行', network: '外部网络', 'task.create': '任务创建', 'task.integrate': '任务集成' };
  const lifecycleLabels = { DRAFT: '草稿', VALIDATING: '测试中', READY: '可启用', ENABLED: '已启用', DISABLED: '已停用' };
  let data;
  let editingAgent = null;
  let editingProvider = null;
  let editingModelProvider = '';
  const pendingConnections = new Set();
  let onboardingStep = 0;
  let onboardingBusy = false;

  async function request(path, options = {}) {
    const fetchImpl = typeof authFetch === 'function' ? authFetch : fetch;
    const response = await fetchImpl(path, { ...options, cache: 'no-store' });
    const body = await response.json().catch(() => ({}));
    if (response.status === 401) throw new Error(window.studioLocale.phrase(
      '本地软件会话认证失败（401）。此次操作未获授权，请重新打开软件。', 'The local session is unauthorized (401). Reopen Studio and try again.'));
    if (!response.ok) throw new Error(body.error || `${path} ${response.status}`);
    return body;
  }
  function notice(text, error = false) {
    const element = $('#stNotice'); element.hidden = false; element.textContent = text; element.toggleAttribute('data-error', error);
    setTimeout(() => { element.hidden = true; }, 4200);
  }
  function badge(text, kind = '') { return `<span class="st-pill ${esc(kind)}">${esc(text)}</span>`; }
  function providerModels(provider) { return provider.models || []; }

  function renderProviders() {
    const providers = data.providers || [];
    const status = window.studioProviderStatus;
    $('#stProviders').innerHTML = providers.length ? providers.map((provider) => `
      <article class="st-provider" data-provider-kind="${esc(provider.kind)}">
        <div class="st-provider-top"><b>${esc(provider.name)}</b>${badge(provider.enabled ? '启用' : '停用')}${badge(provider.kind)}<span class="st-pill" data-connection="${esc(pendingConnections.has(provider.id) ? 'connecting' : provider.connection?.state)}">${esc(status.label(pendingConnections.has(provider.id) ? { state: 'connecting' } : provider.connection))}</span></div>
        <p>${esc(status.detail(provider.connection))}</p>
        ${provider.storageUnreadable ? '<p class="st-hint">Windows 安全存储读取失败</p>' : ''}
        <p>${providerModels(provider).length} 个模型 · ${esc(provider.baseUrl || '官方默认地址')}</p>
        <div class="st-actions"><button data-st-provider-edit="${esc(provider.id)}">编辑</button><button data-st-provider-test="${esc(provider.id)}" ${pendingConnections.has(provider.id) ? 'disabled' : ''}>验证模型</button><button data-st-model-add="${esc(provider.id)}">添加模型</button><button data-st-provider-delete="${esc(provider.id)}">删除</button></div>
      </article>`).join('') : '<div class="st-empty">还没有 Provider</div>';
    const filter = $('#stModelProvider');
    const current = filter.value;
    filter.innerHTML = '<option value="">全部 Provider</option>' + providers.map((provider) => `<option value="${esc(provider.id)}">${esc(provider.name)}</option>`).join('');
    filter.value = current;
    renderModels();
  }

  function renderModels() {
    const providerId = $('#stModelProvider').value;
    const models = (data.models || []).filter((model) => !providerId || model.providerId === providerId);
    $('#stModels').innerHTML = models.length ? models.map((model) => `<div class="st-model-row"><div><b>${esc(model.name)}</b><br><span>${esc(model.providerName)}</span></div><span>${esc(model.modelId)}${model.pricingApplicable && !model.price ? '<br>价格未配置' : ''}</span><span>${esc((model.roles || []).join(' / '))}</span><div class="st-quick"><button data-st-model-default="${esc(model.providerId)}:${esc(model.id)}">${model.default ? '默认模型' : '设为默认'}</button>${model.pricingApplicable ? `<button data-st-model-price="${esc(model.providerId)}:${esc(model.id)}">价格</button>` : ''}<button data-st-model-toggle="${esc(model.providerId)}:${esc(model.id)}">${model.enabled ? '停用' : '启用'}</button><button data-st-model-delete="${esc(model.providerId)}:${esc(model.id)}">删除</button></div></div>`).join('') : '<div class="st-empty">暂无模型</div>';
  }

  function renderAgents() {
    const agents = data.agents || [];
    $('#stAgents').innerHTML = agents.length ? agents.map((agent) => {
      const provider = (data.providers || []).find((item) => item.id === agent.providerId);
      const model = (data.models || []).find((item) => item.id === agent.modelId);
      const state = agent.lifecycle === 'ENABLED' ? 'ok' : agent.lifecycle === 'DISABLED' ? 'warn' : agent.lifecycle === 'READY' ? 'ok' : '';
      return `<article class="st-agent">
        <div class="st-agent-head"><div class="st-agent-icon">${esc((agent.name || 'A').slice(0, 2))}</div><div><h3>${esc(agent.name)}</h3><p class="st-agent-role">${esc(agent.role)} · v${esc(agent.version)}</p></div><div style="margin-left:auto">${badge(lifecycleLabels[agent.lifecycle] || agent.lifecycle, state)}</div></div>
        <p class="st-agent-desc">${esc(agent.description || '未填写职责')}</p>
        <div class="st-agent-meta">${badge(provider?.name || 'Provider 缺失')}${badge(model?.name || agent.modelId)}${(agent.capabilities || []).slice(0, 3).map((cap) => badge(cap)).join('')}${badge(`$${agent.budgetUsd}`)}</div>
        <div class="st-agent-actions"><button data-st-agent-edit="${esc(agent.id)}">编辑</button><button data-st-agent-clone="${esc(agent.id)}">复制</button><button data-st-agent-test="${esc(agent.id)}">测试</button>${agent.lifecycle === 'ENABLED' ? `<button data-st-agent-disable="${esc(agent.id)}">停用</button>` : `<button data-st-agent-enable="${esc(agent.id)}">启用</button>`}<button data-st-agent-delete="${esc(agent.id)}">删除</button></div>
        ${agent.lifecycle === 'ENABLED' && agent.test?.passed ? `<div class="st-agent-test">运行时权限已强制执行 · ${esc((agent.permissions || []).length)} 项权限</div>` : ''}
        ${agent.test ? `<div class="st-agent-test">${agent.test.passed ? '测试通过' : '测试未通过'} · ${esc(time(agent.test.testedAt))}<br>${agent.test.checks?.map((check) => `${check.passed ? '✓' : '✕'} ${esc(check.name)}`).join(' · ')}</div>` : ''}
      </article>`;
    }).join('') : '<div class="st-empty">还没有 Agent。添加一个专业智能体，系统会在符合条件时自动选择它。</div>';
    populateAgentProviders();
    const audits = (data.permissionAudits || []).filter((audit) => !audit.allowed).slice(-10).reverse();
    $('#stPermissionAudits').innerHTML = audits.length ? audits.map((audit) => `<div class="st-model-row"><div><b>${esc(audit.operation)}</b><br><span>${esc(audit.reason)}</span></div><span>${esc(audit.rule)}</span><span>${esc(audit.agentProfileId)}</span><span>${esc(time(audit.at))}</span></div>`).join('') : '<p class="st-hint">暂无权限拒绝记录。</p>';
  }

  function renderRuntime() {
    const settings = data.settings || {};
    $('#stModeState').innerHTML = badge(settings.defaultMode === 'manual' ? '人工协作' : '自动开发', 'ok');
    $$('.st-mode').forEach((button) => button.classList.toggle('active', button.dataset.stMode === (settings.defaultMode || 'auto')));
    const manualAgent = $('#stManualAgent');
    const eligible = data.eligible || [];
    manualAgent.innerHTML = '<option value="">使用自动选择</option>' + eligible.map((agent) => `<option value="${esc(agent.id)}">${esc(agent.name)} · ${esc(agent.role)}</option>`).join('');
    manualAgent.value = settings.manualAgentId || '';
    const budget = data.budget || {};
    const report = data.usage || {};
    const providerCosts = budget.providerCosts || {};
    const agentCosts = budget.agentCosts || {};
    let usageCost = Number(report.totalCostUsd ?? report.costUsd ?? report.total?.costUsd ?? 0);
    if (!usageCost) usageCost = Object.values(providerCosts).reduce((sum, value) => sum + Number(value || 0), 0);
    const cfg = budget.config || {};
    const remaining = Number(budget.remainingDailyUsd ?? Math.max(0, Number(cfg.dailyCostUsd || 0) - Number(budget.spentTodayUsd || 0)));
    $('#stBudget').innerHTML = `<div class="st-metric"><b>$${esc(cfg.maxCostPerTask ?? '—')}</b><span>单任务预算</span></div><div class="st-metric"><b>$${esc(cfg.dailyCostUsd ?? '—')}</b><span>每日预算</span></div><div class="st-metric"><b>$${esc(Number(budget.spentTodayUsd ?? 0).toFixed(2))}</b><span>今日已消耗</span></div><div class="st-metric"><b>$${remaining.toFixed(2)}</b><span>今日剩余</span></div><div class="st-metric"><b>${esc(budget.callsToday ?? 0)}</b><span>今日调用</span></div><div class="st-metric"><b>$${usageCost.toFixed(2)}</b><span>账本总消耗</span></div>`;
    $('#stBudgetProviders').innerHTML = Object.keys(providerCosts).length ? Object.entries(providerCosts).map(([name, cost]) => badge(`${name} · $${Number(cost).toFixed(2)}`)).join('') : '<div class="st-empty">暂无 Provider 消耗</div>';
    $('#stBudgetAgents').innerHTML = Object.keys(agentCosts).length ? Object.entries(agentCosts).map(([id, cost]) => {
      const agent = (data.agents || []).find((item) => item.id === id);
      return badge(`${agent?.name || id} · $${Number(cost).toFixed(2)}`);
    }).join('') : '<div class="st-empty">暂无 Agent 消耗</div>';
    const warning = budget.warnings?.warning === true || budget.canStart?.allowed === false;
    const alert = $('#stBudgetAlert');
    alert.hidden = !warning;
    alert.textContent = warning ? `预算提醒：今日已使用 ${budget.warnings?.percent ?? 0}%${budget.canStart?.reason ? `；${budget.canStart.reason}` : ''}` : '';
    const history = data.budgetHistory || [];
    $('#stBudgetHistory').innerHTML = history.length ? history.slice().reverse().map((entry) => `<div class="st-budget-row"><div><b>$${esc(entry.before.maxCostPerTask)} → $${esc(entry.after.maxCostPerTask)}</b><br>${esc(entry.reason)}</div><span>每日 $${esc(entry.before.dailyCostUsd)} → $${esc(entry.after.dailyCostUsd)}</span><span>${esc(entry.actor)}</span><span>${esc(time(entry.at))}</span></div>`).join('') : '<p class="st-hint">暂无预算变更记录。</p>';
    const recent = data.recentUsage || [];
    $('#stBudgetUsage').innerHTML = recent.length ? recent.slice(0, 12).map((entry) => `<div class="st-budget-row"><div><b>${esc(entry.provider)} / ${esc(entry.model || '—')}</b><br>${esc(entry.purpose || entry.taskId || '')}</div><span>$${Number(entry.costUsd || 0).toFixed(4)}</span><span>${esc(entry.calls || 1)} calls</span><span>${esc(time(entry.createdAt))}</span></div>`).join('') : '<p class="st-hint">暂无费用记录。</p>';
    $('#stBudgetTask').value = cfg.maxCostPerTask ?? 2;
    $('#stBudgetDaily').value = cfg.dailyCostUsd ?? 5;
    $('#stBudgetOldTask').textContent = `$${cfg.maxCostPerTask ?? '—'}`;
    $('#stBudgetOldDaily').textContent = `$${cfg.dailyCostUsd ?? '—'}`;
    const permissions = new Set();
    for (const agent of data.agents || []) for (const permission of agent.permissions || []) permissions.add(permission);
    $('#stPermissions').innerHTML = [...permissions].length ? [...permissions].map((permission) => badge(permissionLabels[permission] || permission)).join('') : '<div class="st-empty">暂无权限配置</div>';
    const context = data.context || {};
    const threshold = context.thresholds || {};
    const maxTokens = (context.tasks || []).reduce((max, task) => Math.max(max, task.tokens || 0), 0);
    $('#stContext').innerHTML = `<div class="st-metric"><b>${esc(threshold.warning ?? 65)}%</b><span>提前预警</span></div><div class="st-metric"><b>${esc(threshold.continuation ?? 70)}%</b><span>续接准备</span></div><div class="st-metric"><b>${esc(threshold.hardStop ?? 75)}%</b><span>安全阻断</span></div><div class="st-metric"><b>${esc(context.tasks?.length || 0)}</b><span>关联任务</span></div><div class="st-metric"><b>${esc(context.checkpoints?.length || 0)}</b><span>Checkpoint</span></div><div class="st-metric"><b>${esc(maxTokens)}</b><span>最大已记录 Token</span></div>`;
  }

  function renderSoftware() {
    const settings = data.settings || {};
    if (settings.theme === 'dark' || settings.theme === 'light') document.body.dataset.theme = settings.theme;
    $('#stTheme').value = settings.theme || 'system';
    $('#stLanguage').value = document.documentElement.lang;
    $('#stProjectDir').value = settings.defaultProjectDir || '';
    $('#stLogDir').value = settings.logDir || '';
    $('#stLaunch').checked = Boolean(settings.launchAtStartup);
    const version = `v${data.version || '0.1.0'}`;
    $('#stVersion').textContent = version;
    const studioVersion = document.getElementById('studioVersion');
    if (studioVersion) studioVersion.textContent = `${version} · LOCAL`;
    $('#stOnboardingState').innerHTML = `<p class="st-hint">当前状态：${esc(settings.onboarding?.status || 'not_started')} · 第 ${Number(settings.onboarding?.step || 0) + 1} / 8 步</p>`;
  }

  function renderAll() {
    renderProviders(); renderAgents(); renderRuntime(); renderSoftware();
  }

  async function refresh() {
    try {
      data = await request('/api/settings');
      renderAll();
      window.dispatchEvent(new Event('studio:provider-settings'));
      if (['not_started', 'in_progress'].includes(data.settings?.onboarding?.status)) openOnboarding(Number(data.settings.onboarding.step || 0));
    } catch (error) { notice(`设置加载失败：${error.message}`, true); }
  }

  function populateAgentProviders() {
    const select = $('#stAgentProvider');
    const current = select.value;
    select.innerHTML = (data.providers || []).map((provider) => `<option value="${esc(provider.id)}">${esc(provider.name)}</option>`).join('');
    if (current) select.value = current;
    populateAgentModels();
  }
  function populateAgentModels() {
    const providerId = $('#stAgentProvider').value;
    const select = $('#stAgentModel');
    const current = select.value;
    const provider = (data.providers || []).find((item) => item.id === providerId);
    select.innerHTML = (provider?.models || []).map((model) => `<option value="${esc(model.id)}">${esc(model.name)} (${esc(model.modelId)})</option>`).join('');
    if (current) select.value = current;
  }

  function updateProviderKeyField() {
    const noKey = ['codex', 'scripted'].includes($('#stProviderKind').value);
    const field = $('#stProviderKey');
    field.closest('label').hidden = noKey;
    field.disabled = noKey;
    $('#stProviderKeyHint')?.toggleAttribute('hidden', noKey);
    if (noKey) field.value = '';
  }
  $('#stProviderKind').addEventListener('change', updateProviderKeyField);

  function openProvider(provider) {
    editingProvider = provider || null;
    $('#stProviderName').value = provider?.name || '';
    $('#stProviderKind').value = provider?.kind || 'deepseek';
    $('#stProviderKind').disabled = Boolean(provider);
    $('#stProviderUrl').value = provider?.baseUrl || '';
    $('#stProviderKey').value = '';
    updateProviderKeyField();
    $('[data-st-close="stProviderDialog"]').closest('form').querySelector('h3').textContent = provider ? '编辑 Provider' : '添加 Provider';
    $('#stProviderDialog').showModal();
  }

  function openAgent(agent) {
    const dialog = $('#stAgentDialog');
    if (dialog.open) dialog.close();
    editingAgent = agent || null;
    $('#stAgentDialogTitle').textContent = agent ? '编辑 AI 智能体' : '添加 AI 智能体';
    $('#stAgentName').value = agent?.name || '';
    $('#stAgentRole').value = agent?.role || 'worker';
    $('#stAgentDesc').value = agent?.description || '';
    $('#stAgentCaps').value = (agent?.capabilities || []).join(', ');
    $('#stAgentPrompt').value = agent?.systemPrompt || '';
    $('#stAgentBudget').value = agent?.budgetUsd ?? 2;
    $('#stAgentTimeout').value = agent?.timeoutMs ?? 120000;
    $('#stAgentConcurrency').value = agent?.concurrency ?? 1;
    $('#stAgentAuto').checked = agent ? agent.autoJoin !== false : true;
    populateAgentProviders();
    if (agent) { $('#stAgentProvider').value = agent.providerId; populateAgentModels(); $('#stAgentModel').value = agent.modelId; }
    const permissions = new Set(agent?.permissions || ['project.read', 'file.read']);
    $$('#stAgentForm .st-perms input').forEach((input) => { input.checked = permissions.has(input.value); });
    // Non-modal on purpose: a stuck native modal was making the whole settings
    // page inert after repeated agent edits.
    if (typeof dialog.show === 'function') dialog.show(); else dialog.showModal();
    // Native dialogs do not reliably restore focus after repeated opens.
    // Put the caret in the first field every time, including the third+ agent.
    setTimeout(() => {
      const name = $('#stAgentName');
      name.focus();
      if (typeof name.select === 'function') name.select();
    }, 0);
  }

  function openModel(providerId) {
    editingModelProvider = providerId;
    $('#stModelName').value = ''; $('#stModelId').value = ''; $('#stModelRoles').value = 'planner,worker,reviewer,fixer,tester,integrator'; $('#stModelContext').value = '64000'; $('#stModelDefault').checked = false;
    $('#stModelDialog').showModal();
  }

  async function saveSettings(patch) { data = { ...data, settings: (await request('/api/settings', { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify(patch) })).settings }; }

  async function runOnboardingStep(step) {
    onboardingStep = Math.max(0, Math.min(7, step));
    const stepData = onboardingSteps[onboardingStep];
    $d('#stOnboardingStep').textContent = `STEP ${onboardingStep + 1} / 8`;
    $d('#stOnboardingArt').textContent = String(onboardingStep + 1).padStart(2, '0');
    $d('#stOnboardingTitle').textContent = stepData.title;
    $d('#stOnboardingBody').textContent = stepData.body;
    $d('#stOnboardingExtra').innerHTML = stepData.extra || '';
    $d('#stOnboardingProgress').innerHTML = onboardingSteps.map((_, index) => `<i class="${index <= onboardingStep ? 'done' : ''}"></i>`).join('');
    $d('#stOnboardingBack').disabled = onboardingStep === 0;
    $d('#stOnboardingNext').textContent = onboardingStep === 7 ? '完成并进入首页' : '继续';
    $$d('#stOnboardingExtra [data-st-mode]').forEach((button) => button.addEventListener('click', async () => {
      await saveSettings({ defaultMode: button.dataset.stMode });
      $$d('#stOnboardingExtra [data-st-mode]').forEach((item) => item.classList.toggle('active', item === button));
    }));
    const state = { status: 'in_progress', step: onboardingStep, completedSteps: Array.from({ length: onboardingStep }, (_, i) => i), updatedAt: new Date().toISOString() };
    await saveSettings({ onboarding: state });
  }

  function openOnboarding(step = 0) {
    $d('#stOnboarding').hidden = false;
    runOnboardingStep(step).catch((error) => notice(error.message, true));
  }
  function closeOnboarding() { $d('#stOnboarding').hidden = true; }

  const onboardingSteps = [
    { title: '欢迎使用 Multi-AI Studio', body: '你不需要写代码。先认识你的 AI 开发团队：规划、开发、审查、修复、测试和集成。' },
    { title: '配置 AI Provider', body: 'Provider 是模型服务商（DeepSeek、OpenAI、Qwen、Claude、豆包、OpenAI 兼容/自定义 API、Codex CLI）。可以稍后配置真实 Key；Scripted 演示不需要 Key。', extra: '<p class="st-hint">提示：API Key 使用 Windows DPAPI 加密，不会明文保存或返回前端。</p>' },
    { title: '选择默认模型', body: '每个 Provider 可以有多个模型。默认模型用于新任务；Agent 可以指定自己的模型。' },
    { title: '选择开发模式', body: '自动开发适合放手让 AI 完成；人工协作让你选择 Agent、暂停任务并批准高风险操作。', extra: '<div class="st-mode-grid"><button type="button" class="st-mode" data-st-mode="auto"><b>自动开发</b><span>AI 自动分工</span></button><button type="button" class="st-mode" data-st-mode="manual"><b>人工协作</b><span>由你掌控</span></button></div>' },
    { title: '设置预算和安全权限', body: '单任务和每日预算由后端强制；文件修改、终端和网络权限遵循最小权限，高风险动作继续人工审批。' },
    { title: '创建第一个项目', body: '回到首页选择一个项目目录。旧项目、旧任务和旧 Agent 会继续兼容，不需要迁移。' },
    { title: '运行 Scripted 演示', body: '不需要真实 API Key。演示只使用 Scripted Provider，不会调用付费模型。', extra: '<button type="button" class="st-btn st-btn-primary" data-st-demo>运行 Scripted 演示</button><span id="stDemoState" class="st-hint">尚未运行</span>' },
    { title: '准备好了', body: '你可以随时在设置中重新打开引导、管理模型和添加专业 Agent。现在开始第一个项目吧。' },
  ];

  root.addEventListener('click', async (event) => {
    const target = event.target.closest('button');
    if (!target) return;
    if (target.dataset.stView) { $$('.st-tabs button').forEach((button) => button.classList.toggle('active', button.dataset.stView === target.dataset.stView)); $$('[data-st-panel]').forEach((panel) => { panel.hidden = panel.dataset.stPanel !== target.dataset.stView; }); return; }
    if (target.hasAttribute('data-st-budget-edit')) { $('#stBudgetDialog').showModal(); return; }
    if (target.hasAttribute('data-st-budget-reset')) {
      if (!window.confirm('恢复默认预算？当前自定义值会被覆盖，并写入变更记录。')) return;
      try { await request('/api/settings/budget/reset', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ reason: '从设置页恢复默认预算', actor: 'user' }) }); await refresh(); notice('预算已恢复默认值'); } catch (error) { notice(error.message, true); }
      return;
    }
    if (target.dataset.stAction === 'add-provider') { openProvider(null); return; }
    if (target.dataset.stAction === 'add-agent') { openAgent(null); return; }
    if (target.dataset.stAction === 'replay-onboarding') { await saveSettings({ onboarding: { status: 'in_progress', step: 0, completedSteps: [], updatedAt: new Date().toISOString() } }); openOnboarding(0); return; }
    if (target.hasAttribute('data-st-demo')) {
      const state = $d('#stDemoState');
      try {
        state.textContent = '正在启动 Scripted 演示…';
        await request('/api/demo', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ provider: 'scripted' }) });
        for (let i = 0; i < 60; i += 1) {
          await new Promise((resolve) => setTimeout(resolve, 500));
          const publicState = await request('/api/state');
          if (publicState.latestDemo) { state.textContent = `演示完成：${publicState.latestDemo.demoId}`; return; }
        }
        state.textContent = '演示已启动；可在首页查看结果';
      } catch (error) { state.textContent = `演示失败：${error.message}`; }
      return;
    }
    if (target.dataset.stProviderEdit) { openProvider((data.providers || []).find((provider) => provider.id === target.dataset.stProviderEdit)); return; }
    if (target.dataset.stProviderTest) {
      const id = target.dataset.stProviderTest;
      pendingConnections.add(id);
      renderProviders();
      try {
        const { result } = await request(`/api/settings/providers/${encodeURIComponent(id)}/test`, { method: 'POST' });
        await refresh();
        const message = window.studioProviderStatus.label(result.connection);
        if (!result.ok) {
          const detail = [
            result.httpStatus ? `HTTP ${result.httpStatus}` : '',
            result.error || result.reason || '',
          ].filter(Boolean).join(' · ');
          notice(message + (detail ? ' · ' + detail : ''), true);
          return;
        }
        if (result.storage === 'unreadable') notice(message + ' · ' + window.studioLocale.phrase(
          'Windows 安全存储读取失败', 'Could not read the Windows credential'), true);
        else if (result.storage === 'readable' && result.paidCall) {
          const cost = result.usage?.costUsd;
          notice(message + (typeof cost === 'number' ? ' · 费用 USD ' + cost.toPrecision(6) : ' · 费用未知'));
        }
        else if (result.storage === 'readable') notice(message + ' · ' + window.studioLocale.phrase(
          'Windows 安全存储已确认可读', 'Windows credential is readable'));
        else notice(message);
      } catch (error) { notice(error.message, true); }
      finally { pendingConnections.delete(id); renderProviders(); }
      return;
    }
    if (target.dataset.stProviderDelete) { if (!window.confirm('删除 Provider？已配置的密钥会一并丢失。')) return; try { await request(`/api/settings/providers/${encodeURIComponent(target.dataset.stProviderDelete)}`, { method: 'DELETE' }); await refresh(); notice('Provider 已删除'); } catch (error) { notice(error.message, true); } return; }
    if (target.dataset.stModelPrice) {
      const [providerId, modelId] = target.dataset.stModelPrice.split(':');
      const model = (data.models || []).find((item) => item.providerId === providerId && item.id === modelId);
      if (!model) return;
      const form = $('#stPriceForm');
      const price = model.price || {};
      form.dataset.providerId = providerId;
      form.dataset.modelId = modelId;
      $('#stPriceTitle').textContent = model.modelId + ' · 模型价格';
      form.elements.input.value = price.inputPerMillion ?? price.inputPerMillionUsd ?? '';
      form.elements.output.value = price.outputPerMillion ?? price.outputPerMillionUsd ?? '';
      form.elements.cached.value = price.cachedInputPerMillion ?? price.cachedInputPerMillionUsd ?? '';
      form.elements.currency.value = price.currency || 'USD';
      form.elements.fx.value = price.usdPerCurrencyUnit ?? '';
      form.elements.source.value = price.source || '';
      form.elements.effectiveAt.value = (price.effectiveAt || '').slice(0, 10);
      $('#stPriceUpdated').textContent = price.updatedAt ? '更新于 ' + time(price.updatedAt) : '';
      $('#stPriceDialog').showModal();
      return;
    }
    if (target.dataset.stModelAdd) { openModel(target.dataset.stModelAdd); return; }
    if (target.dataset.stModelDefault) { const [providerId, modelId] = target.dataset.stModelDefault.split(':'); try { await request(`/api/settings/providers/${encodeURIComponent(providerId)}/models/${encodeURIComponent(modelId)}`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ default: true }) }); await refresh(); notice('默认模型已切换'); } catch (error) { notice(error.message, true); } return; }
    if (target.dataset.stModelToggle) { const [providerId, modelId] = target.dataset.stModelToggle.split(':'); const model = (data.models || []).find((item) => item.id === modelId); try { await request(`/api/settings/providers/${encodeURIComponent(providerId)}/models/${encodeURIComponent(modelId)}`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ enabled: !model?.enabled }) }); await refresh(); } catch (error) { notice(error.message, true); } return; }
    if (target.dataset.stModelDelete) { const [providerId, modelId] = target.dataset.stModelDelete.split(':'); try { await request(`/api/settings/providers/${encodeURIComponent(providerId)}/models/${encodeURIComponent(modelId)}`, { method: 'DELETE' }); await refresh(); } catch (error) { notice(error.message, true); } return; }
    if (target.dataset.stAgentEdit) { openAgent((data.agents || []).find((agent) => agent.id === target.dataset.stAgentEdit)); return; }
    if (target.dataset.stAgentClone) { try { await request(`/api/settings/agents/${encodeURIComponent(target.dataset.stAgentClone)}/clone`, { method: 'POST' }); await refresh(); notice('Agent 已复制为草稿'); } catch (error) { notice(error.message, true); } return; }
    if (target.dataset.stAgentTest) { try { target.disabled = true; const result = await request(`/api/settings/agents/${encodeURIComponent(target.dataset.stAgentTest)}/test`, { method: 'POST' }); await refresh(); notice(result.agent.test?.passed ? 'Agent 测试通过，可以启用' : `Agent 测试未通过：${result.agent.test?.message || ''}`, !result.agent.test?.passed); } catch (error) { notice(error.message, true); } return; }
    if (target.dataset.stAgentEnable) { try { await request(`/api/settings/agents/${encodeURIComponent(target.dataset.stAgentEnable)}/enable`, { method: 'POST' }); await refresh(); notice('Agent 已启用'); } catch (error) { notice(error.message, true); } return; }
    if (target.dataset.stAgentDisable) { try { await request(`/api/settings/agents/${encodeURIComponent(target.dataset.stAgentDisable)}/disable`, { method: 'POST' }); await refresh(); notice('Agent 已停用'); } catch (error) { notice(error.message, true); } return; }
    if (target.dataset.stAgentDelete) { if (!window.confirm('删除这个 Agent？')) return; try { await request(`/api/settings/agents/${encodeURIComponent(target.dataset.stAgentDelete)}`, { method: 'DELETE' }); await refresh(); } catch (error) { notice(error.message, true); } return; }
    if (target.dataset.stMode) { try { await saveSettings({ defaultMode: target.dataset.stMode }); renderRuntime(); notice(target.dataset.stMode === 'manual' ? '已切换为人工协作模式' : '已切换为自动开发模式'); } catch (error) { notice(error.message, true); } return; }
    if (target.dataset.stClose) { const dialog = document.getElementById(target.dataset.stClose); if (dialog?.open) dialog.close(); }
  });
  $('#stModelProvider').addEventListener('change', renderModels);
  $('#stBudgetForm').addEventListener('submit', async (event) => {
    event.preventDefault();
    try {
      const body = { maxCostPerTask: Number($('#stBudgetTask').value), dailyCostUsd: Number($('#stBudgetDaily').value), reason: $('#stBudgetReason').value.trim(), actor: 'user' };
      if (!body.reason) throw new Error('请填写预算修改原因');
      await request('/api/settings/budget', { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
      $('#stBudgetDialog').close(); event.target.reset(); await refresh(); notice('预算已保存并对后续调用生效');
    } catch (error) { notice(error.message, true); }
  });
  $('#stAgentProvider').addEventListener('change', populateAgentModels);
  $('#stManualAgent').addEventListener('change', async () => {
    try { await saveSettings({ manualAgentId: $('#stManualAgent').value }); notice('人工协作首选 Agent 已保存'); } catch (error) { notice(error.message, true); }
  });

  $('#stProviderForm').addEventListener('submit', async (event) => {
    event.preventDefault();
    try {
      const body = { kind: $('#stProviderKind').value, name: $('#stProviderName').value.trim(), baseUrl: $('#stProviderUrl').value.trim(), apiKey: $('#stProviderKey').value || undefined };
      if (editingProvider) await request(`/api/settings/providers/${encodeURIComponent(editingProvider.id)}`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
      else await request('/api/settings/providers', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
      $('#stProviderDialog').close(); editingProvider = null; await refresh(); notice('Provider 已保存'); $('#stProviderForm').reset(); $('#stProviderKind').disabled = false;
    } catch (error) { notice(error.message, true); }
  });
  $('#stPriceForm').addEventListener('submit', async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const fields = form.elements;
    const body = {
      inputPerMillion: fields.input.valueAsNumber,
      outputPerMillion: fields.output.valueAsNumber,
      cachedInputPerMillion: fields.cached.value ? fields.cached.valueAsNumber : undefined,
      currency: fields.currency.value,
      usdPerCurrencyUnit: fields.fx.value ? fields.fx.valueAsNumber : undefined,
      source: fields.source.value,
      effectiveAt: fields.effectiveAt.value,
    };
    try {
      const route = '/api/settings/providers/' + encodeURIComponent(form.dataset.providerId) +
        '/models/' + encodeURIComponent(form.dataset.modelId) + '/price';
      await request(route, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
      $('#stPriceDialog').close();
      await refresh();
      notice('模型价格已保存');
    } catch (error) { notice(error.message, true); }
  });
  $('#stModelForm').addEventListener('submit', async (event) => {
    event.preventDefault();
    try {
      await request(`/api/settings/providers/${encodeURIComponent(editingModelProvider)}/models`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: $('#stModelName').value.trim(), modelId: $('#stModelId').value.trim(), roles: $('#stModelRoles').value.split(',').map((value) => value.trim()).filter(Boolean), contextLimit: Number($('#stModelContext').value || 64000), default: $('#stModelDefault').checked }) });
      $('#stModelDialog').close(); await refresh(); notice('模型已添加');
    } catch (error) { notice(error.message, true); }
  });
  $('#stAgentDialog').addEventListener('close', () => { editingAgent = null; });
  $('#stAgentForm').addEventListener('submit', async (event) => {
    event.preventDefault();
    try {
      const permissions = $$('#stAgentForm .st-perms input:checked').map((input) => input.value);
      if (permissions.some((permission) => ['file.write', 'terminal', 'network', 'git'].includes(permission)) && !window.confirm('该 Agent 将获得文件修改/终端/网络/Git 高风险权限，确认继续？')) return;
      const body = { name: $('#stAgentName').value.trim(), role: $('#stAgentRole').value, description: $('#stAgentDesc').value.trim(), providerId: $('#stAgentProvider').value, modelId: $('#stAgentModel').value, capabilities: $('#stAgentCaps').value.split(',').map((value) => value.trim()).filter(Boolean), permissions, systemPrompt: $('#stAgentPrompt').value.trim(), budgetUsd: Number($('#stAgentBudget').value), timeoutMs: Number($('#stAgentTimeout').value), concurrency: Number($('#stAgentConcurrency').value), autoJoin: $('#stAgentAuto').checked };
      if (editingAgent) await request(`/api/settings/agents/${encodeURIComponent(editingAgent.id)}`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
      else await request('/api/settings/agents', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
      $('#stAgentDialog').close(); editingAgent = null; await refresh(); notice('Agent 已保存为草稿，请先测试再启用');
    } catch (error) { notice(error.message, true); }
  });
  $('#stSoftwareForm').addEventListener('submit', async (event) => {
    event.preventDefault();
    try { await saveSettings({ theme: $('#stTheme').value, language: $('#stLanguage').value, defaultProjectDir: $('#stProjectDir').value.trim(), logDir: $('#stLogDir').value.trim(), launchAtStartup: $('#stLaunch').checked }); window.studioLocale.setPreference($('#stLanguage').value); renderSoftware(); notice('软件设置已保存'); } catch (error) { notice(error.message, true); }
  });
  $('#stCheckUpdate').addEventListener('click', async () => {
    try { const result = await request('/api/settings/update-check'); const box = $('#stUpdateResult'); box.hidden = false; box.innerHTML = `<b>${result.available ? '发现新版本' : '已是最新检查结果'}</b><br>当前 v${esc(result.currentVersion)} · ${result.available ? `最新 v${esc(result.latestVersion)}` : '本地更新清单未配置新版本'}<br>${esc(result.note)}`; } catch (error) { notice(error.message, true); }
  });
  $d('#stOnboarding').addEventListener('click', async (event) => {
    const target = event.target.closest('[data-st-demo]');
    if (!target) return;
    const state = $d('#stDemoState');
    try {
      state.textContent = '正在启动 Scripted 演示…';
      await request('/api/demo', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ provider: 'scripted' }) });
      for (let i = 0; i < 60; i += 1) {
        await new Promise((resolve) => setTimeout(resolve, 500));
        const publicState = await request('/api/state');
        if (publicState.latestDemo) { state.textContent = `演示完成：${publicState.latestDemo.demoId}`; return; }
      }
      state.textContent = '演示已启动；可在首页查看结果';
    } catch (error) { state.textContent = `演示失败：${error.message}`; }
  });
  $d('#stOnboardingNext').addEventListener('click', async () => {
    if (onboardingBusy) return; onboardingBusy = true;
    try {
      if (onboardingStep >= 7) { await saveSettings({ onboarding: { status: 'completed', step: 7, completedSteps: [0, 1, 2, 3, 4, 5, 6, 7], updatedAt: new Date().toISOString() } }); closeOnboarding(); await refresh(); notice('新手引导已完成'); }
      else await runOnboardingStep(onboardingStep + 1);
    } catch (error) { notice(error.message, true); } finally { onboardingBusy = false; }
  });
  $d('#stOnboardingBack').addEventListener('click', () => runOnboardingStep(onboardingStep - 1).catch((error) => notice(error.message, true)));
  $d('#stOnboardingSkip').addEventListener('click', async () => { try { await saveSettings({ onboarding: { status: 'skipped', step: onboardingStep, completedSteps: Array.from({ length: onboardingStep }, (_, i) => i), updatedAt: new Date().toISOString() } }); closeOnboarding(); notice('已跳过，可随时在设置中继续'); } catch (error) { notice(error.message, true); } });

  function applyRoute() {
    const on = location.hash.startsWith('#settingsCenter');
    document.body.toggleAttribute('data-settings-page', on);
    if (on) {
      const requested = location.hash.slice(1).split('?')[1];
      if (['providers', 'agents', 'runtime', 'software', 'onboarding'].includes(requested)) {
        $$('.st-tabs button').forEach((button) => button.classList.toggle('active', button.dataset.stView === requested));
        $$('[data-st-panel]').forEach((panel) => { panel.hidden = panel.dataset.stPanel !== requested; });
      }
    }
  }
  window.addEventListener('hashchange', applyRoute);
  applyRoute();
  refresh();
})();
