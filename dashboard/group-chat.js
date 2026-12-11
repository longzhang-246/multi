/* Production adapter for the project group-chat dashboard.
 * Keeps the standalone page usable as a demo, but when launched inside the
 * desktop app it loads real projects/teams/conversations/progress from the
 * existing Supervisor API. No API key is read or stored by this file.
 */
(() => {
  'use strict';
  if (location.protocol === 'file:' || new URLSearchParams(location.search).has('demo')) return;
  const B = window.__chatBridge;
  if (!B) return;
  window.liveProjectPreview?.connect({ api, currentProject: () => B.groups.find(group => group.id === B.activeId) });
  const ROLES = [['plan', '方案制定', '方案', 'spark'], ['build', '代码实现', '开发', 'code'], ['review', '代码审查', '审查', 'check'], ['test', '测试验证', '测试', 'test'], ['deliver', '交付结果', '交付', 'send']];
  const COLORS = ['violet', 'blue', 'green', 'orange', 'red'];
  const ICONS = ['spark', 'code', 'check', 'test', 'send'];
  let settings = null;
  let refreshTimer = null;
  let busy = false;
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const ic = (name) => `<svg class="ic"><use href="#i-${name}"></use></svg>`;
  const fmt = (value) => {
    const date = new Date(value || 0);
    if (!Number.isFinite(date.getTime())) return '';
    return date.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' });
  };
  const fmtGroupTime = (value) => {
    const date = new Date(value || 0);
    if (!Number.isFinite(date.getTime())) return '';
    const now = new Date();
    const hm = date.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' });
    if (date.toDateString() === now.toDateString()) return hm;
    const yesterday = new Date(now);
    yesterday.setDate(now.getDate() - 1);
    if (date.toDateString() === yesterday.toDateString()) return '昨天 ' + hm;
    const mmdd = (date.getMonth() + 1) + '月' + date.getDate() + '日';
    if (date.getFullYear() === now.getFullYear()) return mmdd + ' ' + hm;
    return date.getFullYear() + '年' + mmdd;
  };
  const roleLabel = (member, key) => {
    if (member && member.roleLabel) return member.roleLabel;
    const role = ROLES.find((r) => r[0] === key);
    return role ? role[2] + ' Agent' : 'Agent';
  };

  async function api(path, options = {}) {
    let token = '';
    try { token = (await window.mdcAuth?.getToken?.()) || ''; } catch { /* no preload token */ }
    const headers = { ...(options.headers || {}) };
    if (token) headers['x-mdc-token'] = token;
    if (options.body && !headers['content-type']) headers['content-type'] = 'application/json';
    const response = await fetch(path, { ...options, cache: 'no-store', headers });
    let finalResponse = response;
    if (finalResponse.status === 401 && window.mdcAuth?.refreshToken) {
      try {
        const fresh = await window.mdcAuth.refreshToken();
        if (fresh) {
          headers['x-mdc-token'] = fresh;
          finalResponse = await fetch(path, { ...options, cache: 'no-store', headers });
        }
      } catch { /* keep original unauthorized response */ }
    }
    if (options.responseType === 'blob' && finalResponse.ok) return finalResponse.blob();
    let body = null;
    try { body = await finalResponse.json(); } catch { /* no body */ }
    if (!finalResponse.ok) {
      const detail = body?.error || body?.report?.blockedReason || body?.report?.error || body?.report?.summary || body?.message;
      throw new Error(detail || `HTTP ${finalResponse.status}`);
    }
    return body;
  }

  function overlay(message) {
    let node = document.getElementById('productionBoot');
    if (!node) {
      node = document.createElement('div');
      node.id = 'productionBoot';
      node.style.cssText = 'position:fixed;inset:0;z-index:9999;display:grid;place-items:center;background:#edf3ee;color:#28483a;font:13px "Segoe UI","Microsoft YaHei",sans-serif';
      node.innerHTML = `<div style="text-align:center;line-height:1.8"><div style="width:36px;height:36px;margin:0 auto 10px;border:2px solid #c7dfd2;border-top-color:#27745b;border-radius:50%;animation:spin 0.9s linear infinite"></div>${esc(message)}</div><style>@keyframes spin{to{transform:rotate(360deg)}}</style>`;
      document.body.appendChild(node);
    } else {
      const text = node.querySelector('div div');
      if (text) text.textContent = message;
    }
    return node;
  }
  function fail(message) {
    const node = overlay(message);
    const box = document.createElement('div');
    box.style.cssText = 'position:fixed;left:50%;top:50%;transform:translate(-50%,-50%);z-index:10000;background:#fff;border:1px solid #efd6ca;border-radius:14px;padding:22px 24px;max-width:560px;color:#6f4b37;box-shadow:0 22px 60px rgba(35,60,45,.2);font:13px/1.7 "Segoe UI","Microsoft YaHei",sans-serif';
    box.innerHTML = `<b style="color:#8a4d30;font-size:15px">项目群聊无法启动</b><p style="margin:8px 0 14px">${esc(message)}</p><p style="margin:0;color:#8b9d91;font-size:11px">请确认应用 Supervisor 正常；也可以打开经典控制台检查 API 和项目配置。</p><a href="/" style="display:inline-block;margin-top:12px;padding:6px 9px;background:#27745b;color:white;text-decoration:none;border-radius:6px;font-size:11px">打开经典控制台</a>`;
    document.body.appendChild(box);
    node.remove();
  }
  function hideOverlay() { document.getElementById('productionBoot')?.remove(); }

  function mapRole(projectRole) {
    const key = String(projectRole || '').toLowerCase();
    if (key === 'planner') return 'plan';
    if (key === 'worker' || key === 'developer') return 'build';
    if (key === 'reviewer') return 'review';
    if (key === 'integrator') return 'deliver';
    if (key === 'tester' || key === 'test') return 'test';
    if (key === 'fixer') return 'build';
    if (key === 'member' || key === 'unassigned') return 'build';
    return 'plan';
  }
  function providerClass(provider) {
    const value = String(provider || '').toLowerCase();
    if (value.includes('deepseek')) return 'brand-deepseek';
    if (value.includes('anthropic') || value.includes('claude')) return 'brand-anthropic';
    if (value.includes('qwen') || value.includes('通义')) return 'brand-qwen';
    if (value.includes('openai') || value.includes('gpt') || value.includes('codex')) return 'brand-openai';
    if (value.includes('doubao') || value.includes('豆包')) return 'brand-doubao';
    if (value.includes('workbuddy') || value.includes('混元') || value.includes('hunyuan') || value.includes('work buddy')) return 'brand-workbuddy';
    if (value.includes('kimi') || value.includes('moonshot')) return 'brand-kimi';
    return '';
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
  function openExternalUrl(url) {
    if (!url) return;
    try {
      if (window.mdcDesktop?.openExternal) { window.mdcDesktop.openExternal(url); return; }
    } catch { /* fallback */ }
    window.open(url, '_blank', 'noopener');
  }
  function attachProviderLinks(container) {
    if (!container) return;
    container.querySelectorAll('.provider').forEach((row, index) => {
      const provider = (settings.providers || [])[index];
      if (!provider || row.querySelector('[data-provider-link]')) return;
      const [url, label] = providerApiLink(provider);
      if (!url) return;
      row.insertAdjacentHTML('beforeend', `<a data-provider-link="${esc(url)}" href="${esc(url)}" target="_blank" rel="noopener" style="margin-left:4px;font-size:9px;color:#2d7456;text-decoration:none;border-bottom:1px dotted #9ec9b0;white-space:nowrap">${esc(label)} ↗</a>`);
    });
  }
  function providerLogo(provider) {
    const value = String(provider || '').toLowerCase();
    if (value.includes('deepseek')) return 'assets/providers/deepseek.svg';
    if (value.includes('anthropic') || value.includes('claude')) return 'assets/providers/anthropic.svg';
    if (value.includes('qwen') || value.includes('通义')) return 'assets/providers/qwen.svg';
    if (value.includes('openai') || value.includes('gpt') || value.includes('codex')) return 'assets/providers/openai.svg';
    if (value.includes('doubao') || value.includes('豆包')) return 'assets/providers/doubao.png';
    if (value.includes('workbuddy') || value.includes('work buddy') || value.includes('混元') || value.includes('hunyuan')) return 'assets/providers/workbuddy.svg';
    if (value.includes('kimi') || value.includes('moonshot')) return 'assets/providers/kimi.png';
    return '';
  }
  function modelFor(agent) {
    const provider = (settings.providers || []).find((p) => p.id === agent?.providerId);
    const model = provider?.models?.find((m) => m.id === agent?.modelId) || provider?.models?.find((m) => m.modelId === agent?.modelId) || provider?.models?.find((m) => m.enabled);
    return {
      provider: provider?.name || provider?.kind || '未配置',
      model: model?.modelId || model?.name || agent?.modelId || '未配置模型',
    };
  }
  function makeMember(agent, projectRole, index) {
    const meta = modelFor(agent);
    const key = mapRole(projectRole || agent.role);
    const pendingRole = String(projectRole || '').toLowerCase() === 'member' || String(projectRole || '').toLowerCase() === 'unassigned';
    return {
      id: agent.id,
      name: agent.name || `${key} Agent`,
      role: key,
      roleLabel: pendingRole ? '成员（待规划）' : `${(ROLES.find((r) => r[0] === key) || ROLES[0])[2]} Agent`,
      provider: meta.provider,
      model: meta.model,
      avatar: (function () {
        try {
          const p = (settings.providers || []).find((x) => x.id === agent.providerId);
          const nm = String((p && p.name) || '').toLowerCase();
          const kind = String((p && p.kind) || '').toLowerCase();
          let k = kind;
          if (nm.indexOf('kimi') >= 0) k = 'kimi';
          else if (nm.indexOf('workbuddy') >= 0) k = 'workbuddy';
          else if (nm.indexOf('混元') >= 0 || nm.indexOf('hunyuan') >= 0) k = 'workbuddy';
          else if (nm.indexOf('豆包') >= 0) k = 'doubao';
          else if (nm.indexOf('codex') >= 0) k = 'openai';
          const map = { deepseek: 'deepseek.svg', openai: 'openai.svg', qwen: 'qwen.svg', doubao: 'doubao.png', kimi: 'kimi.png', workbuddy: 'workbuddy.svg' };
          return map[k] ? 'assets/providers/' + map[k] : (agent.avatar || '');
        } catch (e) { return agent.avatar || ''; }
      })(),
      bio: agent.bio || '',
      logo: providerLogo(meta.provider),
      logoClass: providerClass(meta.provider),
      color: COLORS[index % COLORS.length],
      icon: ICONS[index % ICONS.length],
    };
  }
  function teamMembers(team) {
    const members = (team?.members || [])
      .filter((m) => m.enabled !== false)
      .sort((a, b) => Number(b.isLead) - Number(a.isLead) || b.priority - a.priority);
    const mapped = members
      .map((member, index) => ({ member, agent: (settings.agents || []).find((a) => a.id === member.agentId) }))
      .filter((entry) => entry.agent)
      .map((entry, index) => makeMember(entry.agent, entry.member.projectRole, index));
    // The existing default team has no dedicated tester. Reuse the reviewer
    // for the testing step, but label that reuse explicitly. This is not a new
    // fake Agent and it does not change history.
    if (!mapped.some((m) => m.role === 'test')) {
      const review = mapped.find((m) => m.role === 'review') || mapped.find((m) => m.role === 'build') || mapped[0];
      if (review) mapped.push({ ...review, id: `${review.id}-test-step`, role: 'test', roleLabel: '测试 Agent（复用审查）', synthetic: true });
    }
    if (!mapped.some((m) => m.role === 'deliver')) {
      const review = mapped.find((m) => m.role === 'review') || mapped[0];
      if (review) mapped.push({ ...review, id: `${review.id}-deliver-step`, role: 'deliver', roleLabel: '交付 Agent（复用审查）', synthetic: true });
    }
    return mapped;
  }
  function stepsForTask(task) {
    const base = ROLES.map((role, index) => ({ number: index + 1, key: role[0], label: role[1], status: 'todo', note: '等待上一步', items: [], count: 0 }));
    if (!task) return base;
    const mapping = { requirement: 1, planning: 1, branch: 2, development: 2, review: 3, testing: 4, completed: 5, delivery: 5, integrate: 5 };
    let current = mapping[String(task.stage || '').toLowerCase()] || (task.status === 'completed' ? 5 : task.status === 'blocked' ? 4 : 2);
    current = Math.max(1, Math.min(5, current));
    if (task.status === 'completed') current = 5;
    base.forEach((step) => {
      if (step.number < current) { step.status = 'done'; step.note = '已完成'; }
      else if (step.number === current) {
        step.status = 'current';
        step.note = task.status === 'blocked' ? '阻塞：' + (task.reason || '等待处理') : task.status === 'done' ? '已完成' : '进行中';
      }
    });
    return base;
  }
  function stepForTask(task) {
    if (!task) return 1;
    const stage = String(task.stage || '').toLowerCase();
    if (stage === 'requirement' || stage === 'planning') return 1;
    if (stage === 'review' || stage === 'reviewing') return 3;
    if (stage === 'testing' || stage === 'test') return 4;
    if (stage === 'completed' || stage === 'delivery' || stage === 'integrate') return 5;
    if (stage === 'branch' || stage === 'development') return 2;
    return task.role === 'planner' ? 1 : task.role === 'reviewer' ? 3 : task.role === 'tester' || task.role === 'fixer' ? 4 : task.role === 'integrator' ? 5 : 2;
  }
  function taskAssignee(task) {
    const agent = (settings.agents || []).find((item) => item.id === task.agentProfileId) ||
      (settings.agents || []).find((item) => item.id === task.agentId) ||
      (settings.agents || []).find((item) => item.name === task.agentName);
    const legacy = !agent && (!task.agentProfileId && !task.agentId || task.provider === 'scripted');
    if (legacy) return { name: '历史任务（未记录 Agent）', model: task.provider === 'scripted' ? '历史脚本执行' : (task.model || '未记录模型'), role: task.role || 'worker', legacy: true };
    const model = agent ? modelFor(agent) : { provider: task.provider || '', model: task.model || '' };
    return {
      name: agent?.name || task.agentName || (task.provider ? `${task.provider} Agent` : '未分配'),
      model: model.model || task.model || '未记录模型',
      role: agent?.role || task.role || 'worker',
      legacy: false,
    };
  }
  function taskStatus(raw) {
    const s = String(raw || '').toLowerCase();
    if (s === 'completed' || s === 'done') return 'done';
    if (s === 'blocked' || s === 'failed' || s === 'cancelled') return 'blocked';
    if (s === 'running' || s === 'review' || s === 'reviewing' || s === 'testing') return 'running';
    return 'queued';
  }
  function messageKind(message) {
    if (message.messageType === 'summary' || message.messageType === 'system_event') return 'sys';
    return message.senderAgentId ? 'agent' : 'user';
  }
  async function projectTaskDetails(projectId, progress) {
    const tasks = [];
    for (const row of (progress.tasks || [])) {
      let detail = null;
      try { detail = await api(`/api/tasks/${encodeURIComponent(row.taskId)}`); } catch { /* task may be pruned */ }
      const task = detail?.task;
      if (!task) continue;
      let changes = [];
      // Diff is intentionally not fetched during background refresh: each diff
      // can spawn git. Load it only from the task-detail action to avoid console
      // flash and unnecessary I/O.
      tasks.push({
        id: task.id,
        title: task.title,
        taskKey: task.taskKey,
        orchestrationId: task.orchestrationId,
        rawStatus: task.status,
        stageLabel: row.stageLabel,
        status: taskStatus(task.status),
        step: 1,
        percent: Math.max(0, Math.min(100, Number(row.percent || 0))),
        reason: task.blockedReason || task.lastError || '',
        next: task.blockedReason ? '检查阻塞原因后重试或恢复任务。' : '',
        note: '真实任务 · ' + (row.stageLabel || task.status),
        real: true,
        changes,
        tests: (detail.tests || []).map((test) => ({
          name: test.command || test.id,
          status: test.passed ? 'pass' : 'fail',
          duration: typeof test.durationMs === 'number' ? `${test.durationMs}ms` : '',
        })),
        stage: row.stage,
        role: task.role,
        agentProfileId: task.agentProfileId,
        provider: task.provider,
        model: task.model,
        assignee: taskAssignee(task),
        step: stepForTask({ ...task, stage: row.stage }),
        updatedAt: row.updatedAt || task.updatedAt,
        startedAt: task.startedAt || task.createdAt || '',
        createdAt: task.createdAt || '',
      });
    }
    const latest = tasks[tasks.length - 1];
    if (latest && !latest.changes.length) {
      try {
        const diff = await api(`/api/projects/${encodeURIComponent(projectId)}/diff?taskId=${encodeURIComponent(latest.id)}`);
        latest.changes = (diff.files || []).slice(0, 20).map((file) => ({
          file: file.path,
          adds: (file.diff || '').split('\n').filter((line) => line.startsWith('+') && !line.startsWith('+++')).length,
          dels: (file.diff || '').split('\n').filter((line) => line.startsWith('-') && !line.startsWith('---')).length,
          summary: file.status || 'changed',
        }));
      } catch { /* keep the card usable when diff is unavailable */ }
    }
    return tasks;
  }
  function handoffsFor(group, activity) {
    const list = [];
    for (const event of (activity.events || []).slice().reverse()) {
      const type = String(event.type || '');
      if (!/handoff|takeover|transfer/i.test(type)) continue;
      const data = event.data || {};
      const fromMember = group.members.find((m) => m.id === data.fromAgentId || m.id === data.from) || null;
      const toMember = group.members.find((m) => m.id === data.toAgentId || m.id === data.to) || null;
      if (!fromMember || !toMember) continue;
      list.push({
        id: 'evt_' + (event.seq || event.at || list.length),
        from: fromMember.id,
        to: toMember.id,
        fromModel: data.fromModel || data.model || '未记录',
        toModel: data.toModel || data.model || '未记录',
        at: fmt(event.at),
        note: data.reason || data.note || type.replaceAll('_', ' '),
        status: 'received',
        type,
      });
    }
    return list.slice(0, 20);
  }
  async function loadGroup(project) {
    const route = '/api/projects/' + encodeURIComponent(project.id);
    const conversationData = async () => {
      const result = await api(route + '/conversations');
      const conversation = result.conversations?.[0] || null;
      const messages = conversation
        ? (await api(route + '/conversations/' + encodeURIComponent(conversation.id) + '/messages?limit=200')).messages || []
        : [];
      return { conversation, messages };
    };
    const [detail, chat, progress, activity, usageSummary, usageRows] = await Promise.all([
      api(route),
      conversationData().catch(() => ({ conversation: null, messages: [] })),
      api(route + '/progress').catch(() => ({ tasks: [] })),
      api(route + '/activity?limit=120').catch(() => ({ events: [] })),
      api('/api/usage/summary').catch(() => ({ totalCostUsd: 0, byProject: {} })),
      api('/api/usage?limit=500').then(response => response.usage || []).catch(() => []),
    ]);
    const p = detail.project || project;
    const team = p.team || (settings.teams || [])[0] || { members: [] };
    const members = teamMembers(team);
    const { conversation, messages } = chat;
    const tasks = await projectTaskDetails(p.id, progress);
    const handoffs = handoffsFor({ members }, activity);
    const taskMap = Object.fromEntries(tasks.map((task) => [task.id, task]));
    const groupUsage = usageSummary.byProject?.[p.id] || { calls: 0, costUsd: 0 };
    const day = usageSummary.day || new Date().toLocaleDateString('en-CA');
    const groupAgentIds = new Set(members.map((member) => member.agentId));
    const usageByModel = new Map();
    for (const usage of usageRows) {
      const belongsToGroup = usage.projectId === p.id
        || (usage.taskId && taskMap[usage.taskId])
        || (usage.agentId && groupAgentIds.has(usage.agentId));
      if (!belongsToGroup) continue;
      const agent = (settings.agents || []).find((item) => item.id === usage.agentId);
      const provider = (settings.providers || []).find((item) => item.id === agent?.providerId)
        || (settings.providers || []).find((item) => item.kind === usage.provider);
      const providerName = provider?.name || usage.provider || '未知服务商';
      const modelName = usage.model || agent?.modelId || '未知模型';
      const providerText = `${providerName} ${provider?.kind || usage.provider || ''}`.toLowerCase();
      const modelText = String(modelName).toLowerCase();
      const unit = /workbuddy|work buddy/.test(providerText) || (/custom/.test(providerText) && /^(auto|glm|deepseek-v3)/.test(modelText))
        ? 'credits'
        : /kimi|moonshot|deepseek|qwen|doubao|豆包|通义/.test(providerText + ' ' + modelText)
          ? 'cny'
          : 'usd';
      const key = `${providerName}|${modelName}|${unit}`;
      const current = usageByModel.get(key) || { provider: providerName, model: modelName, unit, calls: 0, tokens: 0, costUsd: 0 };
      current.calls += Number(usage.calls || 1);
      current.tokens += Number(usage.totalTokens || 0);
      current.costUsd += Number(usage.costUsd || 0);
      usageByModel.set(key, current);
    }
    const usageStats = {
      groupTotal: groupUsage.costUsd || 0,
      groupCalls: groupUsage.calls || 0,
      modelsToday: [],
      modelsTotal: [],
      modelUsage: [...usageByModel.values()].sort((a, b) => b.calls - a.calls),
      globalTotal: usageSummary.totalCostUsd || 0,
      day,
    };
    const latestRunId = [...tasks].sort((a, b) => String(a.createdAt || '').localeCompare(String(b.createdAt || ''))).at(-1)?.orchestrationId;
    const activeOrchestrationId = ['draft', 'approved'].includes(progress.currentPlan?.status)
      ? undefined : (progress.currentPlan?.orchestrationId || latestRunId);
    const flowTasks = activeOrchestrationId ? tasks.filter((task) => task.orchestrationId === activeOrchestrationId) : tasks;
    const manualDelivery = Boolean(progress.currentPlan?.manualDelivery);
    const finished = progress.currentPlan?.status === 'completed' || manualDelivery;
    const open = flowTasks.find((task) => task.status === 'running') ||
      (!finished && flowTasks.find((task) => task.status === 'blocked')) || flowTasks[flowTasks.length - 1] || null;
    if (open) open.step = stepsForTask(open).find((step) => step.status === 'current')?.number || 5;
    const steps = stepsForTask(open);
    if (finished) for (const step of steps) {
      step.status = 'done';
      step.note = '已完成';
    }
    if (manualDelivery) for (const step of steps) {
      step.status = step.number === steps.length ? 'done' : 'archived';
      step.note = step.number === steps.length ? '人工验收通过' : '自动运行见任务明细';
    }
    for (const step of steps) {
      step.items = manualDelivery ? [] : flowTasks.filter((task) => task.step === step.number);
      step.count = step.items.length;
      step.currentItem = step.items.find((task) => task.id === open?.id)?.id || '';
    }
    const msgs = [];
    for (const message of messages) {
      const kind = messageKind(message);
      if (kind === 'sys') msgs.push({ id: message.id, kind: 'sys', text: message.content, at: fmt(message.createdAt) });
      else msgs.push({ id: message.id, kind, messageType: message.messageType, memberId: message.senderAgentId, text: message.content, attachment: message.attachment, quote: message.quote || null, at: fmt(message.createdAt) });
    }
    if (open) msgs.push({ id: 'taskcard_' + open.id, kind: 'task', taskId: open.id, at: fmt(open.updatedAt) });
    const taskEvents = [];
    const membersById = new Map(members.map((member) => [member.id, member]));
    for (const handoff of handoffs.slice().reverse()) {
      const from = membersById.get(handoff.from);
      const to = membersById.get(handoff.to);
      if (!from || !to) continue;
      taskEvents.push({
        id: 'event_handoff_' + handoff.id,
        kind: 'event',
        title: '工作交接',
        text: `${from.name} → ${to.name}：${handoff.note}`,
        at: handoff.at || '',
      });
    }
    flowTasks.forEach((task, index) => {
      const agent = task.agentName || task.assignee?.name || '未分配 Agent';
      const number = index + 1;
      if (task.status === 'running') {
        taskEvents.push({ id: 'event_task_start_' + task.id, kind: 'event', title: '开始执行', text: `${agent} 正在处理第 ${number} 项：${task.title}`, at: fmt(task.updatedAt) });
      } else if (task.status === 'done') {
        taskEvents.push({ id: 'event_task_done_' + task.id, kind: 'event', title: '任务完成', text: `${agent} 已完成第 ${number} 项：${task.title}`, at: fmt(task.updatedAt) });
      } else if (task.status === 'blocked') {
        taskEvents.push({ id: 'event_task_block_' + task.id, kind: 'event', title: '任务阻塞', text: `${agent} 的第 ${number} 项被阻塞：${task.reason || '等待处理'}`, at: fmt(task.updatedAt) });
      }
      if (task.role === 'reviewer' || task.status === 'running' && /review/i.test(task.title || '')) {
        taskEvents.push({ id: 'event_review_' + task.id, kind: 'event', title: '等待审查', text: `${agent} 正在审查第 ${number} 项：${task.title}`, at: fmt(task.updatedAt) });
      }
    });
    for (const event of taskEvents.slice(-10)) {
      if (!msgs.some((message) => message.id === event.id)) msgs.push(event);
    }
    const when = fmt(p.updatedAt || p.createdAt);
    return {
      id: p.id,
      projectId: p.id,
      conversationId: conversation?.id || '',
      attachmentDraft: attachmentDrafts.get(p.id),
      rootPath: p.rootPath || '',
      taskConcurrency: Number(p.taskConcurrency) || 2,
      teamId: team.id || p.teamId || '',
      teamMembers: (team.members || []).map((member) => ({ ...member })),
      chatSettings: p.chatSettings || {},
      name: p.name,
      project: p.name,
      leadership: p.projectType === 'leadership-software',
      suggestion: p.projectType === 'suggestion',
      when: when || '—',
      members,
      steps,
      planLocked: true,
      planTaskCount: flowTasks.length,
      workStarted: tasks.length > 0 || Boolean(open),
      currentTask: open?.id || '',
      tasks: taskMap,
      usageStats,
      handoffList: handoffs,
      currentHandoff: handoffs[0]?.id || '',
      messages: msgs,
      draft: B.groups?.find((g) => g.id === p.id)?.draft || '',
      reply: null,
      pendingPlan: ['draft', 'approved'].includes(progress.currentPlan?.status) ? progress.currentPlan : synthesizeV3Plan(p.v3Snapshot),
      activePlan: progress.currentPlan && !['draft', 'approved'].includes(progress.currentPlan.status) ? progress.currentPlan : null,
      planLoaded: Object.hasOwn(progress, 'currentPlan'),
      taskGoal: localStorage.getItem(`mdcTaskGoal:${p.id}`) || '',
      demo: false,
    };
  }
  const AGENT_LABELS = {
    'agent-planner': '大脑',
    'agent-local-planner': '大脑',
    'agent-ai-providerdeepseek': 'DeepSeek',
    'agent-local-dev': 'DeepSeek',
    'agent-ai-provideropenai': 'OpenAI/GPT',
    'agent-local-review': 'OpenAI/GPT',
    'agent-ai-providerqwen': 'Qwen',
    'agent-local-ui': 'Qwen',
    'agent-ai-provider5t9t2331mwvn2qww': '豆包',
    'agent-local-doubao': '豆包',
    'agent-ai-provideroc0whjcwmwvp2vdd': '腾讯混元',
    'agent-local-workbuddy': '腾讯混元',
    'agent-ai-providerdl1q110emwvvw3tu': 'Kimi',
    'agent-local-docs': 'Kimi',
    'agent_22a73refmxelaing': 'Codex',
    'agent-local-codex': 'Codex',
  };
  function agentLabel(id) {
    const key = String(id || '');
    if (AGENT_LABELS[key]) return AGENT_LABELS[key];
    const agent = (settings?.agents || []).find((item) => item.id === key);
    return agent ? agent.name : '';
  }

  // 没有 v1 方案时，用 3.0 的执行进度合成一个方案对象，供面板显示
  function synthesizeV3Plan(snapshot) {
    if (!snapshot || !Array.isArray(snapshot.tasks) || !snapshot.tasks.length) return null;
    const statusMap = { COMPLETED: 'done', RUNNING: 'running', READY: 'pending', PENDING: 'pending', FAILED: 'blocked' };
    return {
      id: 'v3-plan',
      goal: snapshot.goal || '本群方案',
      status: snapshot.planStatus === 'ACTIVE' ? 'executing' : String(snapshot.planStatus || '').toLowerCase(),
      synthetic: true,
      tasks: snapshot.tasks.map((task) => ({
        id: task.key,
        title: task.title,
        status: statusMap[task.status] || 'pending',
        agentName: task.agentName || agentLabel(task.agentId),
        agentId: task.agentId || '',
      })),
    };
  }
  function placeholderGroup() {
    return {
      id: 'empty-project', projectId: '', name: '还没有项目群', project: '新建项目', when: '—',
      members: ROLES.map((role, index) => ({
        id: 'unconfigured-' + role[0], name: '未配置 Agent', role: role[0], roleLabel: role[2] + ' Agent',
        provider: '未配置 Provider', model: '未配置模型', color: COLORS[index], icon: ICONS[index],
      })),
      steps: stepsForTask(null), currentTask: '', tasks: {}, usageStats: { groupTotal: 0, groupCalls: 0, modelsToday: [], globalTotal: 0 }, handoffList: [], currentHandoff: '',
      messages: [{ id: 'empty', kind: 'sys', text: '还没有项目。用左侧“建群”创建第一个项目群；API 状态可在左下角查看。', at: '' }],
      draft: '', reply: null, demo: false,
    };
  }
  async function retryMember(memberId) {
    const group = B.groups.find((item) => item.id === B.activeId);
    if (!group?.projectId) throw new Error('还没有项目群');
    let conversationId = group.conversationId;
    if (!conversationId) {
      const created = await api(`/api/projects/${encodeURIComponent(group.projectId)}/conversations`, { method: 'POST', body: JSON.stringify({ title: '项目协作' }) });
      conversationId = created.conversation?.id;
    }
    if (!conversationId) throw new Error('没有可用会话');
    await api(`/api/projects/${encodeURIComponent(group.projectId)}/members/${encodeURIComponent(memberId)}/retry`, {
      method: 'POST', body: JSON.stringify({ conversationId }),
    });
    await loadAll();
    B.render();
  }
  async function refreshMemberStatus() {
    const result = await api('/api/quotas');
    window.__mdcQuotaSnapshot = result.quotas || null;
    window.__mdcQuotaProviders = result.quotas?.providers || [];
    B.render();
  }
  B.retryMember = retryMember;
  B.refreshMemberStatus = refreshMemberStatus;
  async function regeneratePlan(goal) {
    const group = B.groups.find((item) => item.id === B.activeId);
    if (!group?.projectId) throw new Error('还没有项目群');
    const taskGoal = group.activePlan?.goal || group.pendingPlan?.goal || group.taskGoal
      || [...(group.messages || [])].reverse().find((message) => message.kind === 'user' && /(帮我|请你|制作|开发|实现|修复|生成|设计|分析|整理|输出|做一|完成)/.test(message.text || ''))?.text;
    if (!taskGoal) throw new Error('没有找到当前任务目标，请先发一条任务');
    const discussion = await api(`/api/projects/${encodeURIComponent(group.projectId)}/discuss`, {
      method: 'POST', body: JSON.stringify({ goal: String(taskGoal).slice(0, 4000) }),
    });
    group.conversationId = discussion.conversationId || group.conversationId;
    await loadAll();
    const pendingGroup = B.groups.find((item) => item.id === group.id);
    if (pendingGroup) {
      pendingGroup.pendingPlan = discussion.plan || null;
      pendingGroup.taskGoal = taskGoal;
    }
    localStorage.setItem(`mdcTaskGoal:${group.projectId}`, taskGoal);
    if (discussion.plan) localStorage.setItem(`mdcPendingPlan:${group.projectId}`, JSON.stringify(discussion.plan));
    B.render();
    B.toast(discussion.plan ? '新方案已发到群里，BOSS 确认后才会启动' : '方案已重新生成');
    setTimeout(maybeShowTaskConfirmation, 600);
  }
  B.regeneratePlan = regeneratePlan;
  async function continuePlan() {
    const group = B.groups.find((item) => item.id === B.activeId);
    if (!group?.projectId) throw new Error('还没有项目群');
    const result = await api(`/api/projects/${encodeURIComponent(group.projectId)}/plans/continue`, { method: 'POST', body: '{}' });
    if (result.completed) {
      B.toast('已恢复并自动交付：' + (result.delivered || []).map((item) => item.claim).join('、'));
      await loadAll();
      B.render();
      scheduleRefresh();
      return;
    }
    const plan = result.plan;
    if (!plan?.id) throw new Error('没有可继续的方案');
    const run = await api('/api/autonomous/run', { method: 'POST', body: JSON.stringify({ projectId: group.projectId, goal: plan.goal, planId: plan.id }) });
    group.activePlan = plan;
    group.pendingPlan = null;
    localStorage.setItem(`mdcActivePlan:${group.projectId}`, JSON.stringify(plan));
    localStorage.removeItem(`mdcPendingPlan:${group.projectId}`);
    if (run.report && run.report.ok === false) {
      const failed = Object.values(group.tasks || {})
        .filter((task) => ['blocked', 'failed'].includes(String(task.status || '').toLowerCase()))
        .map((task) => `${task.title}: ${task.reason || task.lastError || '未知原因'}`)
        .slice(0, 3);
      B.toast(failed.length ? '继续失败：' + failed.join('；') : '已继续，但执行失败：' + (run.report.blockedReason || '请查看实时监测'));
    } else {
      B.toast('已继续未完成任务');
    }
    await loadAll();
    B.render();
    scheduleRefresh();
  }
  B.continuePlan = continuePlan;
  async function clearProjectTasks() {
    const group = B.groups.find((item) => item.id === B.activeId);
    if (!group?.projectId) throw new Error('还没有项目群');
    const result = await api(`/api/projects/${encodeURIComponent(group.projectId)}/tasks`, { method: 'DELETE' });
    await loadAll();
    B.render();
    B.toast(`已清理 ${Number(result.removedTasks || 0)} 个任务`);
  }
  B.clearProjectTasks = clearProjectTasks;
  // attachTeams 提升到外层，供 loadAll / resolveLead 共用
async function attachTeams(settings) {
  if (settings && Array.isArray(settings.teams) && settings.teams.length) return settings;
  try {
    const data = await api('/api/settings/teams');
    if (settings && Array.isArray(data.teams)) settings.teams = data.teams;
  } catch (e) { /* 忽略 */ }
  return settings;
}
  window.attachTeams = attachTeams;
async function loadAll() {const [settingsResponse, projectsResponse] = await Promise.all([attachTeams(await api('/api/settings')), api('/api/projects?size=500')]);
    settings = {
      ...settingsResponse,
      ...(settingsResponse.settings || {}),
      providers: settingsResponse.providers || settingsResponse.settings?.providers || [],
      agents: settingsResponse.agents || settingsResponse.settings?.agents || [],
      providerConnections: settingsResponse.providerConnections || {},
    };
    window.__mdcSettings = settings;
    window.projectNavigation?.configure(settings.projectNavigation, navigation =>
      api('/api/settings/project-navigation', { method: 'PUT', body: JSON.stringify(navigation) })
    );
    const projects = projectsResponse.items || [];
    const previousGroups = new Map((B.groups || []).map((group) => [group.id, group]));
    const next = projects.map(project => {
      const previous = previousGroups.get(project.id);
      if (previous) return { ...previous, name: project.name, project: project.name, taskConcurrency: Number(project.taskConcurrency) || previous.taskConcurrency || 2, v3Snapshot: project.v3Snapshot, v3ProjectId: project.v3ProjectId };
      const team = (settings.teams || []).find(team => team.id === project.teamId);
      return {
        ...placeholderGroup(), id: project.id, projectId: project.id, name: project.name, project: project.name,
        taskConcurrency: Number(project.taskConcurrency) || 2,
        teamId: project.teamId, teamMembers: team?.members || [], members: teamMembers(team || { members: [] }),
        leadership: project.projectType === 'leadership-software', suggestion: project.projectType === 'suggestion',
        when: fmtGroupTime(project.updatedAt) || '—', messages: [], v3Snapshot: project.v3Snapshot, v3ProjectId: project.v3ProjectId,
      };
    });
    B.groups = next.length ? next.sort((a, b) => Number(Boolean(b.leadership)) - Number(Boolean(a.leadership))) : [placeholderGroup()];
    const mobileSelect = document.querySelector('#mobileGroupSelect');
    if (mobileSelect) {
      mobileSelect.innerHTML = B.groups.map((group) => `<option value="${esc(group.id)}">${esc(group.name)}</option>`).join('');
      mobileSelect.value = B.activeId;
    }
    const queueEntry = document.querySelector('#leadershipQueueEntry');
    if (queueEntry) queueEntry.style.display = B.groups.some((group) => group.suggestion || group.leadership) ? 'block' : 'none';
    B.apiConnected = Object.values(settings.providerConnections || {}).some((state) => state?.state === 'connected');
    const savedActive = localStorage.getItem('mdcActiveGroup');
    if (!B.groups.some((g) => g.id === B.activeId)) {
      B.activeId = savedActive && B.groups.some((g) => g.id === savedActive)
        ? savedActive
        : B.groups[0].id;
    }
    localStorage.setItem('mdcActiveGroup', B.activeId);
    if (mobileSelect) mobileSelect.value = B.activeId;
    B.render();
    updateConcurrencyLabel();
    await reloadActive();
    if (!window.__mdcQuotaSnapshot || Date.now() - Number(window.__mdcQuotaAt || 0) > 15000) {
      window.__mdcQuotaAt = Date.now();
      api('/api/quotas').then((result) => {
        window.__mdcQuotaSnapshot = result.quotas || null;
        B.render();
      }).catch(() => null);
    }
    applyRealLabels();
  }
  function applyRealLabels() {
    const strip = document.querySelector('.strip-left');
    if (strip) strip.innerHTML = '<span class="demo-pill" style="background:#e4f3e9;border-color:#cbe4d5;color:#1f654b"><i class="demo-dot"></i>真实项目</span><span>来自本机 Supervisor · 项目、任务和聊天会保留在现有数据中</span>';
    document.querySelectorAll('.demo-badge').forEach((node) => { node.textContent = 'LIVE'; node.style.background = '#e6f4eb'; node.style.borderColor = '#cce5d8'; node.style.color = '#27745b'; });
    const kicker = document.querySelector('.kicker'); if (kicker) kicker.textContent = '五步流程 · LIVE';
    const foot = document.querySelector('.insp-foot span'); if (foot) foot.textContent = '本地项目 · 真实事件';
    const apiText = document.querySelector('#apiEntryText');
    if (apiText) {
      const connections = Object.entries(settings?.providerConnections || {}).filter(([, v]) => v?.state === 'connected').map(([k]) => k);
      const connectedCount = (settings?.providers || []).filter((provider) => provider.enabled !== false && settings?.providerConnections?.[provider.kind]?.state === 'connected').length;
      apiText.textContent = B.apiConnected ? `${connectedCount} 个 Provider 已连接` : '未连接 · 发送任务前会拦截';
    }
    const apiDot = document.querySelector('#apiDot'); if (apiDot) apiDot.classList.toggle('off', !B.apiConnected);
  }
  function setApiLive() {
    B.apiConnected = Object.values(settings?.providerConnections || {}).some((state) => state?.state === 'connected');
    applyRealLabels();
  }
  async function openRealApi() {
    try {
      const fresh = await attachTeams(await api('/api/settings'));
      settings = {
        ...fresh,
        ...(fresh.settings || {}),
        providers: fresh.providers || fresh.settings?.providers || [],
        agents: fresh.agents || fresh.settings?.agents || [],
        providerConnections: fresh.providerConnections || {},
      };
    } catch { /* keep cached state if supervisor is briefly unavailable */ }
    const dialog = document.querySelector('#apiDialog');
    const providers = document.querySelector('#providers');
    const rows = (settings?.providers || []).map((provider) => {
      const connection = settings.providerConnections?.[provider.kind] || {};
      const state = provider.verification?.status === 'verified' || connection.verification === 'model_call'
        ? 'connected'
        : (connection.state || 'not_configured');
      const stateLabel = state === 'connected' ? '已连接' : state === 'auth_failed' ? '认证失败' : '待验证';
      const models = (provider.models || []).filter((m) => m.enabled).map((m) => m.modelId).join(' / ');
      const brand = providerLogo(provider.name || provider.kind);
      return `<div class="provider"><span class="p-mark" style="background:#fff;padding:4px">${brand ? `<img src="${esc(brand)}" alt="" style="width:100%;height:100%;object-fit:contain">` : esc((provider.name || provider.kind || '?').slice(0, 2).toUpperCase())}</span><div><b>${esc(provider.name || provider.kind)}</b><small>${esc(models || '没有启用模型')} · ${esc(provider.kind)}</small></div><span class="p-state ${state === 'connected' ? '' : 'off'}">${stateLabel}</span></div>`;
    }).join('');
    if (providers) { providers.innerHTML = rows || '<div class="empty" style="padding:8px">尚未配置 Provider。</div>'; attachProviderLinks(providers); }
    const demo = document.querySelector('.demo-control'); if (demo) demo.style.display = 'none';
    const title = document.querySelector('#apiTitle'); if (title) title.textContent = B.apiConnected ? 'API 已连接' : 'API 未连接';
    const summary = document.querySelector('#apiSummary'); if (summary) summary.textContent = B.apiConnected ? 'Provider 状态来自本机 Supervisor；密钥只保存在后端。' : '发送任务前会拦截；请先在 API 连接中配置 Provider。';
    const state = document.querySelector('#apiState'); if (state) { state.textContent = B.apiConnected ? '已连通' : '未连通'; state.className = 'state ' + (B.apiConnected ? '' : 'off'); }
    const note = document.querySelector('#apiDialog .note'); if (note) note.innerHTML = '密钥只交给后端，页面不保存、不回显。保存后可用受预算保护的小额度真实调用验证。';
    if (!document.querySelector('#apiConfig')) {
      const actions = document.querySelector('#apiDialog .dialog-actions');
      actions?.insertAdjacentHTML('beforebegin', `<div id="apiConfig" style="border-top:1px solid #e7efe9;margin-top:12px;padding-top:10px"><div style="font-size:11px;font-weight:750;color:#3f604e;margin-bottom:6px">添加或更新 Provider</div><div style="display:grid;grid-template-columns:1fr 1fr;gap:6px"><select id="apiProvider" class="field" style="margin:0"></select><input id="apiBaseUrl" class="field" style="margin:0" placeholder="Base URL（留空使用默认）"><input id="apiKey" class="field" type="password" autocomplete="new-password" placeholder="API Key（留空保持现有密钥）" style="grid-column:1 / -1"><div style="grid-column:1 / -1;display:flex;align-items:center;gap:6px"><button class="btn primary" id="apiSave" type="button" style="font-size:10px">保存并验证</button><span id="apiSaveStatus" style="font-size:9px;color:#82998a"></span></div></div></div>`);
      document.querySelector('#apiSave')?.addEventListener('click', saveProvider, true);
    }
    ensureAdminUi();
    const select = document.querySelector('#apiProvider');
    if (select) {
      const activeId = select.value;
      select.innerHTML = (settings?.providers || []).map((provider) => `<option value="${esc(provider.id)}">${esc(provider.name || provider.kind)} (${esc(provider.kind)})</option>`).join('');
      const current = (settings?.providers || []).find((provider) => provider.id === activeId) || (settings?.providers || []).find((provider) => provider.kind === 'deepseek') || (settings?.providers || [])[0];
      if (current) select.value = current.id;
      const url = document.querySelector('#apiBaseUrl');
      if (url) url.value = current?.baseUrl || '';
    }
    if (dialog && !dialog.open) dialog.showModal();
  }
  function ensureAdminUi() {
    if (document.querySelector('#apiAdmin')) return;
    const actions = document.querySelector('#apiDialog .dialog-actions');
    actions?.insertAdjacentHTML('beforebegin', `<div id="apiAdmin" style="border-top:1px solid #e7efe9;margin-top:10px;padding-top:9px"><div style="display:flex;gap:5px;flex-wrap:wrap"><button class="btn" id="addProviderBtn" type="button" style="font-size:9px">+ 新增服务商</button><button class="btn" id="addModelBtn" type="button" style="font-size:9px">+ 新增模型</button></div><div id="adminForm" style="margin-top:7px"></div></div>`);
    document.querySelector('#addProviderBtn')?.addEventListener('click', () => showProviderForm(), true);
    document.querySelector('#addModelBtn')?.addEventListener('click', () => showModelForm(), true);
  }
  function providerOptions(selected) {
    return (settings?.providers || []).map((provider) => `<option value="${esc(provider.id)}" ${provider.id === selected ? 'selected' : ''}>${esc(provider.name || provider.kind)}</option>`).join('');
  }
  function showProviderForm() {
    const panel = document.querySelector('#adminForm');
    if (!panel) return;
    panel.innerHTML = `<div style="background:#fbfdfb;border:1px solid #e3eee7;border-radius:8px;padding:8px"><div style="font-size:10px;font-weight:750;color:#42634f;margin-bottom:5px">新增服务商</div><div style="display:grid;grid-template-columns:1fr 1fr;gap:5px"><select id="adminKind" class="field" style="margin:0;font-size:9px"><option value="deepseek">DeepSeek</option><option value="openai">OpenAI</option><option value="qwen">Qwen</option><option value="claude">Anthropic / Claude</option><option value="doubao">豆包</option><option value="custom">OpenAI 兼容 / 自定义</option></select><input id="adminName" class="field" style="margin:0" placeholder="显示名称"><input id="adminBase" class="field" style="margin:0;grid-column:1 / -1" placeholder="Base URL（可选）"><input id="adminApiKey" class="field" type="password" style="margin:0;grid-column:1 / -1" placeholder="API Key（只交给后端）"><div style="grid-column:1 / -1;display:flex;align-items:center;gap:6px"><button class="btn primary" id="adminSaveProvider" type="button" style="font-size:9px">创建服务商</button><span id="adminStatus" style="font-size:9px;color:#82998a"></span></div></div></div>`;
    document.querySelector('#adminSaveProvider')?.addEventListener('click', async (event) => {
      event.preventDefault(); event.stopImmediatePropagation();
      const name = document.querySelector('#adminName').value.trim();
      const kind = document.querySelector('#adminKind').value;
      const baseUrl = document.querySelector('#adminBase').value.trim();
      const apiKey = document.querySelector('#adminApiKey').value;
      const status = document.querySelector('#adminStatus');
      if (!name) { if (status) status.textContent = '请填写显示名称'; return; }
      try {
        await api('/api/settings/providers', { method: 'POST', body: JSON.stringify({ name, kind, baseUrl: baseUrl || undefined, apiKey: apiKey || undefined }) });
        settings = await attachTeams(await api('/api/settings'));
        setApiLive();
        B.toast('服务商已新增；请继续新增模型并设置价格');
        openRealApi();
        showModelForm();
      } catch (error) { if (status) status.textContent = '失败：' + error.message; }
    }, true);
  }
  function showModelForm() {
    const panel = document.querySelector('#adminForm');
    if (!panel) return;
    const first = (settings?.providers || [])[0]?.id || '';
    panel.innerHTML = `<div style="background:#fbfdfb;border:1px solid #e3eee7;border-radius:8px;padding:8px"><div style="font-size:10px;font-weight:750;color:#42634f;margin-bottom:5px">新增模型</div><div style="display:grid;grid-template-columns:1fr 1fr;gap:5px"><select id="adminModelProvider" class="field" style="margin:0;font-size:9px">${providerOptions(first)}</select><input id="adminModelId" class="field" style="margin:0" placeholder="模型 ID，例如 deepseek-chat"><input id="adminModelName" class="field" style="margin:0" placeholder="显示名称（可选）"><input id="adminContext" class="field" style="margin:0" placeholder="上下文长度（可选）"><div style="grid-column:1 / -1;display:flex;align-items:center;gap:6px"><button class="btn primary" id="adminSaveModel" type="button" style="font-size:9px">添加模型</button><span id="adminStatus" style="font-size:9px;color:#82998a"></span></div></div></div>`;
    document.querySelector('#adminSaveModel')?.addEventListener('click', async (event) => {
      event.preventDefault(); event.stopImmediatePropagation();
      const providerId = document.querySelector('#adminModelProvider').value;
      const modelId = document.querySelector('#adminModelId').value.trim();
      const name = document.querySelector('#adminModelName').value.trim();
      const contextLimit = Number(document.querySelector('#adminContext').value || 0) || undefined;
      const status = document.querySelector('#adminStatus');
      if (!modelId) { if (status) status.textContent = '模型 ID 必填'; return; }
      try {
        await api(`/api/settings/providers/${encodeURIComponent(providerId)}/models`, { method: 'POST', body: JSON.stringify({ modelId, name: name || modelId, contextLimit }) });
        settings = await attachTeams(await api('/api/settings'));
        setApiLive();
        B.toast('模型已添加；现在可以设置价格');
        openRealApi();
        showPriceForm();
      } catch (error) { if (status) status.textContent = '失败：' + error.message; }
    }, true);
  }
  function showPriceForm() {
    const panel = document.querySelector('#adminForm');
    if (!panel) return;
    const providers = settings?.providers || [];
    const first = providers[0];
    const modelOptions = (providerId) => ((providers.find((provider) => provider.id === providerId)?.models) || []).map((model) => `<option value="${esc(model.id)}">${esc(model.modelId)}</option>`).join('');
    panel.innerHTML = `<div style="background:#fbfdfb;border:1px solid #e3eee7;border-radius:8px;padding:8px"><div style="font-size:10px;font-weight:750;color:#42634f;margin-bottom:5px">设置模型价格（USD / 百万 tokens）</div><div style="display:grid;grid-template-columns:1fr 1fr;gap:5px"><select id="adminPriceProvider" class="field" style="margin:0;font-size:9px">${providerOptions(first?.id)}</select><select id="adminPriceModel" class="field" style="margin:0;font-size:9px">${modelOptions(first?.id)}</select><input id="adminInputPrice" class="field" style="margin:0" type="number" step="0.000001" placeholder="输入单价 USD / 1M"><input id="adminOutputPrice" class="field" style="margin:0" type="number" step="0.000001" placeholder="输出单价 USD / 1M"><input id="adminCachedPrice" class="field" style="margin:0" type="number" step="0.000001" placeholder="缓存输入单价（可选）"><select id="adminCurrency" class="field" style="margin:0;font-size:9px"><option value="USD">USD</option><option value="CNY">CNY</option></select><input id="adminFx" class="field" style="margin:0" type="number" step="0.000001" placeholder="非 USD 时的 USD 换算率"><input id="adminPriceSource" class="field" style="margin:0" placeholder="官方价格来源 https://..."><input id="adminEffective" class="field" style="margin:0" type="date"><div style="grid-column:1 / -1;display:flex;align-items:center;gap:6px"><button class="btn primary" id="adminSavePrice" type="button" style="font-size:9px">保存价格</button><span id="adminStatus" style="font-size:9px;color:#82998a"></span></div></div></div>`;
    const providerSelect = document.querySelector('#adminPriceProvider');
    const modelSelect = document.querySelector('#adminPriceModel');
    providerSelect?.addEventListener('change', () => { if (modelSelect) modelSelect.innerHTML = modelOptions(providerSelect.value); });
    const date = document.querySelector('#adminEffective'); if (date) date.value = new Date().toISOString().slice(0, 10);
    document.querySelector('#adminSavePrice')?.addEventListener('click', async (event) => {
      event.preventDefault(); event.stopImmediatePropagation();
      const providerId = providerSelect?.value;
      const modelId = modelSelect?.value;
      const status = document.querySelector('#adminStatus');
      const body = {
        inputPerMillion: Number(document.querySelector('#adminInputPrice').value),
        outputPerMillion: Number(document.querySelector('#adminOutputPrice').value),
        cachedInputPerMillion: Number(document.querySelector('#adminCachedPrice').value) || undefined,
        currency: document.querySelector('#adminCurrency').value,
        usdPerCurrencyUnit: Number(document.querySelector('#adminFx').value) || undefined,
        source: document.querySelector('#adminPriceSource').value.trim(),
        effectiveAt: new Date(document.querySelector('#adminEffective').value || Date.now()).toISOString(),
      };
      try {
        await api(`/api/settings/providers/${encodeURIComponent(providerId)}/models/${encodeURIComponent(modelId)}/price`, { method: 'PUT', body: JSON.stringify(body) });
        B.toast('价格已保存');
        openRealApi();
      } catch (error) { if (status) status.textContent = '失败：' + error.message; }
    }, true);
  }
  function showBudgetForm() {
    const panel = document.querySelector('#adminForm');
    if (!panel) return;
    const config = settings?.budget?.config || {};
    panel.innerHTML = `<div style="background:#fbfdfb;border:1px solid #e3eee7;border-radius:8px;padding:8px"><div style="font-size:10px;font-weight:750;color:#42634f;margin-bottom:5px">费用限额（修改会写入预算审计）</div><div style="display:grid;grid-template-columns:1fr 1fr;gap:5px"><label style="font-size:9px;color:#688170">每日费用上限 USD<input id="budgetDaily" class="field" style="margin-top:3px" type="number" step="0.01" min="0.01" value="${esc(config.dailyCostUsd ?? 2)}"></label><label style="font-size:9px;color:#688170">单任务费用上限 USD<input id="budgetTask" class="field" style="margin-top:3px" type="number" step="0.01" min="0.01" value="${esc(config.maxCostPerTask ?? 1)}"></label><label style="font-size:9px;color:#688170">每日调用上限<input id="budgetDailyCalls" class="field" style="margin-top:3px" type="number" step="1" min="1" value="${esc(config.dailyCalls ?? 100)}"></label><label style="font-size:9px;color:#688170">单任务调用上限<input id="budgetTaskCalls" class="field" style="margin-top:3px" type="number" step="1" min="1" value="${esc(config.maxCallsPerTask ?? 20)}"></label><input id="budgetReason" class="field" style="margin:0;grid-column:1 / -1" placeholder="修改原因（必填，便于审计）"><div style="grid-column:1 / -1;display:flex;align-items:center;gap:6px"><button class="btn primary" id="budgetSave" type="button" style="font-size:9px">保存限额</button><span id="budgetStatus" style="font-size:9px;color:#82998a"></span></div></div></div>`;
    document.querySelector('#budgetSave')?.addEventListener('click', async (event) => {
      event.preventDefault(); event.stopImmediatePropagation();
      const status = document.querySelector('#budgetStatus');
      const body = {
        dailyCostUsd: Number(document.querySelector('#budgetDaily').value),
        maxCostPerTask: Number(document.querySelector('#budgetTask').value),
        dailyCalls: Number(document.querySelector('#budgetDailyCalls').value),
        maxCallsPerTask: Number(document.querySelector('#budgetTaskCalls').value),
        reason: document.querySelector('#budgetReason').value.trim(),
      };
      if (!body.reason) { if (status) status.textContent = '请填写修改原因'; return; }
      try {
        await api('/api/settings/budget', { method: 'PATCH', body: JSON.stringify(body) });
        settings = await attachTeams(await api('/api/settings'));
        B.toast('费用限额已保存');
        openRealApi();
        showBudgetForm();
        const fresh = document.querySelector('#budgetStatus'); if (fresh) fresh.textContent = '已保存';
      } catch (error) { if (status) status.textContent = '失败：' + error.message; }
    }, true);
  }
  async function saveProvider(event) {
    if (event) { event.preventDefault(); event.stopImmediatePropagation(); }
    const id = document.querySelector('#apiProvider')?.value;
    const baseUrl = document.querySelector('#apiBaseUrl')?.value.trim() || '';
    const apiKey = document.querySelector('#apiKey')?.value || '';
    const status = document.querySelector('#apiSaveStatus');
    const button = document.querySelector('#apiSave');
    if (!id) return;
    if (button) { button.disabled = true; button.textContent = '验证中…'; }
    if (status) status.textContent = '正在保存并执行小额度真实验证…';
    try {
      const patch = {};
      if (baseUrl) patch.baseUrl = baseUrl;
      if (apiKey) patch.apiKey = apiKey;
      if (Object.keys(patch).length) await api(`/api/settings/providers/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(patch) });
      const result = await api(`/api/settings/providers/${encodeURIComponent(id)}/test`, { method: 'POST', body: '{}' });
      const value = result.result || result;
      settings = await attachTeams(await api('/api/settings'));
      setApiLive();
      const key = document.querySelector('#apiKey'); if (key) key.value = '';
      const nextStatus = value.ok ? `验证通过 · ${value.httpStatus || 200} · ${value.model || ''}` : `验证失败：${value.error || value.verification || '未通过'}`;
      openRealApi();
      const freshStatus = document.querySelector('#apiSaveStatus'); if (freshStatus) freshStatus.textContent = nextStatus;
    } catch (error) {
      if (status) status.textContent = '失败：' + error.message;
    } finally {
      if (button) { button.disabled = false; button.textContent = '保存并验证'; }
    }
  }
  async function ensureConversationId(group) {
    if (group.conversationId) return group.conversationId;
    const result = await api(`/api/projects/${encodeURIComponent(group.projectId)}/conversations`);
    let id = result.conversations?.[0]?.id || '';
    if (!id) {
      const created = await api(`/api/projects/${encodeURIComponent(group.projectId)}/conversations`, {
        method: 'POST', body: JSON.stringify({ title: '项目协作' }),
      });
      id = created.conversation?.id || created.id || '';
    }
    if (!id) throw new Error('会话尚未建立，请刷新后重试');
    group.conversationId = id;
    return id;
  }
  const shownTaskConfirmIds = new Set();
  function maybeShowTaskConfirmation() {
    const group = B.groups.find((item) => item.id === B.activeId);
    if (!group || !group.messages?.length) return;
    if (group.pendingPlan) return;
    if (document.querySelector('#taskConfirmDialog')) return;
    const index = [...group.messages].map((message, i) => ({ message, i })).reverse()
      .find(({ message }) => message.kind === 'agent' && /(请.{0,8}确认|等待.{0,6}确认|回复.{0,4}确认|确认.{0,8}(推进|执行|开始)|沿用.{0,8}确认)/.test(message.text || '') && /(建议由|由\s*.{1,40}(负责|执行|制作|完成)|任务方案|任务分工|交付要求|制作分工|执行方案|派工单|制作成片|独立审片)/.test(message.text || ''));
    if (!index || shownTaskConfirmIds.has(index.message.id)) return;
    shownTaskConfirmIds.add(index.message.id);
    const priorUser = [...group.messages.slice(0, index.i)].reverse().find((message) => message.kind === 'user');
    const stalePlan = /(另一位|其他人|某人|Claude|当前对话没有派发任务|没有.{0,8}派发|没有.{0,8}工具)/.test(index.message.text || '');
    const dialog = document.createElement('dialog');
    dialog.id = 'taskConfirmDialog';
    dialog.innerHTML = `<div class="dialog" style="width:min(560px,calc(100vw - 30px))">
      <div class="dialog-head"><div><h2>任务方案已生成</h2><p>${stalePlan ? '这段是历史方案，分工不明确，建议重新生成。' : '确认后立即创建并启动任务，不再只是发一条“确认”消息。'}</p></div><button class="x" id="taskConfirmClose" type="button" aria-label="关闭">×</button></div>
      <div style="margin:10px 0;padding:10px 12px;border:1px solid #d9e9df;border-radius:8px;background:#f6fbf8;max-height:230px;overflow:auto;white-space:pre-wrap;font-size:11px;line-height:1.7;color:#456352">${esc(index.message.text)}</div>
      <div class="dialog-actions"><button class="btn" id="taskConfirmChat" type="button">再聊聊</button><button class="btn" id="taskConfirmRegenerate" type="button">重新生成方案</button><button class="btn" id="taskConfirmCancel" type="button">先不开始</button><button class="btn primary" id="taskConfirmStart" type="button">确认，开始任务</button></div>
    </div>`;
    document.body.appendChild(dialog);
    const close = () => { if (dialog.open) dialog.close(); dialog.remove(); };
    dialog.querySelector('#taskConfirmClose').addEventListener('click', close);
    dialog.querySelector('#taskConfirmCancel').addEventListener('click', close);
    dialog.addEventListener('cancel', (event) => { event.preventDefault(); close(); });
    dialog.querySelector('#taskConfirmChat').addEventListener('click', () => {
      close();
      const input = document.querySelector('#input');
      if (!input) return;
      input.value = '关于这个方案，我还想确认：';
      input.focus();
      input.setSelectionRange(input.value.length, input.value.length);
      input.dispatchEvent(new Event('input', { bubbles: true }));
      B.toast('先和大脑沟通；确认后再点“重新生成方案”');
    });
    dialog.querySelector('#taskConfirmRegenerate').addEventListener('click', async () => {
      const button = dialog.querySelector('#taskConfirmRegenerate');
      button.disabled = true;
      button.textContent = '重新生成中…';
      try {
        const discussion = await api(`/api/projects/${encodeURIComponent(group.projectId)}/discuss`, {
          method: 'POST', body: JSON.stringify({ goal: priorUser?.text || '按当前群聊需求重新制定方案' }),
        });
        group.conversationId = discussion.conversationId || group.conversationId;
        close();
        await reloadActive();
        scheduleRefresh();
        B.toast('大脑已重新生成方案');
        setTimeout(maybeShowTaskConfirmation, 700);
      } catch (error) {
        button.disabled = false;
        button.textContent = '重新生成方案';
        B.toast('重新生成失败：' + error.message);
      }
    });
    dialog.querySelector('#taskConfirmStart').addEventListener('click', async () => {
      const button = dialog.querySelector('#taskConfirmStart');
      button.disabled = true;
      button.textContent = '正在启动…';
      try {
        const preferredMember = (group.members || []).find((member) => String(index.message.text || '').includes(shortName(member.name)) || String(index.message.text || '').includes(member.name));
        const goal = `${priorUser?.text || '按当前群聊讨论执行任务'}\n\n[GPT 已确认的任务方案，执行时必须遵循]\n${index.message.text}`;
        const run = await api(`/api/autonomous/run`, { method: 'POST', body: JSON.stringify({ projectId: group.projectId, goal, preferredAgentId: preferredMember?.id || '' }) });
        if (run.report && run.report.ok === false) {
          close();
          B.toast('任务已创建，但执行失败：' + (run.report.blockedReason || '请查看任务详情'));
          await reloadActive();
          scheduleRefresh();
          return;
        }
        close();
        B.toast(`任务已启动 · ${run.report?.id || '运行中'}`);
        await reloadActive();
        scheduleRefresh();
      } catch (error) {
        button.disabled = false;
        button.textContent = '确认，开始任务';
        B.toast('任务启动失败：' + error.message);
      }
    });
    dialog.showModal();
  }
  const attachmentDrafts = new Map();
  function attachmentEndpoint(group, conversationId) {
    return '/api/projects/' + encodeURIComponent(group.projectId) + '/conversations/' + encodeURIComponent(conversationId) + '/messages';
  }
  const attachInput = document.querySelector('#chatAttachInput');
  document.querySelector('#chatAttach')?.addEventListener('click', () => attachInput.click());
  attachInput?.addEventListener('change', () => {
    const file = attachInput.files[0];
    attachInput.value = '';
    const group = B.groups.find((item) => item.id === B.activeId);
    if (!file || !group?.projectId) return;
    if (!file.size) { B.toast('请选择非空文件'); return; }
    attachmentDrafts.set(group.id, file);
    group.attachmentDraft = file;
    B.render();
  });
  document.querySelector('#chatAttachRemove')?.addEventListener('click', () => {
    const group = B.groups.find((item) => item.id === B.activeId);
    if (!group) return;
    attachmentDrafts.delete(group.id);
    group.attachmentDraft = null;
    B.render();
  });
  document.addEventListener('click', async (event) => {
    const button = event.target.closest?.('[data-chat-download]');
    if (!button) return;
    const group = B.groups.find((item) => item.id === B.activeId);
    const attachment = group?.messages.find((message) => message.id === button.dataset.chatDownload)?.attachment;
    if (!attachment) return;
    button.disabled = true;
    try {
      const endpoint = attachmentEndpoint(group, group.conversationId) + '?attachment=' + encodeURIComponent(attachment.id);
      const blob = await api(endpoint, { responseType: 'blob' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = attachment.name;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (error) {
      B.toast('附件下载失败：' + error.message);
    } finally {
      button.disabled = false;
    }
  });
  // 粘贴截图：直接当附件发送
  function __mdcPasteImage(event) {
    if (!event?.clipboardData) return;
    const items = Array.from(event.clipboardData.items || []);
    const imageItem = items.find((item) => item.type && item.type.startsWith('image/'));
    if (!imageItem) return;
    const blob = imageItem.getAsFile();
    if (!blob) return;
    const group = B.groups.find((g) => g.id === B.activeId);
    if (!group) return;
    event.preventDefault();
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    const ext = (blob.type.split('/')[1] || 'png').replace('jpeg', 'jpg');
    const file = new File([blob], '截图-' + stamp + '.' + ext, { type: blob.type });
    attachmentDrafts.set(group.id, file);
    group.attachmentDraft = file;
    B.render();
    B.toast('已粘贴截图，回车即可发送');
  }
  document.addEventListener('paste', __mdcPasteImage, true);

  async function realSend(event) {
    if (event) { event.preventDefault(); event.stopImmediatePropagation(); }
    const group = B.groups.find((g) => g.id === B.activeId);
    const input = document.querySelector('#input');
    const text = input.value.trim();
    const file = group && attachmentDrafts.get(group.id);
    if (!group || (!text && !file) || busy) return;
    if (!group.projectId) { B.toast('请先用左侧“建群”创建项目'); return; }
    if (!B.apiConnected) {
      group.draft = input.value;
      group.messages.push({ id: 'noapi-' + Date.now(), kind: 'noapi', text: '', at: '' });
      B.render();
      B.toast('API 未连接：输入已保留，连接后可继续');
      return;
    }
    busy = true;
    const reply = group.reply;
    const quote = reply ? { name: reply.name, text: String(reply.text || '').slice(0, 600) } : undefined;
    group.reply = null;
    group.draft = '';
    const pendingId = 'pending-' + Date.now();
    group.messages.push({ id: pendingId, kind: 'user', text, at: '发送中…', quote });
    window.__mdcScrollBottom?.();
    B.render();
    const livePoll = setInterval(() => { reloadActive().catch(() => {}); }, 2200);
    try {
      const conversationId = await ensureConversationId(group);
      if (file) {
        const metadata = JSON.stringify({ name: file.name, content: text, quote, respond: true });
        const endpoint = attachmentEndpoint(group, conversationId);
        const result = await api(endpoint, {
          method: 'POST',
          headers: { 'content-type': 'application/vnd.multi.chat-attachment' },
          body: new Blob([metadata, '\n', file]),
        });
        if (attachmentDrafts.get(group.id) === file) attachmentDrafts.delete(group.id);
        const current = B.groups.find((item) => item.id === group.id);
        if (current?.attachmentDraft === file) current.attachmentDraft = null;
        B.toast(result.attachmentNotice || (result.reply ? '附件已发送，成员已回复' : '附件已发送'));
        await reloadActive();
        scheduleRefresh();
        return;
      }
      const confirmIntent = /^(确认|确定|开始|继续|可以|执行|好的|行|OK|yes|go)[\s，。！!]*$/i.test(text);
      if (confirmIntent) {
        B.toast('请在方案末尾点“开始任务”；这里不会直接启动');
        return;
      }
      const finalizeDiscussion = /^(?:请\s*)?(?:按.*讨论.*)?(?:定稿|生成方案明细|整理方案明细|出最终方案)[。！!\s]*$/.test(text);
      const taskIntent = finalizeDiscussion || text.length >= 8
        && /(帮我|请你|开发|实现|修复|分析|总结|设计|翻译|生成|整理|排查|优化|做一个|做个|做一|做成|制作|输出|渲染|视频|宣传片|出片|写|完成|执行)/.test(text);
      if (taskIntent) {
        await api(`/api/projects/${encodeURIComponent(group.projectId)}/conversations/${encodeURIComponent(conversationId)}/messages`, {
          method: 'POST', body: JSON.stringify({ content: text, respond: false, quote }),
        }).catch(() => null);
        const discussion = await api(`/api/projects/${encodeURIComponent(group.projectId)}/discuss`, {
          method: 'POST', body: JSON.stringify({ goal: text, finalizeDiscussion }),
        });
        group.conversationId = discussion.conversationId || group.conversationId;
        await reloadActive();
        const pendingGroup = B.groups.find((item) => item.id === group.id);
        if (pendingGroup) {
          pendingGroup.pendingPlan = discussion.plan || null;
          pendingGroup.taskGoal = text;
        }
        localStorage.setItem(`mdcTaskGoal:${group.projectId}`, text);
        if (discussion.plan) localStorage.setItem(`mdcPendingPlan:${group.projectId}`, JSON.stringify(discussion.plan));
        B.render();
        B.toast(discussion.plan?.blockedReason || '方案已发到群里，确认后再点“开始任务”');
        scheduleRefresh();
        return;
      }

      {
        const result = await api(`/api/projects/${encodeURIComponent(group.projectId)}/conversations/${encodeURIComponent(conversationId)}/messages`, {
          method: 'POST', body: JSON.stringify({ content: text, respond: true, quote, broadcast: /@(所有人|全体|everyone|all)|都出来|其他人呢|让大家|全体出来|都来聊聊/i.test(text) }),
        });
        B.toast(result.reply ? 'Agent 已回复' : '消息已保存');
        await reloadActive();
        setTimeout(() => reloadActive().catch(() => null), 6000);
      }
    } catch (error) {
      group.messages = group.messages.filter((message) => message.id !== pendingId);
      group.messages.push({ id: 'err-' + Date.now(), kind: 'sys', text: '请求失败：' + error.message, at: '' });
      group.draft = text;
      group.reply = reply;
      if (input) input.value = text;
      B.render();
      B.toast(error.message);
    } finally {
      clearInterval(livePoll);
      busy = false;
    }
  }
  document.querySelector('#chatEmoji')?.addEventListener('click', () => {
    const input = document.querySelector('#input');
    const start = input.selectionStart;
    const end = input.selectionEnd;
    const dialog = document.createElement('dialog');
    dialog.innerHTML = '<div class="dialog"><div class="dialog-head"><h2>插入表情</h2><button type="button" class="x" aria-label="关闭">×</button></div><div class="row" style="flex-wrap:wrap;gap:6px"></div></div>';
    const row = dialog.querySelector('.row');
    for (const emoji of ['😀','😂','😊','😉','🤔','😅','😢','😮','👍','👏','🙏','❤️','🎉','✅','👀','💡','📌','🔥']) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'btn';
      button.textContent = emoji;
      button.addEventListener('click', () => {
        dialog.close();
        input.focus();
        input.setRangeText(emoji, start, end, 'end');
        input.dispatchEvent(new Event('input', { bubbles: true }));
      });
      row.append(button);
    }
    dialog.querySelector('.x').addEventListener('click', () => dialog.close());
    dialog.addEventListener('close', () => dialog.remove(), { once: true });
    document.body.append(dialog);
    dialog.showModal();
  });
  document.querySelector('#chatHistorySearch')?.addEventListener('click', () => {
    const group = B.groups.find((item) => item.id === B.activeId);
    if (!group?.conversationId) { B.toast('当前群还没有聊天记录'); return; }
    const dialog = document.createElement('dialog');
    dialog.innerHTML = '<div class="dialog" style="width:min(580px,calc(100vw - 32px))"><div class="dialog-head"><h2>查找聊天记录</h2><button type="button" class="x" aria-label="关闭">×</button></div><form class="row"><input class="field" type="search" aria-label="关键词" placeholder="输入关键词" maxlength="160" required><button class="btn primary" type="submit">搜索</button></form><div aria-live="polite" class="list" style="max-height:55vh;overflow:auto;margin-top:10px"></div></div>';
    const form = dialog.querySelector('form');
    const input = form.querySelector('input');
    const results = dialog.querySelector('.list');
    let request = 0;
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      const keyword = input.value.trim();
      if (!keyword) return;
      const version = ++request;
      results.textContent = '正在查找…';
      try {
        const response = await api('/api/projects/' + encodeURIComponent(group.projectId) + '/conversations/' +
          encodeURIComponent(group.conversationId) + '/messages?q=' + encodeURIComponent(keyword));
        if (version !== request || !dialog.open) return;
        results.replaceChildren();
        for (const message of response.messages || []) {
          const entry = document.createElement('article');
          entry.className = 'plan-task';
          const heading = document.createElement('b');
          heading.textContent = (message.senderAgentId
            ? group.members.find((member) => member.id === message.senderAgentId)?.name || '群成员'
            : 'BOSS') + ' · ' + new Date(message.createdAt).toLocaleString();
          const content = document.createElement('div');
          content.style.whiteSpace = 'pre-wrap';
          content.textContent = message.content;
          entry.append(heading, content);
          results.append(entry);
        }
        if (!results.children.length) results.textContent = '没有找到相关消息';
      } catch (error) {
        if (version === request && dialog.open) results.textContent = '查找失败：' + error.message;
      }
    });
    dialog.querySelector('.x').addEventListener('click', () => dialog.close());
    dialog.addEventListener('close', () => dialog.remove(), { once: true });
    document.body.append(dialog);
    dialog.showModal();
    input.focus();
  });
  window.__mdcRealSend = realSend;
  const groupLoads = new Map();
  async function reloadActive() {
    const group = B.groups.find(g => g.id === B.activeId);
    if (!group?.projectId) return;
    if (groupLoads.has(group.id)) return groupLoads.get(group.id);
    const request = (async () => {
      try {
        const fresh = await loadGroup({ id: group.projectId, name: group.name });
        const index = B.groups.findIndex(g => g.id === group.id);
        if (index < 0) return;
        const previous = B.groups[index];
        fresh.draft = previous.draft;
        fresh.reply = previous.reply;
        if (!fresh.planLoaded) {
          fresh.pendingPlan = previous.pendingPlan;
          fresh.activePlan = previous.activePlan;
        }
        fresh.taskGoal = previous.taskGoal ?? fresh.taskGoal;
        // 内容没变化就不重绘，避免右侧面板闪烁
        const __sig = [(fresh.messages || []).length, (fresh.messages || []).slice(-1)[0]?.id || "", fresh.v3Snapshot?.completed ?? "", fresh.v3Snapshot?.total ?? "", fresh.pendingPlan?.id || fresh.activePlan?.id || "", Object.keys(fresh.tasks || {}).length].join("|");
        const __unchanged = previous._renderSig === __sig;
        fresh._renderSig = __sig;
        B.groups[index] = fresh;
        if (B.activeId === group.id && !__unchanged) {
          B.render();
          applyRealLabels();
        }
      } catch (error) {
        if (B.activeId === group.id) B.toast('刷新失败：' + error.message);
      } finally {
        groupLoads.delete(group.id);
      }
    })();
    groupLoads.set(group.id, request);
    return request;
  }
  window.__mdcLoadActiveGroup = reloadActive;
  function scheduleRefresh() {
    clearTimeout(refreshTimer);
    refreshTimer = setTimeout(async () => { await reloadActive(); scheduleRefresh(); }, B.groups.find((group) => group.id === B.activeId)?.activePlan?.status === 'executing' ? 1200 : 3000);
  }
  async function createRealGroup(event) {
    if (event) { event.preventDefault(); event.stopImmediatePropagation(); }
    const name = document.querySelector('#newName').value.trim();
    const error = document.querySelector('#newError');
    if (!name) { error.textContent = '请先给项目群起一个名字。'; error.classList.add('show'); return; }
    try {
      const created = await api('/api/projects', { method: 'POST', body: JSON.stringify({ name, description: '项目群聊' }) });
      document.querySelector('#newDialog').close();
      if (created.project?.id) {
        B.activeId = created.project.id;
        localStorage.setItem('mdcActiveGroup', created.project.id);
      }
      await loadAll();
      B.toast('项目群已创建');
    } catch (cause) {
      error.textContent = cause.message;
      error.classList.add('show');
    }
  }
  function openRealNew(event) {
    if (event) { event.preventDefault(); event.stopImmediatePropagation(); }
    const dialog = document.querySelector('#newDialog');
    document.querySelector('#newName').value = '';
    const mode = document.querySelector('#newMode');
    if (mode) { mode.innerHTML = '<option>自动：使用现有默认团队</option>'; mode.disabled = true; }
    const preview = document.querySelector('#rolePreview');
    if (preview) {
      const team = (settings?.teams || [])[0];
      preview.innerHTML = (team?.members || []).map((member, index) => {
        const agent = (settings.agents || []).find((a) => a.id === member.agentId);
        const meta = modelFor(agent);
        const logo = providerLogo(meta.provider);
        return `<div class="role-row">${logo ? `<span class="av brand"><img src="${esc(logo)}" alt=""></span>` : `<span class="av ${COLORS[index % COLORS.length]}">${ic(ICONS[index % ICONS.length])}</span>`}<b>${esc(agent?.name || '未配置 Agent')}</b><span>${esc(agent?.role || member.projectRole)}</span><span class="rm">${esc(meta.model)}</span></div>`;
      }).join('') || '<div class="empty" style="padding:6px">默认团队还没有可用 Agent。</div>';
    }
    dialog?.showModal();
  }
  function renderTeamModelEditor(body, group) {
    const choices = configuredModels();
    body.insertAdjacentHTML('beforeend', `<div class="note" style="margin-top:10px">每个角色选择实际模型；上方显示当前成员。保存后生效。</div><div id="teamModelEditor" style="display:grid;gap:5px;margin-top:5px">${group.teamMembers.map((member) => {
      const agent = (settings.agents || []).find((item) => item.id === member.agentId) || group.members.find((m) => m.id === member.agentId) || {};
      const current = `${agent.providerId || ""}|${agent.modelId || ""}`;
      const options = choices.map((m) => `<option value="${esc(m.providerId)}|${esc(m.modelId)}" ${current === `${m.providerId}|${m.modelId}` ? "selected" : ""}>${esc(m.providerName)} / ${esc(m.modelName)}</option>`).join("");
      return `<label style="display:flex;align-items:center;gap:7px;font-size:10px;color:#587362"><span style="min-width:64px"><b>${esc(shortAgentName(agent.name || member.agentId, group.name))}</b></span><select data-team-model="${esc(agent.id)}" class="field" style="margin:0;flex:1;padding:4px;font-size:9px">${options}</select></label>`;
    }).join("")}</div>`);
  }
  function shortAgentName(name, groupName) {
    let value = String(name || '').trim();
    if (groupName && value.startsWith(`${groupName} · `)) value = value.slice(groupName.length + 3);
    const parts = value.split('·');
    value = (parts[parts.length - 1] || value).trim().replace(/\s*Agent$/i, '').trim();
    if (/^GPT\s*大脑$/i.test(value)) value = '大脑';
    return value || '未命名';
  }
  function openRealInfo(event) {
    if (event) { event.preventDefault(); event.stopImmediatePropagation(); }
    const group = B.groups.find((g) => g.id === B.activeId);
    if (!group) return;
    const brainMember = group.teamMembers?.find((member) => member.isLead);
    const sourceMembers = group.suggestion
      ? group.members.filter((member) => !member.synthetic && member.id === brainMember?.agentId)
      : group.members.filter((member) => !member.synthetic);
    const seenModels = new Set();
    const infoMembers = sourceMembers.filter((member) => {
      const key = `${member.provider}|${member.model}`;
      if (seenModels.has(key)) return false;
      seenModels.add(key);
      return true;
    });
    const body = document.querySelector('#infoBody');
    if (body) body.innerHTML = `<div style="display:flex;align-items:center;gap:10px;padding-bottom:10px;border-bottom:1px solid #edf4ef"><div class="composite">${infoMembers.slice(0,4).map((m) => m.logo ? `<span class="av brand"><img src="${esc(m.logo)}" alt=""></span>` : `<span class="av ${m.color}">${ic(m.icon)}</span>`).join('')}</div><div><b style="font-size:15px">${esc(group.name)}</b><div style="font-size:9px;color:#8b9e91;margin-top:2px">${esc(group.project)} · ${infoMembers.length} 个模型 · ${esc(group.when)}</div></div></div><div class="model-card-grid">${infoMembers.map((m) => `<div class="model-card"><span class="model-tile">${m.logo ? `<span class="av brand"><img src="${esc(m.logo)}" alt=""></span>` : `<span class="av ${m.color}">${ic(m.icon)}</span>`}</span><b>${esc(m.provider)}</b><small>${esc(m.model)}</small>${!group.suggestion && m.id !== brainMember?.agentId ? `<button type="button" data-remove-member="${esc(m.id)}" style="margin-top:4px;border:1px solid #ecd4ce;border-radius:5px;background:#fff8f6;color:#a05247;font-size:8px;padding:2px 6px;cursor:pointer">移除</button>` : ''}</div>`).join('')}</div><p class="note">${group.suggestion ? '建议群只接收其他群大脑提交的软件改进建议，只讨论方案，不修改软件源码，不派发代码任务。' : group.leadership ? '领导群权限仅限软件本体仓库：规划/开发/审查/测试/集成五个角色不跨项目访问。' : '群设置只影响这个项目；归档只隐藏群聊，彻底删除会清除该项目的任务和历史，请谨慎。'}</p>`;
    if (body) body.insertAdjacentHTML('beforeend', '<p class="note" style="background:#f7faf7;border-color:#dce8df;color:#708779">不再手动分配五个职务；方案确认后由大脑统一分配任务和权限。</p>');
    if (body && Array.isArray(group.teamMembers)) {
      const roleNames = { planner: '规划', worker: '开发', reviewer: '审查', fixer: '修复', tester: '测试', integrator: '集成' };
      const order = ['planner','worker','reviewer','fixer','tester','integrator'];
      const rows = [...group.teamMembers].sort((a,b)=>order.indexOf(a.projectRole)-order.indexOf(b.projectRole)).map((member)=>{
        const agent = (group.members||[]).find((item)=>item.id===member.agentId) || {};
        return '<div style="display:flex;justify-content:space-between;gap:8px;padding:5px 0;border-bottom:1px solid #edf4ef;font-size:10px"><b style="color:#476854">'+esc(roleNames[member.projectRole]||member.projectRole)+'</b><span style="color:#708779">'+esc(agent.name||member.agentId)+' · '+esc(agent.provider||'')+' '+esc(agent.model||'')+'</span></div>';
      }).join('');
      body.insertAdjacentHTML('beforeend', '<div class="memory-quick"><div><b>岗位分配依据</b><small>按团队岗位名单分配；未进入本团队的 Agent 不参与。主选不可用时才使用备用成员。</small></div><div style="margin-top:6px">'+rows+'</div></div>');
    }

    if (body) {
      const chatSettings = group.chatSettings || {};
      const concurrencyOptions = [1,2,3,4,5].map(function(n) { return '<option value="' + n + '" ' + (((Number(group.taskConcurrency) || 2) === n) ? 'selected' : '') + '>' + n + ' 个</option>'; }).join('');
      body.insertAdjacentHTML('beforeend', '<div class="memory-quick" id="concurrencyQuick"><div><b>本群任务并发</b><small>这个群同时执行几个任务；只影响本群，不改变其他群。范围 1–5，默认 2。</small></div><label style="font-size:10px;color:#587362">并发 <select id="projectConcurrency" style="margin-left:5px;font-size:10px">'+concurrencyOptions+'</select></label><button class="btn" id="saveProjectConcurrency" type="button">保存</button><span id="concurrencyStatus" style="font-size:9px;color:#8a9f90"></span></div>');
      document.querySelector('#saveProjectConcurrency')?.addEventListener('click', async () => {
        const value = Number(document.querySelector('#projectConcurrency')?.value || 2);
        try {
          await api('/api/projects/' + encodeURIComponent(group.projectId), { method: 'PATCH', body: JSON.stringify({ taskConcurrency: value }) });
          group.taskConcurrency = value;
          const status = document.querySelector('#concurrencyStatus');
          if (status) status.textContent = '已保存';
          updateConcurrencyLabel();
          B.toast('本群任务并发已设为 ' + value);
        } catch (error) {
          const status = document.querySelector('#concurrencyStatus');
          if (status) status.textContent = '保存失败：' + error.message;
        }
      });
      body.insertAdjacentHTML('beforeend', '<div class="memory-quick"><div><b>本群记忆</b><small>自动记住这个群的长期偏好；会产生少量模型调用。</small></div><label class="memory-switch"><input id="autoMemory" type="checkbox" ' + (chatSettings.autoMemory === true ? 'checked' : '') + '> 自动提炼</label><a href="/memory.html?project=' + encodeURIComponent(group.projectId || '') + '">查看记忆</a><button class="btn" id="saveMemoryQuick" type="button">保存</button><span id="memoryQuickStatus"></span></div>');
      document.querySelector('#saveMemoryQuick')?.addEventListener('click', async () => {
        const enabled = document.querySelector('#autoMemory')?.checked === true;
        try {
          await api(`/api/projects/${encodeURIComponent(group.projectId)}`, { method: 'PATCH', body: JSON.stringify({ chatSettings: { maxResponders: Number(chatSettings.maxResponders || (group.teamMembers || []).length || 1), mutedAgentIds: Array.isArray(chatSettings.mutedAgentIds) ? chatSettings.mutedAgentIds : [], activity: chatSettings.activity || 'normal', reviewerAgentId: chatSettings.reviewerAgentId || '', autoMemory: enabled } }) });
          chatSettings.autoMemory = enabled;
          document.querySelector('#memoryQuickStatus').textContent = enabled ? '已开启' : '已关闭';
          B.toast(enabled ? '本群记忆自动提炼已开启' : '本群记忆自动提炼已关闭');
        } catch (error) { document.querySelector('#memoryQuickStatus').textContent = '保存失败：' + error.message; }
      });
      const muted = new Set(Array.isArray(chatSettings.mutedAgentIds) ? chatSettings.mutedAgentIds : []);
      const memberRows = (group.teamMembers || []).map((member) => {
        const agent = (settings.agents || []).find((item) => item.id === member.agentId) || {};
        return `<label style="display:flex;align-items:center;gap:6px;font-size:10px;color:#587362"><input type="checkbox" data-mute="${esc(member.agentId)}" ${muted.has(member.agentId) ? 'checked' : ''}>${esc(shortAgentName(agent.name || member.agentId, group.name))}</label>`;
      }).join('');
      body.insertAdjacentHTML('beforeend', `<details class="info-advanced" open><summary>群聊规则</summary><div class="note" style="margin-top:8px">控制活跃度、固定评审员和哪些成员可以响应。</div><div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin-top:5px"><label style="font-size:10px;color:#587362">活跃度 <select id="chatActivity" style="margin-left:4px;font-size:10px"><option value="normal" ${chatSettings.activity === 'mention-only' ? '' : 'selected'}>正常：主答人回复（@全体才全员）</option><option value="mention-only" ${chatSettings.activity === 'mention-only' ? 'selected' : ''}>仅 @：无 @ 不响应</option></select></label><label style="font-size:10px;color:#587362">全员响应上限 <input id="chatMaxResponders" type="number" min="1" max="20" value="${esc(chatSettings.maxResponders || (group.teamMembers || []).length || 1)}" style="width:56px;margin-left:4px"></label><span id="chatSettingsStatus" style="font-size:9px;color:#8a9f90"></span></div><div style="display:flex;gap:10px;flex-wrap:wrap;margin-top:6px">${memberRows || '<span style="font-size:10px;color:#8a9f90">没有成员</span>'}</div><div style="margin-top:8px"><label style="font-size:10px;color:#587362" title="只在有审查任务时优先使用">固定评审员（有审查任务时） <select id="chatReviewer" style="margin-left:5px;font-size:10px"><option value="">不固定（由大脑分配）</option>${(group.teamMembers || []).map((member) => { const agent = (settings.agents || []).find((item) => item.id === member.agentId) || {}; return `<option value="${esc(member.agentId)}" ${chatSettings.reviewerAgentId === member.agentId ? 'selected' : ''}>${esc(shortAgentName(agent.name || member.agentId, group.name))}${agent.role === 'reviewer' ? ' · 审查' : ''}</option>`; }).join('')}</select></label></div><div style="margin-top:7px"><button class="btn" id="saveChatSettings" type="button" style="font-size:9px">保存群聊规则</button></div></details>`);
      document.querySelector('#saveChatSettings')?.addEventListener('click', async () => {
        const maxResponders = Number(document.querySelector('#chatMaxResponders')?.value || 1);
        const activity = document.querySelector('#chatActivity')?.value || 'normal';
        const autoMemory = document.querySelector('#autoMemory')?.checked === true;
        const reviewerAgentId = document.querySelector('#chatReviewer')?.value || '';
        const mutedAgentIds = [...body.querySelectorAll('[data-mute]:checked')].map((input) => input.dataset.mute);
        try {
          await api(`/api/projects/${encodeURIComponent(group.projectId)}`, { method: 'PATCH', body: JSON.stringify({ chatSettings: { maxResponders, mutedAgentIds, activity, autoMemory, reviewerAgentId } }) });
          document.querySelector('#chatSettingsStatus').textContent = '已保存';
          B.toast('群聊节奏已保存');
        } catch (error) { document.querySelector('#chatSettingsStatus').textContent = '失败：' + error.message; }
      });
      body.insertAdjacentHTML('beforeend', '<details class="info-advanced"><summary>高级：更换成员模型</summary><div class="note" style="margin-top:8px;background:#f7faf7;border-color:#dce8df;color:#708779"><b style="color:#42614f">更换角色模型</b>：大脑分配任务时，可以在同一服务商内按任务换用其他模型，但不会更换服务商。这里设置的是默认模型；保存后下一次任务生效，不需要重建群。</div>');
      renderTeamModelEditor(body, group);
      body.insertAdjacentHTML('beforeend', '<div style="display:flex;align-items:center;gap:8px;margin-top:7px"><button class="btn primary" id="saveTeamModels" type="button" style="font-size:9px">保存角色模型</button><span id="teamModelStatus" style="font-size:9px;color:#8a9f90">保存后下一次任务生效</span></div></details>');
      document.querySelector('#saveTeamModels')?.addEventListener('click', saveTeamRoles, true);
    }
    body?.querySelectorAll('[data-remove-member]').forEach((button) => {
      button.addEventListener('click', () => removeRealMember(group, button.dataset.removeMember), true);
    });
    const actions = document.querySelector('#infoDialog .dialog-actions');
    if (actions) {
      const management = group.suggestion
        ? '<button class="btn" id="addMember" type="button">添加成员</button><button class="btn" id="renameGroup" type="button">重命名</button>'
        : group.leadership
          ? '<button class="btn" id="leadershipReports" type="button">建议列表</button><span class="status" style="font-size:9px;color:#8a9f90">领导群 · 不可删除</span>'
          : '<button class="btn" id="addMember" type="button">添加成员</button><button class="btn" id="renameGroup" type="button">重命名</button>';
      const more = group.leadership ? '' : `<details class="info-more"><summary>更多管理</summary><div class="info-more-panel">${group.suggestion ? '<button class="btn" id="leadershipReports" type="button">建议列表</button>' : '<button class="btn" id="reportSoftware" type="button">提交改进建议</button><button class="btn" id="mySuggestions" type="button">我的建议记录</button>'}<button class="btn" id="deleteGroup" type="button" style="border-color:#eccdc7;color:#a15348">归档群聊</button><button class="btn" id="purgeGroup" type="button" style="border-color:#dcb4ad;color:#9b3f35;font-weight:750">彻底删除</button><button class="btn" id="clearChat" type="button" style="border-color:#eccdc7;color:#a15348">清空聊天记录</button></div></details>`;
      actions.innerHTML = `${management}${more}<button class="btn primary" data-close="infoDialog" type="button">关闭</button>`;
      document.querySelector('#clearChat')?.addEventListener('click', clearChatHistory, true);
      document.querySelector('#addMember')?.addEventListener('click', openAddMemberDialog, true);
      document.querySelector('#reportSoftware')?.addEventListener('click', openSoftwareReport, true);
      document.querySelector('#mySuggestions')?.addEventListener('click', openSoftwareReportList, true);
      document.querySelector('#leadershipReports')?.addEventListener('click', openSoftwareReportList, true);
      document.querySelector('#purgeGroup')?.addEventListener('click', purgeRealGroup, true);
      document.querySelector('#renameGroup')?.addEventListener('click', renameRealGroup, true);
      document.querySelector('#deleteGroup')?.addEventListener('click', deleteRealGroup, true);
      actions.querySelectorAll('[data-close]').forEach((button) => button.addEventListener('click', () => document.querySelector('#infoDialog').close()));
    }
    if (!document.querySelector('#infoDialog').open) document.querySelector('#infoDialog').showModal();
  }
  function updateConcurrencyLabel() {
    const group = B.groups.find((item) => item.id === B.activeId);
    const value = Number(group?.taskConcurrency) || 2;
    const label = document.querySelector('#concurrencyValue');
    if (label) label.textContent = String(value);
    const button = document.querySelector('#concurrencyBtn');
    if (button) button.hidden = !group?.projectId;
  }

  async function saveTeamRoles(event) {
    if (event) { event.preventDefault(); event.stopImmediatePropagation(); }
    const group = B.groups.find((g) => g.id === B.activeId);
    if (!group?.projectId) return;
    try {
      const selects = [...document.querySelectorAll("#teamModelEditor [data-team-model]")];
      for (const select of selects) {
        const agent = (settings.agents || []).find((item) => item.id === select.dataset.teamModel);
        const [providerId, modelId] = String(select.value || "").split("|");
        if (!agent || !providerId || !modelId) continue;
        if (agent.providerId === providerId && agent.modelId === modelId) continue;
        await api(`/api/settings/agents/${encodeURIComponent(agent.id)}`, { method: "PATCH", body: JSON.stringify({ providerId, modelId }) });
      }
      document.querySelector("#infoDialog").close();
      await loadAll();
      B.toast("角色模型已保存");
    } catch (error) { B.toast("保存模型失败：" + error.message); }
  }
  async function clearChatHistory(event) {
    if (event) { event.preventDefault(); event.stopImmediatePropagation(); }
    const group = B.groups.find((item) => item.id === B.activeId);
    if (!group?.projectId) return;
    let dialog = document.querySelector('#clearChatDialog');
    if (!dialog) {
      dialog = document.createElement('dialog');
      dialog.id = 'clearChatDialog';
      dialog.innerHTML = '<div class="dialog" style="width:min(420px,calc(100vw - 30px))"><div class="dialog-head"><div><h2>清空聊天记录</h2><p>只清空当前会话的消息，不删除成员、项目文件、任务和评分记录。</p></div><button class="x" type="button" aria-label="关闭">×</button></div><div class="row" style="margin-top:8px"><button class="btn" id="clearChatCancel" type="button">取消</button><button class="btn primary" id="clearChatConfirm" type="button" style="background:#a15348;border-color:#a15348">确认清空</button><span id="clearChatStatus" class="status"></span></div></div>';
      document.body.appendChild(dialog);
      dialog.querySelector('.x').addEventListener('click', () => dialog.close());
      dialog.querySelector('#clearChatCancel').addEventListener('click', () => dialog.close());
    }
    const status = dialog.querySelector('#clearChatStatus');
    const confirm = dialog.querySelector('#clearChatConfirm');
    status.textContent = '';
    if (!dialog.open) dialog.showModal();
    confirm.onclick = async () => {
      confirm.disabled = true;
      try {
        const conversationId = await ensureConversationId(group);
        await api(`/api/projects/${encodeURIComponent(group.projectId)}/conversations/${encodeURIComponent(conversationId)}/messages`, { method: 'DELETE' });
        dialog.close();
        document.querySelector('#infoDialog')?.close();
        await loadAll();
        B.toast('聊天记录已清空');
      } catch (error) { status.textContent = '清空失败：' + error.message; }
      finally { confirm.disabled = false; }
    };
  }
  async function renameRealGroup(event) {
    if (event) { event.preventDefault(); event.stopImmediatePropagation(); }
    const group = B.groups.find((g) => g.id === B.activeId);
    if (!group?.projectId) return;
    let dialog = document.querySelector('#renameGroupDialog');
    if (!dialog) {
      dialog = document.createElement('dialog');
      dialog.id = 'renameGroupDialog';
      dialog.innerHTML = '<div class="dialog" style="width:min(420px,calc(100vw - 30px))"><div class="dialog-head"><div><h2>重命名群聊</h2><p>只修改群名称，不影响项目、源码、任务和历史。</p></div><button class="x" type="button" aria-label="关闭">×</button></div><label class="label" for="renameGroupInput">新的群名称</label><input class="field" id="renameGroupInput" maxlength="120" autocomplete="off"><div class="row" style="margin-top:12px"><button class="btn primary" id="renameGroupSave" type="button">保存名称</button><span id="renameGroupStatus" class="status"></span></div><div class="dialog-actions"><button class="btn" id="renameGroupCancel" type="button">取消</button></div></div>';
      document.body.appendChild(dialog);
      dialog.querySelector('.x').addEventListener('click', () => dialog.close());
      dialog.querySelector('#renameGroupCancel').addEventListener('click', () => dialog.close());
    }
    const input = dialog.querySelector('#renameGroupInput');
    const status = dialog.querySelector('#renameGroupStatus');
    const save = dialog.querySelector('#renameGroupSave');
    status.textContent = '';
    input.value = group.name;
    if (!dialog.open) dialog.showModal();
    setTimeout(() => { input.focus(); input.select(); }, 30);
    const submit = async () => {
      const name = input.value.trim();
      if (!name) { status.textContent = '群名称不能为空'; return; }
      if (name === group.name) { dialog.close(); return; }
      save.disabled = true;
      try {
        await api(`/api/projects/${encodeURIComponent(group.projectId)}`, { method: 'PATCH', body: JSON.stringify({ name }) });
        dialog.close();
        await loadAll();
        B.toast('群聊已重命名为「' + name + '」');
      } catch (error) { status.textContent = '失败：' + error.message; }
      finally { save.disabled = false; }
    };
    save.onclick = (click) => { click.preventDefault(); submit(); };
    input.onkeydown = (key) => {
      if (key.key === 'Enter') { key.preventDefault(); submit(); }
      if (key.key === 'Escape') dialog.close();
    };
  }
  async function deleteRealGroup(event) {
    if (event) { event.preventDefault(); event.stopImmediatePropagation(); }
    const group = B.groups.find((g) => g.id === B.activeId);
    if (!group?.projectId) return;
    if (!window.confirm(`归档“${group.name}”？\n\n只从群聊列表移除；源码、任务、历史和工作区都会保留。`)) return;
    try {
      await api(`/api/projects/${encodeURIComponent(group.projectId)}`, { method: 'DELETE' });
      document.querySelector('#infoDialog').close();
      await loadAll();
      B.toast('已归档；可在“归档箱”恢复，源码和历史都保留');
    } catch (error) { B.toast('归档失败：' + error.message); }
  }
  async function purgeRealGroup(event) {
    if (event) { event.preventDefault(); event.stopImmediatePropagation(); }
    const group = B.groups.find((g) => g.id === B.activeId);
    if (!group?.projectId) return;
    const source = group.rootPath || '（未记录源码目录）';
    const first = window.confirm(`彻底删除“${group.name}”？\n\n将删除应用内项目、任务、Run、检查点、交接、聊天和 workspace 记录，并删除源码目录：\n${source}\n\n此操作不可恢复。`);
    if (!first) return;
    const second = window.confirm(`最后确认：同时删除源码目录？\n\n${source}\n\n删除前会自动备份到应用数据目录；源码和历史仍会消失。\n如果只是项目做完、以后可能继续改，请取消并改用“归档群聊”。`);
    if (!second) return;
    B.toast('正在备份并删除项目记录和源码…');
    try {
      const result = await api(`/api/projects/${encodeURIComponent(group.projectId)}?purge=1&deleteSource=1`, { method: 'DELETE' });
      document.querySelector('#infoDialog').close();
      await loadAll();
      B.toast(result.backupPath ? '项目已彻底删除；源码备份在 ' + result.backupPath : '项目记录和源码目录已彻底删除');
    } catch (error) {
      window.alert('彻底删除失败：' + error.message);
      B.toast('彻底删除失败：' + error.message);
    }
  }
  const BASE_ROLE_DEFAULTS = {
    plan: ['project.read', 'file.read', 'task.create'],
    build: ['project.read', 'file.read', 'file.write', 'terminal'],
    review: ['project.read', 'file.read'],
    test: ['project.read', 'file.read', 'terminal'],
    deliver: ['project.read', 'file.read', 'file.write', 'git', 'terminal', 'task.integrate'],
  };
  function roleDefaults(key) {
    try {
      const fromBackend = settings?.roleTemplates?.[key];
      if (Array.isArray(fromBackend) && fromBackend.length) return fromBackend;
      const saved = JSON.parse(localStorage.getItem('mdcRoleTemplates') || '{}');
      if (Array.isArray(saved[key]) && saved[key].length) return saved[key];
    } catch { /* ignore malformed template */ }
    return BASE_ROLE_DEFAULTS[key] || ['project.read'];
  }
  const PERM_LABELS = { 'project.read': '读项目', 'file.read': '读文件', 'file.write': '写文件', terminal: '终端', git: 'Git', 'task.integrate': '集成' };
  function configuredModels() {
    const models = [];
    for (const provider of (settings?.providers || [])) {
      const state = settings.providerConnections?.[provider.kind]?.state;
      if (state !== 'connected') continue;
      for (const model of (provider.models || [])) {
        if (!model.enabled) continue;
        models.push({ providerId: provider.id, providerName: provider.name || provider.kind, providerKind: provider.kind, modelId: model.id, modelName: model.modelId || model.name, logo: providerLogo(provider.name || provider.kind), logoClass: providerClass(provider.name || provider.kind) });
      }
    }
    return models;
  }
  function isGptModelValue(value) {
    const [providerId] = String(value || '').split('|');
    const provider = (settings?.providers || []).find((item) => item.id === providerId);
    return String(provider?.kind || '').toLowerCase() === 'openai' || /gpt|openai/i.test(String(provider?.name || ''));
  }
  function selectedModelValues() {
    return [...document.querySelectorAll('#rolePreview [data-provider-pick]:checked')]
      .map((input) => input.closest('.provider-pick')?.querySelector('[data-provider-model]')?.value)
      .filter(Boolean);
  }
  function renderConfiguredRoles() {
    const preview = document.querySelector('#rolePreview');
    if (!preview) return;
    const models = configuredModels();
    if (!models.length) {
      preview.innerHTML = '<div class="empty" style="padding:7px">没有已连接且已启用模型的 Provider。请先在 API 连接中保存 Key。</div>';
      return;
    }
    const providers = new Map();
    for (const model of models) {
      if (!providers.has(model.providerId)) providers.set(model.providerId, []);
      providers.get(model.providerId).push(model);
    }
    const cards = [...providers.entries()].map(([providerId, providerModels]) => {
      const first = providerModels[0];
      const logo = first.logoClass ? `<span class="av brand ${first.logoClass}" style="width:30px;height:30px"></span>` : `<span class="av brand" style="width:30px;height:30px">${ic('key')}</span>`;
      const options = providerModels.map((model, index) => `<option value="${esc(model.providerId)}|${esc(model.modelId)}" ${index === 0 ? 'selected' : ''}>${esc(model.modelName)}</option>`).join('');
      return `<label class="provider-pick" style="display:flex;flex-direction:column;gap:6px;border:1px solid #e1ece5;border-radius:9px;padding:9px;background:#fbfdfb;cursor:pointer;min-width:0">
        <span style="display:flex;align-items:center;gap:7px;min-width:0"><input type="checkbox" data-provider-pick value="${esc(providerId)}" checked>${logo}<b style="font-size:10px;color:#42614f;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(first.providerName)}</b></span>
        <select data-provider-model="${esc(providerId)}" class="field" style="margin:0;padding:4px;font-size:9px">${options}</select>
      </label>`;
    }).join('');
    preview.innerHTML = `<div style="font-size:10px;color:#668170;margin:2px 0 6px">已连接服务商（${providers.size} 个）· 勾选加入群，每个服务商选择一个模型；大脑需要 OpenAI/GPT 模型。</div><div style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:6px">${cards}</div>`;
  }
  function renderAutoRoles() {
    const target = document.querySelector('#roleAuto');
    if (!target) return;
    const models = configuredModels();
    const selected = selectedModelValues()
      .map((value) => models.find((model) => `${model.providerId}|${model.modelId}` === value)).filter(Boolean);
    if (!selected.length) { target.innerHTML = '<div class="empty" style="padding:6px">至少选择一个已连接模型。</div>'; return; }
    target.innerHTML = ROLES.map((role, index) => {
      const model = selected[index % selected.length];
      const template = roleDefaults(role[0]).map((permission) => PERM_LABELS[permission] || permission).join(' · ');
      const logo = model.logoClass ? `<span class="av brand ${model.logoClass}" style="width:18px;height:18px"></span>` : `<span class="av brand" style="width:18px;height:18px">${ic('key')}</span>`;
      return `<div class="role-config" data-role="${role[0]}" style="border:1px solid #e3eee7;border-radius:7px;padding:6px;margin-bottom:5px;background:#fff"><div style="display:flex;align-items:center;gap:6px"><span class="av ${COLORS[index]}" style="width:15px;height:15px;border-radius:4px">${ic(ICONS[index])}</span><b style="font-size:10px;color:#476854">${role[1]}</b><span style="margin-left:auto;display:flex;align-items:center;gap:4px;font-size:9px;color:#5d7868">${logo}${esc(model.providerName)} · ${esc(model.modelName)}</span></div><div style="font-size:8px;color:#82988a;display:flex;align-items:center;gap:4px;margin-top:4px"><span style="color:#5b826c;background:#eef7f1;border:1px solid #dcebe2;border-radius:3px;padding:1px 4px;font-weight:700">权限模板</span>${esc(template)}</div></div>`;
    }).join('');
  }
  function openConfiguredNew(event) {
    if (event) { event.preventDefault(); event.stopImmediatePropagation(); }
    document.querySelector('#newName').value = `新项目群 ${new Date().toLocaleDateString('zh-CN', { month: '2-digit', day: '2-digit' })}`;
    const nameInput = document.querySelector('#newName');
    if (nameInput) { nameInput.focus(); nameInput.select(); }
    const mode = document.querySelector('#newMode');
    if (mode) { mode.style.display = 'none'; const label = document.querySelector('label[for="newMode"]'); if (label) label.style.display = 'none'; }
    const project = document.querySelector('#newProject');
    if (project) { project.style.display = 'none'; const label = document.querySelector('label[for="newProject"]'); if (label) label.style.display = 'none'; }
    if (!document.querySelector('#newRoot')) {
      project?.insertAdjacentHTML('afterend', `<label class="label" for="newRoot">项目文件夹 <span style="font-weight:400;color:#96a79b">（可选；任意盘符的绝对路径，空白则创建托管目录）</span></label><div style="display:flex;gap:5px"><input class="field" id="newRoot" placeholder="D:\\work\\my-project" style="margin-top:4px"><button class="btn" id="browseFolder" type="button" style="margin-top:4px;flex:none">选择文件夹</button></div><label style="display:flex;align-items:center;gap:4px;font-size:8px;color:#879a8e;margin-top:5px"><input id="initGit" type="checkbox" style="width:auto"> 如果所选文件夹还不是 Git 仓库，自动初始化（创建 .git 并提交现有文件，不覆盖源码）</label>`);
      document.querySelector('#browseFolder')?.addEventListener('click', async (click) => {
        click.preventDefault(); click.stopImmediatePropagation();
        try {
          const folder = await window.mdcDesktop?.chooseFolder?.();
          if (folder) document.querySelector('#newRoot').value = folder;
        } catch (error) { B.toast('文件夹选择失败：' + error.message); }
      }, true);
    }
    const root = document.querySelector('#newRoot');
    if (root) root.value = '';
    const initGit = document.querySelector('#initGit');
    if (initGit) initGit.checked = false;
    document.querySelector('#newError').classList.remove('show');
    renderConfiguredRoles();
    const dialog = document.querySelector('#newDialog');
    if (!dialog.open) dialog.showModal();
    setTimeout(() => {
      const input = document.querySelector('#newName');
      if (!input) return;
      input.readOnly = false;
      input.disabled = false;
      input.focus();
      input.select();
    }, 0);
    const preview = document.querySelector('#rolePreview');
    if (preview) preview.style.maxHeight = '300px';
  }
  function backendRole(roleKey) {
    return roleKey === 'plan' ? 'planner' : roleKey === 'review' ? 'reviewer' : roleKey === 'deliver' ? 'integrator' : 'worker';
  }
  const reservedAgentNames = new Set();
  async function ensureRoleAgent(role, modelValue, permissions, groupName, forceNew = false) {
    const [providerId, modelId] = String(modelValue || '').split('|');
    if (!providerId || !modelId) throw new Error('每个角色都必须选择一个已配置模型');
    if (!permissions.length) throw new Error(role[1] + '至少选择一个权限');
    const backendRoleKey = backendRole(role[0]);
    const reusable = forceNew ? undefined : (settings.agents || [])
      .filter((agent) => agent.providerId === providerId && agent.modelId === modelId)
      .filter((agent) => agent.lifecycle === 'ENABLED' && agent.test?.passed)
      .filter((agent) => agent.role === backendRoleKey)
      .filter((agent) => !/·\s*成员\s*\d*\s*$/.test(String(agent.name || '')))
      .sort((a, b) => Number(/^HA ·/.test(b.name || '')) - Number(/^HA ·/.test(a.name || '')))[0];
    if (reusable && !reservedAgentNames.has(reusable.name)) {
      reservedAgentNames.add(reusable.name);
      return reusable;
    }
    const providerLabel = (settings.providers || []).find((provider) => provider.id === providerId)?.name || role[2];
    const roleLabel = role[0] === 'plan' ? '大脑' : providerLabel;
    let name = `${groupName} · ${roleLabel}`;
    let suffix = 2;
    const isTaken = (candidate) => (settings.agents || []).some((agent) => agent.name === candidate) || reservedAgentNames.has(candidate);
    while (isTaken(name)) name = `${groupName} · ${role[2]} ${suffix++}`;
    const existing = forceNew ? undefined : (settings.agents || []).find((agent) => agent.name === name && agent.providerId === providerId && agent.modelId === modelId);
    if (existing) { reservedAgentNames.add(name); return existing; }
    reservedAgentNames.add(name);
    let created = null;
    for (let attempt = 0; attempt < 12 && !created; attempt += 1) {
      try {
        created = await api('/api/settings/agents', {
          method: 'POST',
          body: JSON.stringify({
            name, role: backendRole(role[0]), providerId, modelId, permissions,
            capabilities: ['software-development'], tools: ['readFile', 'writeFile'],
            systemPrompt: '遵守工程规则、预算、ReviewGate 与最小权限。', inputFormat: 'text', outputFormat: 'files+summary',
            budgetUsd: 2, timeoutMs: 120000, concurrency: 1, autoJoin: true,
          }),
        });
      } catch (error) {
        if (!/名称已存在/.test(String(error.message || ''))) throw error;
        while (isTaken(name)) name = `${groupName} · ${role[2]} ${suffix++}`;
        reservedAgentNames.add(name);
      }
    }
    if (!created) throw new Error('Agent 名称连续冲突，请重试');
    const agent = created.agent;
    const tested = await api(`/api/settings/agents/${encodeURIComponent(agent.id)}/test`, { method: 'POST', body: '{}' });
    if (!tested.agent?.test?.passed) throw new Error(`${role[1]} Agent 校验失败：${tested.agent?.test?.message || '配置不完整'}`);
    const enabled = await api(`/api/settings/agents/${encodeURIComponent(agent.id)}/enable`, { method: 'POST', body: '{}' });
    const finalAgent = enabled.agent || agent;
    if (settings.agents) settings.agents.push(finalAgent);
    return finalAgent;
  }
  async function createConfiguredGroup(event) {
    if (event) { event.preventDefault(); event.stopImmediatePropagation(); }
    const name = document.querySelector('#newName').value.trim() || `新项目群 ${new Date().toLocaleDateString('zh-CN', { month: '2-digit', day: '2-digit' })}`;
    const error = document.querySelector('#newError');
    const button = document.querySelector('#create');
    if (!name) { error.textContent = '群名自动生成失败，请手动输入。'; error.classList.add('show'); return; }
    const models = selectedModelValues();
    if (!models.length) { error.textContent = '至少选择一个已连接模型。'; error.classList.add('show'); return; }
    if (button) { button.disabled = true; button.textContent = '创建中…'; }
    try {
      const rootPath = document.querySelector('#newRoot')?.value.trim() || '';
      const initGit = document.querySelector('#initGit')?.checked === true;
      const configured = configuredModels();
      const selected = selectedModelValues();
      let gptModel = selected.find(isGptModelValue);
      if (!gptModel) {
        const gptChoice = configured.find((model) => isGptModelValue(`${model.providerId}|${model.modelId}`));
        if (gptChoice) gptModel = `${gptChoice.providerId}|${gptChoice.modelId}`;
      }
      if (!gptModel) throw new Error('至少需要一个 GPT/OpenAI 模型作为大脑');
      let brainModel = gptModel;
      let brainAgent;
      try {
        brainAgent = await ensureRoleAgent(['plan', '方案制定', '大脑', 'spark'], brainModel, roleDefaults('plan'), name, true);
      } catch (gptError) {
        const fallback = configured.find((model) => !isGptModelValue(`${model.providerId}|${model.modelId}`));
        if (!fallback) throw new Error(`大脑不可用，且没有备用模型：${gptError.message}`);
        brainModel = `${fallback.providerId}|${fallback.modelId}`;
        brainAgent = await ensureRoleAgent(['plan', '方案制定', '大脑', 'spark'], brainModel, roleDefaults('plan'), name, true);
        B.toast(`GPT 不可用，已用 ${fallback.providerName} / ${fallback.modelName} 当大脑`);
      }
      const memberModels = [...new Set([...selected, gptModel, brainModel])].filter((value) => value && value !== brainModel);
      const memberAgents = [];
      for (const modelValue of memberModels) {
        const agent = await ensureRoleAgent(['build', '代码实现', '成员', 'code'], modelValue, roleDefaults('build'), name, true);
        memberAgents.push(agent);
      }
      const members = [
        { agentId: brainAgent.id, projectRole: 'planner', isLead: true, enabled: true, priority: 100 },
        ...memberAgents.map((agent, index) => ({ agentId: agent.id, projectRole: 'member', isLead: false, enabled: true, priority: 90 - index })),
      ];
      const badTemporaryNames = members
        .map((member) => (settings.agents || []).find((agent) => agent.id === member.agentId)?.name || '')
        .filter((memberName) => /·\s*成员\s*\d*\s*$/.test(memberName));
      if (badTemporaryNames.length)
        throw new Error('建群已中止：成员名称仍是临时编号，请先在设置里准备真实成员。');
      const baseTeamName = `${name} · 群团队`;
      let teamName = baseTeamName;
      let teamSuffix = 2;
      while ((settings.teams || []).some((team) => team.name === teamName)) teamName = `${baseTeamName} ${teamSuffix++}`;
      const teamResponse = await api('/api/settings/teams', { method: 'POST', body: JSON.stringify({ name: teamName, description: '项目群聊：大脑 + 待分配成员', members }) });
      const team = teamResponse.team;
      const projectResponse = await api('/api/projects', { method: 'POST', body: JSON.stringify({ name, description: '项目群聊', teamId: team.id, leadAgentId: brainAgent.id, ...(rootPath ? { rootPath, initGit } : {}) }) });
      document.querySelector('#newDialog').close();
      const createdId = projectResponse.project?.id;
      if (createdId) {
        B.activeId = createdId;
        localStorage.setItem('mdcActiveGroup', createdId);
      }
      settings = await attachTeams(await api('/api/settings'));
      await loadAll();
      B.toast('项目群已创建 · ' + (projectResponse.project?.name || name));
    } catch (cause) {
      error.textContent = cause.message;
      error.classList.add('show');
    } finally {
      if (button) { button.disabled = false; button.textContent = '创建群聊'; }
    }
  }
  function openSettingsPage(event) {
    if (event) { event.preventDefault(); event.stopImmediatePropagation(); }
    window.location.href = '/settings.html';
  }
  async function openRules(event) {
    if (event) { event.preventDefault(); event.stopImmediatePropagation(); }
    let dialog = document.querySelector('#rulesDialog');
    if (!dialog) {
      dialog = document.createElement('dialog');
      dialog.id = 'rulesDialog';
      dialog.innerHTML = '<div class="dialog" style="width:min(640px,calc(100vw - 30px))"><div class="dialog-head"><div><h2>规则经验</h2><p>工程规则、踩坑经验与命中记录；由本机 Supervisor 提供。</p></div><button class="x" type="button" aria-label="关闭"><svg class="ic"><use href="#i-close"></use></svg></button></div><div id="rulesBody"></div><div class="dialog-actions"><button class="btn" id="rulesClose" type="button">关闭</button></div></div>';
      document.body.appendChild(dialog);
      dialog.querySelector('.x').addEventListener('click', () => dialog.close());
      dialog.querySelector('#rulesClose').addEventListener('click', () => dialog.close());
    }
    if (!dialog.open) dialog.showModal();
    const body = dialog.querySelector('#rulesBody');
    body.innerHTML = '<div class="empty" style="padding:16px">正在读取规则经验…</div>';
    try {
      const data = await api('/api/rules');
      const rules = (data.rules || []).slice(0, 12);
      const errors = (data.errors || []).slice(0, 8);
      body.innerHTML = `<div style="display:grid;grid-template-columns:repeat(3,1fr);gap:6px;margin-bottom:10px">${[['规则', (data.rules || []).length], ['经验/错误', (data.errors || []).length], ['命中', (data.hits || []).length]].map(([label, value]) => `<div style="background:#f5faf6;border:1px solid #e1ece5;border-radius:8px;padding:8px"><small style="display:block;color:#8a9f90;font-size:9px">${label}</small><b style="font-size:16px;color:#2d5743">${value}</b></div>`).join('')}</div><div class="note">规则</div><div style="display:grid;gap:4px;margin-top:4px">${rules.length ? rules.map((rule) => `<div class="test"><span class="mark">✓</span><span class="name">${esc(rule.title || rule.name || rule.id)}</span><span class="dur">${esc(rule.status || 'ACTIVE')}</span></div>`).join('') : '<div class="empty" style="padding:5px">暂无规则</div>'}</div><div class="note" style="margin-top:10px">经验 / 错误</div><div style="display:grid;gap:4px;margin-top:4px">${errors.length ? errors.map((error) => `<div class="test"><span class="mark fail">!</span><span class="name">${esc(error.title)} — ${esc(error.description || '')}</span><span class="dur">${esc(error.status || '')}</span></div>`).join('') : '<div class="empty" style="padding:5px">暂无经验记录</div>'}</div><div class="note" style="margin-top:10px">记录一条经验</div><div style="display:grid;gap:5px;margin-top:4px"><input id="ruleTitle" class="field" style="margin:0" placeholder="标题"><textarea id="ruleDescription" class="field" style="margin:0;min-height:52px" placeholder="踩坑 / 经验描述"></textarea><div><button class="btn primary" id="ruleSave" type="button" style="font-size:9px">保存经验</button> <span id="ruleStatus" style="font-size:9px;color:#82998a"></span></div></div>`;
      document.querySelector('#ruleSave')?.addEventListener('click', async (click) => {
        click.preventDefault(); click.stopImmediatePropagation();
        const title = document.querySelector('#ruleTitle').value.trim();
        const description = document.querySelector('#ruleDescription').value.trim();
        if (!title || !description) return;
        try {
          await api('/api/rules/errors', { method: 'POST', body: JSON.stringify({ title, description, source: 'user' }) });
          B.toast('经验已记录');
          await openRules();
        } catch (error) { const status = document.querySelector('#ruleStatus'); if (status) status.textContent = '失败：' + error.message; }
      }, true);
    } catch (error) { body.innerHTML = `<div class="blocked">${ic('alert')}<div>规则经验读取失败：${esc(error.message)}</div></div>`; }
  }
  async function openArchiveBin(event) {
    if (event) { event.preventDefault(); event.stopImmediatePropagation(); }
    let dialog = document.querySelector('#archiveDialog');
    if (!dialog) {
      dialog = document.createElement('dialog');
      dialog.id = 'archiveDialog';
      dialog.innerHTML = '<div class="dialog" style="width:min(600px,calc(100vw - 30px))"><div class="dialog-head"><div><h2>归档箱</h2><p>归档只会隐藏群聊；源码、任务和历史都保留，可以恢复继续做。</p></div><button class="x" type="button" aria-label="关闭"><svg class="ic"><use href="#i-close"></use></svg></button></div><div id="archiveBody"></div><div class="dialog-actions"><button class="btn primary" id="archiveClose" type="button">关闭</button></div></div>';
      document.body.appendChild(dialog);
      dialog.querySelector('.x').addEventListener('click', () => dialog.close());
      dialog.querySelector('#archiveClose').addEventListener('click', () => dialog.close());
    }
    if (!dialog.open) dialog.showModal();
    const body = dialog.querySelector('#archiveBody');
    body.innerHTML = '<div class="empty" style="padding:16px">正在读取归档…</div>';
    try {
      const result = await api('/api/projects?size=100&includeArchived=1');
      const archived = (result.items || []).filter((project) => project.archived);
      body.innerHTML = archived.length ? archived.map((project) => `<div class="test" style="align-items:center"><span class="mark" style="color:#8da091">▣</span><span class="name"><b>${esc(project.name)}</b><small style="display:block;color:#91a397;font-size:8px">${esc(project.rootPath || '源码目录未记录')}</small></span><button class="btn" data-restore="${esc(project.id)}" type="button" style="font-size:9px;padding:4px 7px">恢复</button></div>`).join('') : '<div class="empty" style="padding:10px">归档箱是空的。</div>';
      body.querySelectorAll('[data-restore]').forEach((button) => button.addEventListener('click', async (click) => {
        click.preventDefault(); click.stopImmediatePropagation();
        try {
          await api(`/api/projects/${encodeURIComponent(button.dataset.restore)}/restore`, { method: 'POST', body: '{}' });
          dialog.close();
          await loadAll();
          B.toast('项目已恢复，可以继续做');
        } catch (error) { B.toast('恢复失败：' + error.message); }
      }, true));
    } catch (error) { body.innerHTML = `<div class="blocked">${ic('alert')}<div>归档读取失败：${esc(error.message)}</div></div>`; }
  }
  async function openPlanChangeDialog(event) {
    if (event) { event.preventDefault(); event.stopImmediatePropagation(); }
    const group = B.groups.find((g) => g.id === B.activeId);
    if (!group?.projectId) return;
    let dialog = document.querySelector('#planChangeDialog');
    if (!dialog) {
      dialog = document.createElement('dialog');
      dialog.id = 'planChangeDialog';
      dialog.innerHTML = '<div class="dialog" style="width:min(620px,calc(100vw - 30px))"><div class="dialog-head"><div><h2>计划变更申请</h2><p>主计划已锁定。只能申请加“小项”，需规划明确同意后才会生成子任务。</p></div><button class="x" type="button" aria-label="关闭"><svg class="ic"><use href="#i-close"></use></svg></button></div><div id="planChangeBody"></div><div class="dialog-actions"><button class="btn" id="planChangeClose" type="button">关闭</button></div></div>';
      document.body.appendChild(dialog);
      dialog.querySelector('.x').addEventListener('click', () => dialog.close());
      dialog.querySelector('#planChangeClose').addEventListener('click', () => dialog.close());
    }
    if (!dialog.open) dialog.showModal();
    const body = dialog.querySelector('#planChangeBody');
    body.innerHTML = '<div class="empty" style="padding:12px">正在读取变更申请…</div>';
    try {
      const data = await api(`/api/projects/${encodeURIComponent(group.projectId)}/plan-changes`);
      const pending = (data.requests || []).filter((item) => item.status === 'pending');
      const approved = (data.requests || []).filter((item) => item.status === 'approved');
      body.innerHTML = `<div class="note">申请加一个小项</div><div style="display:grid;gap:5px;margin-top:5px"><input id="pcTitle" class="field" style="margin:0" placeholder="小项标题"><textarea id="pcDesc" class="field" style="margin:0;min-height:52px" placeholder="具体要做什么"></textarea><input id="pcReason" class="field" style="margin:0" placeholder="为什么必须现在加？"></div><div class="row" style="margin-top:7px"><button class="btn primary" id="pcSubmit" type="button" style="font-size:9px">提交规划审批</button><span id="pcStatus" class="status" style="font-size:9px"></span></div><div class="note" style="margin-top:11px">待审批</div><div style="display:grid;gap:4px;margin-top:4px">${pending.length ? pending.map((item) => `<div class="test" style="align-items:center"><span class="mark" style="color:#b58b42">?</span><span class="name"><b>${esc(item.title)}</b><small style="display:block;color:#91a397;font-size:8px">${esc(item.description)}</small></span><button class="btn" data-plan-approve="${esc(item.id)}" type="button" style="font-size:8px;padding:3px 5px">提交给规划者审批</button></div>`).join('') : '<div class="empty" style="padding:5px">没有待审批申请。</div>'}</div>${approved.length ? `<div class="note" style="margin-top:9px">已批准子项</div><div style="display:grid;gap:4px;margin-top:4px">${approved.map((item) => `<div class="test"><span class="mark">✓</span><span class="name">${esc(item.title)}<small style="display:block;color:#91a397;font-size:8px">已生成子项</small></span></div>`).join('')}</div>` : ''}`;
      document.querySelector('#pcSubmit')?.addEventListener('click', async (click) => {
        click.preventDefault(); click.stopImmediatePropagation();
        const title = document.querySelector('#pcTitle').value.trim();
        const description = document.querySelector('#pcDesc').value.trim();
        const reason = document.querySelector('#pcReason').value.trim();
        if (!title || !description) { document.querySelector('#pcStatus').textContent = '标题和说明必填'; return; }
        try {
          await api(`/api/projects/${encodeURIComponent(group.projectId)}/plan-changes`, { method: 'POST', body: JSON.stringify({ title, description, reason }) });
          B.toast('已提交，等待规划审批');
          await openPlanChangeDialog();
        } catch (error) { document.querySelector('#pcStatus').textContent = '失败：' + error.message; }
      }, true);
      body.querySelectorAll('[data-plan-approve]').forEach((button) => button.addEventListener('click', async (click) => {
        click.preventDefault(); click.stopImmediatePropagation();
        try {
          const result = await api(`/api/projects/${encodeURIComponent(group.projectId)}/plan-changes/${encodeURIComponent(button.dataset.planApprove)}/approve`, { method: 'POST', body: '{}' });
          dialog.close();
          await loadAll();
          B.toast(result.approved ? '规划者已批准，子项已生成' : '规划者拒绝：' + (result.reason || '申请范围不符合'));
        } catch (error) { B.toast('规划审批失败：' + error.message); }
      }, true));
      body.querySelectorAll('[data-plan-reject]').forEach((button) => button.addEventListener('click', async (click) => {
        click.preventDefault(); click.stopImmediatePropagation();
        try {
          await api(`/api/projects/${encodeURIComponent(group.projectId)}/plan-changes/${encodeURIComponent(button.dataset.planReject)}/reject`, { method: 'POST', body: JSON.stringify({ confirmed: true, approver: 'planner' }) });
          B.toast('申请已拒绝');
          await openPlanChangeDialog();
        } catch (error) { B.toast('拒绝失败：' + error.message); }
      }, true));
    } catch (error) { body.innerHTML = `<div class="blocked">${ic('alert')}<div>变更申请读取失败：${esc(error.message)}</div></div>`; }
  }
  async function openSoftwareReport(event) {
    if (event) { event.preventDefault(); event.stopImmediatePropagation(); }
    const group = B.groups.find((g) => g.id === B.activeId);
    if (!group?.projectId) return;
    let dialog = document.querySelector('#softwareReportDialog');
    if (!dialog) {
      dialog = document.createElement('dialog');
      dialog.id = 'softwareReportDialog';
      dialog.innerHTML = '<div class="dialog" style="width:min(580px,calc(100vw - 30px))"><div class="dialog-head"><div><h2>提交改进建议</h2><p>提交给建议群；只讨论方案，不修改软件源码。</p></div><button class="x" type="button" aria-label="关闭"><svg class="ic"><use href="#i-close"></use></svg></button></div><div style="display:grid;gap:6px;margin-top:8px"><input id="srTitle" class="field" style="margin:0" placeholder="改进建议标题"><textarea id="srDesc" class="field" style="margin:0;min-height:80px" placeholder="现象、建议、期望结果"></textarea><select id="srArea" class="field" style="margin:0;font-size:10px"><option value="ui">界面 UI</option><option value="function">功能改进</option><option value="performance">性能/稳定性</option><option value="other">其他建议</option></select><div class="row"><button class="btn primary" id="srSubmit" type="button">提交给建议群</button><span id="srStatus" class="status" style="font-size:9px"></span></div></div><div class="dialog-actions"><button class="btn" id="srClose" type="button">关闭</button></div></div>';
      document.body.appendChild(dialog);
      dialog.querySelector('.x').addEventListener('click', () => dialog.close());
      dialog.querySelector('#srClose').addEventListener('click', () => dialog.close());
    }
    if (!dialog.open) dialog.showModal();
    const status = dialog.querySelector('#srStatus');
    dialog.querySelector('#srTitle').value = '';
    dialog.querySelector('#srDesc').value = '';
    dialog.querySelector('#srSubmit').onclick = async (click) => {
      click.preventDefault();
      const title = dialog.querySelector('#srTitle').value.trim();
      const description = dialog.querySelector('#srDesc').value.trim();
      if (!title || !description) { status.textContent = '标题和说明必填'; return; }
      try {
        await api(`/api/projects/${encodeURIComponent(group.projectId)}/software-reports`, { method: 'POST', body: JSON.stringify({ title, description, area: dialog.querySelector('#srArea').value }) });
        dialog.close();
        B.toast('改进建议已提交给建议群');
      } catch (error) { status.textContent = '失败：' + error.message; }
    };
  }
  async function openSoftwareReportList(event) {
    if (event) { event.preventDefault(); event.stopImmediatePropagation(); }
    const group = B.groups.find((g) => g.id === B.activeId);
    if (!group?.projectId) return;
    let dialog = document.querySelector('#softwareReportListDialog');
    if (!dialog) {
      dialog = document.createElement('dialog');
      dialog.id = 'softwareReportListDialog';
      dialog.innerHTML = '<div class="dialog" style="width:min(680px,calc(100vw - 30px))"><div class="dialog-head"><div><h2>建议记录</h2><p>普通群看自己提交的建议；建议群看收到的建议和处理状态。</p></div><button class="x" type="button" aria-label="关闭"><svg class="ic"><use href="#i-close"></use></svg></button></div><div id="softwareReportList"></div><div class="dialog-actions"><button class="btn" id="srListClose" type="button">关闭</button></div></div>';
      document.body.appendChild(dialog);
      dialog.querySelector('.x').addEventListener('click', () => dialog.close());
      dialog.querySelector('#srListClose').addEventListener('click', () => dialog.close());
    }
    if (!dialog.open) dialog.showModal();
    const body = dialog.querySelector('#softwareReportList');
    body.innerHTML = '<div class="empty" style="padding:12px">正在读取…</div>';
    try {
      const result = await api(`/api/projects/${encodeURIComponent(group.projectId)}/software-reports`);
      body.innerHTML = (result.reports || []).length ? result.reports.slice().reverse().map((report) => {
        const items = Array.isArray(report.items) ? report.items : [];
        const done = items.filter((item) => item.done).length;
        const statusText = report.status === 'resolved' ? (report.noChange ? '无需修改' : '已处理') : report.status === 'processing' ? '处理中' : '待处理';
        return `<div class="test" style="align-items:flex-start"><span class="mark" style="color:${report.status === 'resolved' ? '#4d9b70' : '#b58b42'}">${report.status === 'resolved' ? '✓' : '!'}</span><span class="name"><b>${esc(report.title)}</b><small style="display:block;color:#91a397;font-size:8px">来源：${esc(report.sourceProjectName)} · ${esc(report.area)} · ${statusText}${items.length ? ` · 清单 ${done}/${items.length}` : ''}</small><small style="display:block;color:#607b6b;font-size:9px;margin-top:2px">${esc(report.description)}</small>${report.resolution ? `<small style="display:block;color:#4d7d62;font-size:9px;margin-top:2px">处理：${esc(report.resolution)}</small>` : ''}</span></div>`;
      }).join('') : '<div class="empty" style="padding:8px">还没有改进建议。</div>';
    } catch (error) { body.innerHTML = `<div class="blocked">${ic('alert')}<div>读取失败：${esc(error.message)}</div></div>`; }
  }
  async function openLeadershipQueue(event) {
    if (event) { event.preventDefault(); event.stopImmediatePropagation(); }
    const leadership = B.groups.find((group) => group.suggestion) || B.groups.find((group) => group.leadership);
    if (!leadership?.projectId) { B.toast('还没有建议群'); return; }
    let dialog = document.querySelector('#leadershipQueueDialog');
    if (!dialog) {
      dialog = document.createElement('dialog');
      dialog.id = 'leadershipQueueDialog';
      dialog.innerHTML = '<div class="dialog" style="width:min(700px,calc(100vw - 30px))"><div class="dialog-head"><div><h2>建议群 · 软件改进建议</h2><p>其他群大脑提交建议；这里只讨论方案，不修改软件源码。</p></div><button class="x" type="button" aria-label="关闭"><svg class="ic"><use href="#i-close"></use></svg></button></div><div id="leadershipQueueBody"></div><div class="dialog-actions"><button class="btn" id="queueClose" type="button">关闭</button></div></div>';
      document.body.appendChild(dialog);
      dialog.querySelector('.x').addEventListener('click', () => dialog.close());
      dialog.querySelector('#queueClose').addEventListener('click', () => dialog.close());
    }
    if (!dialog.open) dialog.showModal();
    const body = dialog.querySelector('#leadershipQueueBody');
    const refresh = async () => {
      body.innerHTML = '<div class="empty" style="padding:12px">正在读取队列…</div>';
      try {
        const result = await api(`/api/projects/${encodeURIComponent(leadership.projectId)}/software-reports`);
        const reports = result.reports || [];
        const processing = result.processing;
        const queued = reports.filter((item) => item.status === 'queued').sort((a, b) => (a.queuePosition || 0) - (b.queuePosition || 0));
        const resolved = reports.filter((item) => item.status === 'resolved').slice(-5).reverse();
        const itemRows = (processing?.items || []).map((item) => `<label style="display:flex;align-items:flex-start;gap:6px;font-size:10px;color:#587362;margin-top:4px"><input type="checkbox" data-check-item="${esc(item.id)}" ${item.done ? 'checked' : ''} style="width:auto;margin-top:2px"><span>${esc(item.text)}</span></label>`).join('');
        body.innerHTML = `${processing ? `<div class="note">正在讨论</div><div class="test" style="align-items:flex-start"><span class="mark" style="color:#b58b42">▶</span><span class="name"><b>${esc(processing.title)}</b><small style="display:block;color:#91a397;font-size:8px">来源：${esc(processing.sourceProjectName)} · 提交人：${esc(processing.reportedBy || '提交人')}</small><small style="display:block;color:#607b6b;font-size:9px;margin-top:3px">${esc(processing.description)}</small></span></div>${itemRows ? `<div style="margin-top:8px"><b style="font-size:10px;color:#476854">整改清单（勾选后自动回执原群并 @ 大脑）</b>${itemRows}</div>` : ''}<textarea id="queueChecklist" class="field" style="min-height:64px;margin-top:8px" placeholder="每行一条整改项，例如：\n1. 修复登录按钮无响应\n2. 补充错误提示">${(processing.items || []).map((item) => item.text).join('\n')}</textarea><div class="row" style="margin-top:5px"><button class="btn primary" id="queueSaveChecklist" type="button">保存整改清单</button><button class="btn" id="queueResolve" type="button">全部完成并回执</button><span id="queueStatus" class="status" style="font-size:9px"></span></div>` : `<div class="empty" style="padding:6px">当前没有处理中的建议。</div>${queued.length ? '<div class="note" style="margin-top:8px">排队中</div>' : ''}`}<div style="display:grid;gap:4px;margin-top:5px">${queued.map((item) => `<div class="test"><span class="mark" style="color:#8a9f90">${item.queuePosition || '-'}</span><span class="name"><b>${esc(item.title)}</b><small style="display:block;color:#91a397;font-size:8px">来源：${esc(item.sourceProjectName)} · ${esc(item.reportedBy || '提交人')}</small></span></div>`).join('')}</div>${!processing && queued.length ? '<div class="row" style="margin-top:7px"><button class="btn primary" id="queueProcessNext" type="button">处理下一条</button></div>' : ''}${resolved.length ? `<div class="note" style="margin-top:10px">最近已处理</div><div style="display:grid;gap:4px;margin-top:4px">${resolved.map((item) => `<div class="test"><span class="mark">✓</span><span class="name">${esc(item.title)}<small style="display:block;color:#91a397;font-size:8px">${esc(item.sourceProjectName)} · 已回执</small></span></div>`).join('')}</div>` : ''}`;
        body.querySelector('#queueProcessNext')?.addEventListener('click', async (click) => {
          click.preventDefault(); click.stopImmediatePropagation();
          const next = queued[0];
          if (!next) return;
          try {
            await api(`/api/projects/${encodeURIComponent(leadership.projectId)}/software-reports/${encodeURIComponent(next.id)}/process`, { method: 'POST', body: '{}' });
            B.toast('开始处理：' + next.title);
            await refresh();
          } catch (error) { B.toast('取队列失败：' + error.message); }
        }, true);
        body.querySelector('#queueNoChange')?.addEventListener('click', async (click) => {
          click.preventDefault(); click.stopImmediatePropagation();
          const reason = String(document.querySelector('#queueNoChangeReason')?.value || '').trim();
          if (!reason) { document.querySelector('#queueStatus').textContent = '请填写不需要修改的理由'; return; }
          try {
            await api(`/api/projects/${encodeURIComponent(leadership.projectId)}/software-reports/${encodeURIComponent(processing.id)}/dismiss`, { method: 'POST', body: JSON.stringify({ reason }) });
            B.toast('已记录无需修改，并已 @ 原群大脑');
            await refresh();
          } catch (error) { document.querySelector('#queueStatus').textContent = '回执失败：' + error.message; }
        }, true);
        body.querySelector('#queueSaveChecklist')?.addEventListener('click', async (click) => {
          click.preventDefault(); click.stopImmediatePropagation();
          const lines = String(document.querySelector('#queueChecklist')?.value || '').split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
          if (!lines.length) { document.querySelector('#queueStatus').textContent = '至少写一条整改项'; return; }
          try {
            await api(`/api/projects/${encodeURIComponent(leadership.projectId)}/software-reports/${encodeURIComponent(processing.id)}/checklist`, { method: 'POST', body: JSON.stringify({ items: lines }) });
            B.toast('整改清单已保存；线下交给 Codex/DeepSeek 处理');
            await refresh();
          } catch (error) { document.querySelector('#queueStatus').textContent = '保存失败：' + error.message; }
        }, true);
        body.querySelectorAll('[data-check-item]').forEach((checkbox) => checkbox.addEventListener('change', async () => {
          try {
            await api(`/api/projects/${encodeURIComponent(leadership.projectId)}/software-reports/${encodeURIComponent(processing.id)}/check`, { method: 'POST', body: JSON.stringify({ itemId: checkbox.dataset.checkItem, done: checkbox.checked }) });
            B.toast(checkbox.checked ? '已勾选，回执已发回原群并 @ 大脑' : '已取消勾选');
            await refresh();
          } catch (error) { B.toast('勾选失败：' + error.message); }
        }, true));
        body.querySelector('#queueResolve')?.addEventListener('click', async (click) => {
          click.preventDefault(); click.stopImmediatePropagation();
          try {
            await api(`/api/projects/${encodeURIComponent(leadership.projectId)}/software-reports/${encodeURIComponent(processing.id)}/complete-all`, { method: 'POST', body: JSON.stringify({ by: 'dashboard' }) });
            B.toast('整改清单已全部完成并回执');
            await refresh();
          } catch (error) { document.querySelector('#queueStatus').textContent = '回执失败：' + error.message; }
        }, true);
      } catch (error) { body.innerHTML = `<div class="blocked">${ic('alert')}<div>队列读取失败：${esc(error.message)}</div></div>`; }
    };
    await refresh();
  }
  function installUiFixes() {
    document.title = 'Multi';
    document.querySelector('#taskMode')?.classList.remove('active');
    if (document.querySelector('#mdcUiFixes')) return;
    const style = document.createElement('style');
    style.id = 'mdcUiFixes';
    style.textContent = `
      .strip,.strip-left,.strip-right,.foot-hints{display:none!important}
      .context{display:none!important}
      
      body{padding:10px!important;align-items:stretch!important}
      .app{width:100%!important;max-width:none!important;height:calc(100vh - 20px)!important;min-height:600px!important;margin:0!important}
      .global-quota-bar{width:100%;display:flex;align-items:center;gap:6px;flex-wrap:wrap;padding:4px 8px;margin:0 0 6px;border:1px solid #d8e7dd;border-radius:8px;background:rgba(250,253,251,.92);box-shadow:0 2px 8px rgba(31,70,49,.04);font-size:10px;color:#42614f}
      .global-quota-bar .gq-title{font-size:9px;font-weight:800;color:#2d6a4d;letter-spacing:.08em;padding-right:3px}
      .global-quota-bar .gq-chip{border:1px solid #dce9e1;background:#f7fbf8;border-radius:999px;padding:2px 7px;white-space:nowrap}
      .global-quota-bar .gq-chip[data-tone="ok"]{color:#2b6b4d;border-color:#cfe5d7;background:#f0f9f3}
      .global-quota-bar .gq-chip[data-tone="warn"]{color:#9a651f;border-color:#ecd7ae;background:#fff9ec}
      .global-quota-bar .gq-chip[data-tone="off"]{color:#8a9a90;background:#f7f8f7}
      .global-quota-bar .gq-refresh{margin-left:auto;border:1px solid #cfe3d7;border-radius:6px;background:#eef8f2;color:#2c6b4f;padding:2px 7px;font-size:9px;font-weight:700}
      body.has-global-quota .app{height:calc(100vh - 54px)!important}
      .quota-line{display:flex;align-items:center;gap:7px;padding:5px 0;border-bottom:1px dashed #e5eee8;font-size:10px}
      .quota-line:last-child{border-bottom:0}
      .quota-name{display:grid;min-width:0;flex:1}.quota-name b{font-size:10px;color:#42614f;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.quota-name small{font-size:8px;color:#91a397;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
      .quota-value{font-size:9px;font-weight:750;color:#8b9b90;text-align:right;white-space:nowrap}.quota-value.ok{color:#2b6b4d}.quota-value.off{color:#a27b45}
      .brand-sub{font-size:10px}.caption{font-size:10px}.group-name{font-size:13px}.group-last{font-size:11px}.group-models,.group-time{font-size:10px}.mini-count{font-size:9px}
      .api-copy b{font-size:12px}.api-copy small{font-size:10px}.btn{font-size:12px}.search input{font-size:12px}
      .subline{font-size:11px}.context{font-size:11px}.context .ctx-state{font-size:10px}.day{font-size:10px}
      .meta{font-size:10px}.meta b{font-size:11px}.role-tag,.model-tag{font-size:9px}.bubble{font-size:13px}.quote{font-size:11px}
      .task-name{font-size:12px}.task-meta{font-size:10px}.task-btn{font-size:10px}.task-note{font-size:9px}.sys,.noapi{font-size:11px}
      .composer textarea{font-size:13px}.task-mode,.send{font-size:11px}.hint,.draft{font-size:9px}
      .kicker{font-size:9px}.step-copy b{font-size:12px}.step-copy small{font-size:10px}.step-state{font-size:9px}
      .step-item{font-size:10px}.step-item .item-copy b{font-size:10px}.step-item .item-copy small{font-size:9px}.step-item .item-state{font-size:9px}
      .plan-lock{font-size:9px}.usage-row{font-size:10px}.usage-row b{font-size:11px}.usage-model{font-size:9px}.usage-global{font-size:9px}
      .section-head b{font-size:12px}.section-head span,.section-head button{font-size:9px}.note{font-size:10px}
      #usageSummary{display:none!important}#usageNew{display:block!important}
    `;
    document.head.appendChild(style);
  }
  let usagePanelCache = { key: '', at: 0, providers: [] };
  async function renderUsageNew() {
    const section = document.querySelector('#usageSection');
    if (!section) return;
    let panel = document.querySelector('#usageNew');
    if (!panel) {
      panel = document.createElement('div');
      panel.id = 'usageNew';
      const old = document.querySelector('#usageSummary');
      if (old?.parentNode) old.parentNode.insertBefore(panel, old.nextSibling);
      else section.appendChild(panel);
    }
    const group = B.groups?.find((item) => item.id === B.activeId);
    if (!group?.projectId) { panel.innerHTML = '<div class="usage-global">还没有项目</div>'; return; }
    const cacheKey = group.id;
    if (usagePanelCache.key !== cacheKey || Date.now() - usagePanelCache.at > 30_000) {
      try {
        const token = await window.mdcAuth.getToken();
        const response = await fetch('/api/usage?limit=500', { headers: { 'x-mdc-token': token } });
        const payload = await response.json();
        const rows = payload.usage || [];
        const agentIds = new Set((group.members || []).filter((member) => !member.synthetic).map((member) => member.id));
        const taskIds = new Set(Object.keys(group.tasks || {}));
        const today = new Date().toLocaleDateString('en-CA');
        const providers = new Map();
        for (const usage of rows) {
          const belongs = usage.projectId === group.projectId
            || (usage.taskId && taskIds.has(usage.taskId))
            || (usage.agentId && agentIds.has(usage.agentId));
          if (!belongs) continue;
          const agent = (settings.agents || []).find((item) => item.id === usage.agentId);
          const provider = (settings.providers || []).find((item) => item.id === agent?.providerId)
            || (settings.providers || []).find((item) => item.kind === usage.provider);
          const providerName = provider?.name || usage.provider || '未知服务商';
          const modelName = usage.model || agent?.modelId || '未知模型';
          const text = `${providerName} ${provider?.kind || usage.provider || ''} ${modelName}`.toLowerCase();
          const unit = /workbuddy|work buddy/.test(text) || (/custom/.test(text) && /^(auto|glm|deepseek-v3)/.test(modelName.toLowerCase()))
            ? 'credits'
            : /doubao|豆包/.test(text) ? 'tokens'
              : /codex/.test(text) ? 'quota'
                : /openai|gpt|claude/.test(text) ? 'usd' : 'cny';
          const current = providers.get(providerName) || { provider: providerName, unit, calls: 0, tokens: 0, costUsd: 0, todayCalls: 0, todayTokens: 0, todayCostUsd: 0, models: new Set() };
          const calls = Number(usage.calls || 1);
          const tokens = Number(usage.totalTokens || 0);
          const cost = Number(usage.costUsd || 0);
          current.calls += calls; current.tokens += tokens; current.costUsd += cost;
          current.models.add(modelName);
          if (new Date(usage.createdAt || 0).toLocaleDateString('en-CA') === today) {
            current.todayCalls += calls; current.todayTokens += tokens; current.todayCostUsd += cost;
          }
          providers.set(providerName, current);
        }
        usagePanelCache = { key: cacheKey, at: Date.now(), providers: [...providers.values()].sort((a, b) => b.calls - a.calls) };
      } catch {
        usagePanelCache = { key: cacheKey, at: Date.now(), providers: [] };
      }
    }
    const providers = usagePanelCache.providers;
    const tokenText = (value) => Number(value || 0).toLocaleString('en-US');
    const amount = (item, today) => {
      const calls = today ? item.todayCalls : item.calls;
      const tokens = today ? item.todayTokens : item.tokens;
      const usd = today ? item.todayCostUsd : item.costUsd;
      if (item.unit === 'usd') return `$${Number(usd || 0).toFixed(6)}`;
      if (item.unit === 'cny') return `¥${(Number(usd || 0) * 7.2).toFixed(4)}`;
      if (item.unit === 'tokens') return `免费 ${tokenText(tokens)} tok`;
      if (item.unit === 'credits') return `积分计费 · ${calls} 次`;
      return `额度计费 · ${calls} 次`;
    };
    panel.innerHTML = providers.length
      ? `<div class="usage-models" style="border-top:0;padding-top:0">${providers.map((item) => `<div class="usage-model" style="align-items:center"><span style="display:flex;align-items:center;gap:6px;min-width:0"><img src="${esc(providerLogo(item.provider))}" alt="" style="width:24px;height:24px;object-fit:contain;border:1px solid #e4eee8;border-radius:7px;background:#fff;padding:2px;flex:none"><span style="min-width:0"><b style="display:block;color:#42614f;font-size:10px">${esc(item.provider)}</b><small style="display:block;font-size:8px;color:#91a397;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc([...item.models].join(' / '))}</small></span></span><b style="text-align:right;font-size:9px"><span style="color:#2b6b4d">今日 ${amount(item, true)}</span><small style="display:block;color:#91a397;font-size:8px">项目 ${amount(item, false)}</small></b></div>`).join('')}</div>`
      : '<div class="usage-global">本群还没有模型调用记录</div>';
    panel.insertAdjacentHTML('beforeend', '<div class="usage-global">金额单位与顶部服务商一致；人民币按 $1 ≈ ¥7.2 估算，积分/免费额度不折成人民币</div><div style="margin-top:7px"><a href="/usage.html" style="display:inline-block;border:1px solid #cfe3d7;border-radius:6px;background:#eef8f2;color:#2c6b4f;padding:4px 8px;font-size:9px;font-weight:700;text-decoration:none">查看全部群总统计 →</a></div>');
  }

  function agentScoreData(group) {
    const byAgent = new Map();
    for (const task of Object.values(group.tasks || {})) {
      const name = task.assignee?.name || task.agentName || '';
      if (!name) continue;
      const member = (group.members || []).find((item) => item.name === name || item.id === task.assignee?.id);
      const row = byAgent.get(name) || { name, provider: task.provider || member?.provider || '', model: task.model || member?.model || '', done: 0, blocked: 0, retries: 0, total: 0 };
      row.total += 1;
      if (['done', 'completed', 'merged', 'integrated'].includes(task.status)) row.done += 1;
      if (task.status === 'blocked') row.blocked += 1;
      if (Number(task.attempts || 0) > 1 || Number(task.repairCycles || 0) > 0) row.retries += 1;
      byAgent.set(name, row);
    }
    return [...byAgent.values()].map((row) => {
      const score = row.done > 0 ? Math.max(0, Math.min(100, 80 + row.done * 6 - row.blocked * 10 - row.retries * 3)) : null;
      return { ...row, score };
    }).sort((a, b) => (b.score ?? -1) - (a.score ?? -1) || a.name.localeCompare(b.name));
  }
  function crossProjectScoreHistory() {
    const rows = new Map();
    try {
      for (let i = 0; i < localStorage.length; i += 1) {
        const key = localStorage.key(i) || '';
        if (!key.startsWith('mdc.agentScores.v1.')) continue;
        const records = JSON.parse(localStorage.getItem(key) || '{}');
        for (const record of Object.values(records)) {
          if (!record || record.score === null || Number(record.done || 0) <= 0) continue;
          const identity = record.model ? `${record.provider || ''}|${record.model}` : record.name;
          const current = rows.get(identity) || { name: record.name, provider: record.provider || '', model: record.model || '', scoreSum: 0, weight: 0, done: 0, blocked: 0, retries: 0 };
          current.scoreSum += Number(record.score || 0) * Number(record.total || 1);
          current.weight += Number(record.total || 1);
          current.done += Number(record.done || 0);
          current.blocked += Number(record.blocked || 0);
          current.retries += Number(record.retries || 0);
          rows.set(identity, current);
        }
      }
    } catch { /* localStorage unavailable */ }
    return [...rows.values()].map((row) => ({ ...row, score: Math.round(row.scoreSum / Math.max(1, row.weight)) }))
      .sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
  }
  function agentScoreSummary(group) {
    const current = agentScoreData(group).filter((row) => row.score !== null);
    const history = crossProjectScoreHistory();
    const merged = new Map();
    for (const row of current) {
      const key = row.model ? `${row.provider || ''}|${row.model}` : row.name;
      merged.set(key, row);
    }
    for (const row of history) {
      const key = row.model ? `${row.provider || ''}|${row.model}` : row.name;
      if (!merged.has(key)) merged.set(key, row);
    }
    const rows = [...merged.values()].filter((row) => row.score !== null && row.score !== undefined);
    if (!rows.length) return '';
    return rows.map((row) => `${row.model || row.name} ${row.score}分（完成${row.done}/阻塞${row.blocked}/重试${row.retries}）`).join('；');
  }
  function renderAgentScores() {
    const list = document.querySelector('#agentScoreList');
    if (!list) return;
    const group = B.groups.find((item) => item.id === B.activeId);
    if (!group) { list.innerHTML = '<div class="empty" style="padding:7px">还没有项目</div>'; return; }
    const reviewer = (group.members || []).find((member) => member.role === 'reviewer' || member.projectRole === 'reviewer');
    const badge = document.querySelector('#scoreReviewer');
    if (badge) badge.textContent = `项目：${group.name}${reviewer ? ` · 审查：${reviewer.name}` : ''}`;
    const rows = agentScoreData(group);
    if (!rows.length) { list.innerHTML = '<div class="empty" style="padding:7px">任务完成后由审查 Agent 评分</div>'; return; }
    const key = `mdc.agentScores.v1.${group.projectId || group.id}`;
    try {
      const previous = JSON.parse(localStorage.getItem(key) || '{}');
      let changed = false;
      for (const row of rows) {
        if (row.score === null) continue;
        const stamp = `${row.score}|${row.done}|${row.blocked}|${row.retries}`;
        if (previous[row.name]?.stamp !== stamp) {
          previous[row.name] = { score: row.score, done: row.done, blocked: row.blocked, retries: row.retries, total: row.total, provider: row.provider, model: row.model, at: new Date().toISOString(), stamp };
          changed = true;
        }
      }
      if (changed) localStorage.setItem(key, JSON.stringify(previous));
    } catch { /* localStorage unavailable */ }
    list.innerHTML = rows.map((row) => {
      const scored = row.score !== null;
      const tone = !scored ? '#9aada0' : row.score >= 90 ? '#2b6b4d' : row.score >= 75 ? '#8a6a2f' : '#a05247';
      const width = scored ? Math.max(4, Math.min(100, row.score)) : 0;
      return `<div style="padding:5px 0;border-bottom:1px solid #edf4ef"><div style="display:flex;align-items:center;gap:5px"><b style="font-size:10px;color:#42614f;flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(row.name)}</b><b style="font-size:13px;color:${tone}">${scored ? row.score : '—'}</b><small style="font-size:8px;color:#91a397">${scored ? '分' : '暂无'}</small></div><div style="height:4px;border-radius:99px;background:#edf4ef;margin:3px 0 2px"><i style="display:block;height:100%;width:${width}%;border-radius:99px;background:${tone}"></i></div><small style="font-size:8px;color:#82988a">${scored ? `完成 ${row.done} · 阻塞 ${row.blocked} · 重试 ${row.retries}` : '还没有任务记录'}</small></div>`;
    }).join('');
  }
  function installQuotaDockTab() {
    const inspector = document.querySelector('.inspector');
    if (!inspector || document.querySelector('#quotaDockTab')) return;
    inspector.style.position = 'relative';
    const tab = document.createElement('button');
    tab.id = 'quotaDockTab';
    tab.type = 'button';
    tab.textContent = '额度面板';
    tab.title = '展开额度面板';
    tab.style.cssText = 'position:absolute;top:7px;right:48px;z-index:30;display:none;align-items:center;justify-content:center;height:28px;min-width:86px;padding:0 12px;border:1px solid #1e5a43;border-radius:8px;background:linear-gradient(145deg,#2f8b64,#1f6249);color:#fff;font-size:10px;font-weight:800;letter-spacing:.02em;cursor:pointer;box-shadow:0 4px 12px rgba(24,78,56,.28)';
    tab.addEventListener('click', () => { window.mdcDesktop?.expandQuota?.(); });
    inspector.appendChild(tab);
    window.addEventListener('mdc-quota-collapsed', (event) => {
      tab.style.display = event.detail ? 'inline-flex' : 'none';
    });
  }
  function installAgentScorePanel() {
    const inspector = document.querySelector('.inspector');
    if (!inspector || document.querySelector('#agentScoreSection')) return;
    const history = inspector.querySelector('.history');
    const historySection = history?.closest('.section') || null;
    const section = document.createElement('div');
    section.className = 'section';
    section.id = 'agentScoreSection';
    section.style.display = 'none';
    section.innerHTML = '<div class="section-head"><b>AI 审查评分</b><span id="scoreReviewer">等待审查 Agent</span></div><div id="agentScoreList"><div class="empty" style="padding:7px">任务完成后由审查 Agent 评分</div></div>';
    if (historySection) inspector.insertBefore(section, historySection); else inspector.appendChild(section);
    renderAgentScores();
    setInterval(renderAgentScores, 1800);
    document.addEventListener('click', () => setTimeout(renderAgentScores, 80), true);
  }
  function updateConfirmPlanButton() {
    const button = document.querySelector('#confirmPlan');
    if (!button) return;
    const group = B.groups.find((item) => item.id === B.activeId);
    if (!group?.projectId || group.suggestion || group.workStarted) { button.hidden = true; return; }
    const lastUser = [...(group.messages || [])].reverse().find((message) => message.kind === 'user');
    const draft = document.querySelector('#input')?.value.trim() || '';
    button.hidden = !(lastUser?.text || draft);
    button.textContent = '开始分配任务';
  }
  window.__mdcUpdateConfirmPlan = updateConfirmPlanButton;
  function installCommanderButton() {
    const taskButton = document.querySelector('#taskMode');
    if (!taskButton || document.querySelector('#confirmPlan')) return;
    taskButton.insertAdjacentHTML('afterend', '<button class="task-mode" id="confirmPlan" type="button" title="先检查各模型额度，再按需求分配任务" style="border-color:#b9d9c5;background:#e8f5ed;color:#246246;font-weight:750">开始分配任务</button>');
    document.querySelector('#confirmPlan').addEventListener('click', async (event) => {
      event.preventDefault(); event.stopImmediatePropagation();
      const group = B.groups.find((item) => item.id === B.activeId);
      if (!group?.projectId) { B.toast('还没有项目群'); return; }
      const lastUser = [...(group.messages || [])].reverse().find((message) => message.kind === 'user');
      const input = document.querySelector('#input');
      const goal = String(lastUser?.text || input?.value || '').trim();
      if (!goal) { B.toast('先在群里讨论并输入方案，再确认分配'); return; }
      const button = document.querySelector('#confirmPlan');
      button.disabled = true; button.textContent = '检查各模型额度中…';
      try {
        const preview = await api(`/api/projects/${encodeURIComponent(group.projectId)}/assign`, {
          method: 'POST', body: JSON.stringify({ goal, preview: true }),
        });
        openAssignmentPreview(group, goal, preview);
      } catch (error) {
        B.toast('额度检查失败：' + error.message);
      } finally {
        button.disabled = false; button.textContent = '开始分配任务';
      }
    }, true);
  }
  function openAssignmentPreview(group, goal, firstPreview) {
    let dialog = document.querySelector('#assignPreviewDialog');
    if (!dialog) {
      dialog = document.createElement('dialog');
      dialog.id = 'assignPreviewDialog';
      dialog.innerHTML = '<div class="dialog" style="width:min(680px,calc(100vw - 26px));max-height:86vh;overflow:auto"><div class="dialog-head"><div><h2>确认开始工作</h2><p>先检查每个模型的额度与能力，确认后团队进入开发。</p></div><button class="x" type="button" aria-label="关闭">×</button></div><div id="assignPreviewBody"></div><div class="dialog-actions" style="display:flex;gap:6px;flex-wrap:wrap"><button class="btn" id="assignPreviewRecharge" type="button">去充值 / 设置余额</button><button class="btn" id="assignPreviewRecheck" type="button">重新检查</button><button class="btn primary" id="assignPreviewContinue" type="button">确认并开始开发</button><button class="btn" data-close-preview type="button">取消</button></div></div>';
      document.body.appendChild(dialog);
      dialog.querySelector('.x').addEventListener('click', () => dialog.close());
      dialog.querySelector('[data-close-preview]').addEventListener('click', () => dialog.close());
    }
    const body = dialog.querySelector('#assignPreviewBody');
    const continueButton = dialog.querySelector('#assignPreviewContinue');
    const recheck = dialog.querySelector('#assignPreviewRecheck');
    const recharge = dialog.querySelector('#assignPreviewRecharge');
    let current = firstPreview;
    const escAttr = (value) => esc(String(value ?? ''));
    const render = (preview) => {
      current = preview;
      const models = preview.models || [];
      const skipped = preview.skipped || [];
      const brain = preview.brain;
      const rows = models.map((model) => {
        const good = model.available && model.taskEligible;
        const tone = good ? '#2c6b4f' : '#a15348';
        const bg = good ? '#f1faf5' : '#fff7f4';
        const badge = good ? '可分配' : model.available ? '仅大脑/审查' : '余额或额度不足';
        return `<div style="display:grid;grid-template-columns:1.1fr 1fr 1.3fr;gap:8px;align-items:center;padding:8px 9px;border:1px solid ${good ? '#dcefe3' : '#f0d9d3'};background:${bg};border-radius:7px;margin-top:6px"><div><b style="font-size:11px">${esc(model.agentName)}</b><div style="font-size:9px;color:#8b9e91;margin-top:2px">${esc(model.provider)} / ${esc(model.model)}</div><div style="display:flex;gap:3px;flex-wrap:wrap;margin-top:4px">${(model.strengthLabels || []).map((tag) => `<span style="font-size:8px;color:#4b725c;background:#eef7f1;border:1px solid #d9ebe0;border-radius:3px;padding:1px 4px">${esc(tag)}</span>`).join('')}</div></div><div style="font-size:10px;color:#587362"><b>${esc(model.balance)}</b><div style="font-size:9px;color:#8b9e91;margin-top:2px">${esc(model.reason)}</div></div><div style="text-align:right"><span style="font-size:9px;color:${tone};border:1px solid ${good ? '#cfe4d7' : '#eed3cb'};background:${good ? '#eef8f2' : '#fff2ee'};border-radius:4px;padding:3px 6px;white-space:nowrap">${badge}</span></div></div>`;
      }).join('');
      const skippedText = skipped.length
        ? `<div style="margin-top:9px;padding:8px 9px;border:1px solid #f0d9d3;background:#fff7f4;border-radius:7px;color:#9b4b3f;font-size:10px;line-height:1.7"><b>以下模型因余额/额度或能力阈值未参与分配：</b><br>${skipped.map((model) => `${esc(model.agentName)}（${esc(model.provider)} / ${esc(model.model)}）：${esc(model.reason)}`).join('<br>')}</div>`
        : '<div style="margin-top:9px;padding:8px 9px;border:1px solid #dcefe3;background:#f1faf5;border-radius:7px;color:#2c6b4f;font-size:10px">所有成员都满足当前分配条件。</div>';
      body.innerHTML = `<div style="font-size:10px;color:#587362;line-height:1.7"><b>本轮大脑：</b>${brain ? `${esc(brain.name)} · ${esc(brain.provider)} / ${esc(brain.model)}（${esc(brain.balance)}）` : '<span style="color:#a15348">没有满足额度条件的大脑模型</span>'}<br><b>成本策略：</b>${esc(preview.brainMode === 'simple' ? '简单任务，优先低成本模型' : '复杂任务，优先 GPT')}${preview.brainReason ? ` · ${esc(preview.brainReason)}` : ''}<br><b>说明：</b>Codex 当大脑/审查需 5小时 >20%、每周 >20%；做开发任务需 5小时 >30%、每周 >20%；额度状态必须可读取。</div>${rows}${skippedText}`;
      continueButton.disabled = !models.some((model) => model.available);
    };
    render(firstPreview);
    recheck.onclick = async () => {
      recheck.disabled = true; recheck.textContent = '检查中…';
      try {
        const preview = await api(`/api/projects/${encodeURIComponent(group.projectId)}/assign`, {
          method: 'POST', body: JSON.stringify({ goal, preview: true }),
        });
        render(preview);
      } catch (error) { body.insertAdjacentHTML('afterbegin', `<div style="color:#a15348;font-size:10px;margin-bottom:6px">重新检查失败：${esc(error.message)}</div>`); }
      finally { recheck.disabled = false; recheck.textContent = '重新检查'; }
    };
    recharge.onclick = () => { dialog.close(); openSettingsPage(); };
    continueButton.onclick = async () => {
      continueButton.disabled = true; continueButton.textContent = '分配中…';
      try {
        const scoreHint = agentScoreSummary(group);
        const assignmentGoal = scoreHint ? `${goal}\n\n历史跨群评分参考（只含已完成任务，未完成不计，只作参考）：${scoreHint}` : goal;
        const result = await api(`/api/projects/${encodeURIComponent(group.projectId)}/assign`, { method: 'POST', body: JSON.stringify({ goal: assignmentGoal }) });
        dialog.close();
        const taskCount = result.assignments?.length || result.tasks?.length || 0;
        if (group.conversationId) {
          await api(`/api/projects/${encodeURIComponent(group.projectId)}/conversations/${encodeURIComponent(group.conversationId)}/messages`, {
            method: 'POST',
            body: JSON.stringify({
              content: `【开始开发】已确认 ${taskCount} 项任务，团队进入开发状态。${result.commander?.name ? `总指挥：${result.commander.name}。` : ''}`,
              respond: false,
              messageType: 'system_event',
            }),
          }).catch(() => null);
        }
        B.toast(`已确认 ${taskCount} 项任务，群进入开发状态`);
        await loadAll();
      } catch (error) {
        B.toast('总指挥分配失败：' + error.message);
      } finally { continueButton.disabled = false; continueButton.textContent = '确认并开始开发'; }
    };
    if (!dialog.open) dialog.showModal();
  }
  function installGlobalQuotaBar() {
    if (document.querySelector('#globalQuotaBar')) return;
    const style = document.createElement('style');
    style.id = 'quotaDockStyle';
    style.textContent = `
      body.has-global-quota .app{height:100vh!important;padding-top:0!important}
      #globalQuotaBar{position:fixed;right:14px;top:52px;width:318px;max-height:calc(100vh - 70px);z-index:1200;display:flex;flex-direction:column;gap:8px;padding:11px;border:1px solid #2c4639;border-radius:14px;background:linear-gradient(165deg,#15231b,#0d1712);box-shadow:0 14px 38px rgba(0,0,0,.28);color:#e8f4ed;overflow:auto;font-family:"Segoe UI","Microsoft YaHei",sans-serif}
      #globalQuotaBar .gq-head{display:flex;align-items:center;gap:6px;padding:1px 2px 5px}
      #globalQuotaBar .gq-title{font-size:13px;font-weight:800;color:#f3fbf6;letter-spacing:.02em;flex:1}
      #globalQuotaBar .gq-actions{display:flex;gap:5px}
      #globalQuotaBar button{border:1px solid #385444;border-radius:7px;background:#1b2c22;color:#bcd8c8;padding:3px 7px;font-size:9px;cursor:pointer}
      #globalQuotaBar button:hover{background:#254234;color:#fff}
      #globalQuotaBar .gq-list{display:flex;flex-direction:column;gap:7px}
      #globalQuotaBar .gq-card{display:flex;align-items:center;gap:9px;padding:10px;border:1px solid #2b4336;border-radius:10px;background:linear-gradient(150deg,#1a2b21,#132019);min-height:58px}
      #globalQuotaBar .gq-card img{width:27px;height:27px;object-fit:contain;border-radius:7px;background:#fff;padding:2px;flex:none}
      #globalQuotaBar .gq-info{min-width:0;flex:1}
      #globalQuotaBar .gq-info b{display:block;font-size:9px;color:#9dbdae;font-weight:650;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
      #globalQuotaBar .gq-info strong{display:block;font-size:16px;line-height:1.3;color:#f8fffb;font-weight:800;word-break:break-word}
      #globalQuotaBar .gq-state{font-size:8px;color:#7fae94;border:1px solid #345543;border-radius:99px;padding:1px 5px;white-space:nowrap;align-self:flex-start;margin-top:2px}
      #globalQuotaBar .gq-card[data-tone="off"] .gq-info strong{color:#b9a783}
      #globalQuotaBar .gq-card[data-tone="warn"] .gq-info strong{color:#e0bd82}
      #globalQuotaBar .gq-card[data-tone="off"] .gq-state{color:#b6a27f;border-color:#5b4933}
      #globalQuotaBar .gq-foot{font-size:8px;color:#6f8d7d;text-align:center;padding-top:2px}
      #globalQuotaBar.is-collapsed{width:58px;height:58px;padding:0;border-radius:16px;overflow:hidden}
      #globalQuotaBar.is-collapsed .gq-list,#globalQuotaBar.is-collapsed .gq-foot,#globalQuotaBar.is-collapsed .gq-actions #globalQuotaRefresh{display:none}
      #globalQuotaBar.is-collapsed .gq-head{padding:0;height:58px;align-items:center;justify-content:center}
      #globalQuotaBar.is-collapsed .gq-title{display:none}
      #globalQuotaBar.is-collapsed .gq-actions{padding:0}
      #globalQuotaBar.is-collapsed #globalQuotaCollapse{width:58px;height:58px;border:0;border-radius:16px;background:#1a3023;color:#bde0ca;font-size:10px;font-weight:750}
      @media(max-width:1100px){#globalQuotaBar{width:276px;right:8px;top:46px}}
    `;
    document.head.appendChild(style);
    const bar = document.createElement('div');
    bar.id = 'globalQuotaBar';
    bar.className = 'global-quota-bar';
    bar.innerHTML = '<div class="gq-head"><span class="gq-title">额度面板</span><div class="gq-actions"><button id="globalQuotaRefresh" type="button">刷新</button><button id="globalQuotaCollapse" type="button">收起</button></div></div><div class="gq-list"><div class="gq-card" data-quota="loading"><div class="gq-info"><b>额度</b><strong>读取中…</strong></div></div></div><div class="gq-foot">数据来自各服务商</div>';
    document.body.appendChild(bar);
    document.body.classList.add('has-global-quota');
    const render = async (force = false) => {
      const button = document.querySelector('#globalQuotaRefresh');
      if (button) button.disabled = true;
      const list = bar.querySelector('.gq-list');
      try {
        const result = await api(`/api/quotas?${force ? 'refresh=1&' : ''}_=${Date.now()}`);
        const providers = result.quotas?.providers || [];
        if (!providers.length) {
          list.innerHTML = '<div class="gq-card" data-tone="off"><div class="gq-info"><b>额度</b><strong>暂无服务商</strong></div></div>';
        } else {
          list.innerHTML = providers.map((provider) => {
            const icon = providerLogo(provider.name) || 'assets/providers/generic.svg';
            const tone = provider.ok ? '' : (provider.manualRequired ? 'warn' : 'off');
            return `<div class="gq-card" data-tone="${tone}" title="${esc(provider.manualRequired ? '该服务商没有可用余额接口，请手动配置' : provider.label)}"><img src="${esc(icon)}" alt=""><div class="gq-info"><b>${esc(provider.name)}</b><strong>${esc(provider.label)}</strong></div><span class="gq-state">${provider.ok ? '在线' : (provider.manualRequired ? '手动' : '不可用')}</span></div>`;
          }).join('');
        }
      } catch (error) {
        list.innerHTML = '<div class="gq-card" data-tone="off"><div class="gq-info"><b>额度</b><strong>余额读取失败</strong></div></div>';
      } finally {
        if (button) button.disabled = false;
      }
    };
    document.querySelector('#globalQuotaRefresh')?.addEventListener('click', (event) => { event.preventDefault(); render(true); }, true);
    const collapse = document.querySelector('#globalQuotaCollapse');
    collapse?.addEventListener('click', (event) => {
      event.preventDefault();
      const next = !bar.classList.contains('is-collapsed');
      bar.classList.toggle('is-collapsed', next);
      collapse.textContent = next ? '额度' : '收起';
    }, true);
    render();
    setInterval(() => render(), 60_000);
  }
  function installSuggestionPanel() {
    const inspector = document.querySelector('.inspector');
    if (!inspector) return;
    document.querySelector('#quotaPanel')?.remove();
    if (document.querySelector('#suggestionPanel')) return;
    const firstSection = inspector.querySelector('.section');
    const footer = inspector.querySelector('.insp-foot');
    if (footer) footer.style.display = 'none';
    const section = document.createElement('div');
    section.className = 'section';
    section.id = 'suggestionPanel';
    section.innerHTML = '<div class="section-head"><b>建议列表</b><button class="reduce" id="suggestionPanelRefresh" type="button">刷新</button></div><div id="suggestionList"><div class="empty" style="padding:7px">正在读取…</div></div>';
    if (footer) inspector.insertBefore(section, footer); else if (firstSection) inspector.appendChild(section); else inspector.appendChild(section);
    section.style.cssText += ';border:1px solid #e0ece4;border-radius:9px;padding:7px 8px;margin:8px 13px;background:#fbfdfb';
    const render = async () => {
      const list = document.querySelector('#suggestionList');
      if (!list) return;
      const group = B.groups.find((item) => item.id === B.activeId);
      if (!group?.projectId) { list.innerHTML = '<div class="empty" style="padding:7px">还没有项目。</div>'; return; }
      list.innerHTML = '<div class="empty" style="padding:7px">正在读取…</div>';
      try {
        const result = await api(`/api/projects/${encodeURIComponent(group.projectId)}/software-reports?${Date.now()}`);
        const reports = (result.reports || []).slice().reverse().slice(0, 6);
        list.innerHTML = reports.length ? reports.map((report) => {
          const items = Array.isArray(report.items) ? report.items : [];
          const done = items.filter((item) => item.done).length;
          const status = report.status === 'resolved' ? (report.noChange ? '无需修改' : '已处理') : report.status === 'processing' ? '处理中' : '待处理';
          return `<div style="padding:5px 0;border-bottom:1px solid #edf4ef"><div style="display:flex;gap:5px;align-items:center"><b style="font-size:10px;color:#456553;flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(report.title)}</b><span style="font-size:8px;color:${report.status === 'resolved' ? '#2c6b4f' : '#9a6a2f'};background:${report.status === 'resolved' ? '#eef8f2' : '#fff7e8'};border:1px solid ${report.status === 'resolved' ? '#d5eadc' : '#ead9b8'};border-radius:3px;padding:1px 4px;white-space:nowrap">${status}</span></div><div style="font-size:8px;color:#8a9d91;margin-top:2px">来源：${esc(report.sourceProjectName)}${items.length ? ` · 清单 ${done}/${items.length}` : ''}</div></div>`;
        }).join('') : '<div class="empty" style="padding:7px">还没有改进建议。</div>';
      } catch (error) { list.innerHTML = `<div class="empty" style="padding:7px">建议读取失败：${esc(error.message)}</div>`; }
    };
    document.querySelector('#suggestionPanelRefresh')?.addEventListener('click', () => render(), true);
    render();
    setInterval(() => render(), 60_000);
  }
  async function openAddMemberDialog(event) {
    if (event) { event.preventDefault(); event.stopImmediatePropagation(); }
    const group = B.groups.find((item) => item.id === B.activeId);
    if (!group?.projectId) return;
    let dialog = document.querySelector('#addMemberDialog');
    if (!dialog) {
      dialog = document.createElement('dialog');
      dialog.id = 'addMemberDialog';
      dialog.innerHTML = '<div class="dialog" style="width:min(560px,calc(100vw - 30px))"><div class="dialog-head"><div><h2>添加成员</h2><p>选择模型加入成员池；已在群里的模型不会重复显示。</p></div><button class="x" type="button" aria-label="关闭">×</button></div><div id="addMemberGrid" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:8px;max-height:340px;overflow:auto;padding:3px"></div><div class="row" style="margin-top:12px"><button class="btn primary" id="addMemberSubmit" type="button">添加到本群</button><span id="addMemberStatus" class="status"></span></div><div class="dialog-actions"><button class="btn" id="addMemberClose" type="button">关闭</button></div></div>';
      document.body.appendChild(dialog);
      dialog.querySelector('.x').addEventListener('click', () => dialog.close());
      dialog.querySelector('#addMemberClose').addEventListener('click', () => dialog.close());
    }
    const grid = dialog.querySelector('#addMemberGrid');
    const status = dialog.querySelector('#addMemberStatus');
    const submit = dialog.querySelector('#addMemberSubmit');
    status.textContent = '';
    const selectedModels = new Set();
    dialog.querySelectorAll('[data-member-model]').forEach((card) => card.classList.remove('selected'));
    if (!dialog.open) dialog.showModal();
    grid.innerHTML = '<div class="empty" style="padding:12px;grid-column:1/-1">正在读取群成员…</div>';
    let team;
    try {
      const detail = await api(`/api/projects/${encodeURIComponent(group.projectId)}`);
      team = detail.project?.team;
      if (!team) throw new Error('本群没有可编辑团队');
    } catch (error) {
      grid.innerHTML = `<div class="empty" style="padding:12px;grid-column:1/-1">读取失败：${esc(error.message)}</div>`;
      return;
    }
    const existingKeys = new Set((team.members || []).map((member) => {
      const agent = (settings.agents || []).find((item) => item.id === member.agentId);
      return agent ? `${agent.providerId}|${agent.modelId}` : '';
    }).filter(Boolean));
    const choices = configuredModels().filter((choice) => !existingKeys.has(`${choice.providerId}|${choice.modelId}`));
    if (!choices.length) {
      grid.innerHTML = '<div class="empty" style="padding:12px;grid-column:1/-1">所有已配置模型都已经在群里了。</div>';
      submit.disabled = true;
      return;
    }
    submit.disabled = false;
    const providerGroups = new Map();
    for (const choice of choices) {
      const entry = providerGroups.get(choice.providerId) || {
        providerId: choice.providerId,
        providerName: choice.providerName,
        logo: choice.logo,
        logoClass: choice.logoClass,
        models: [],
      };
      entry.models.push(choice);
      providerGroups.set(choice.providerId, entry);
    }
    grid.innerHTML = [...providerGroups.values()].map((providerGroup) => {
      const icon = providerGroup.logoClass
        ? `<span class="av brand ${providerGroup.logoClass}" style="width:44px;height:44px;border-radius:11px"></span>`
        : providerGroup.logo
          ? `<span class="av brand" style="width:44px;height:44px;border-radius:11px"><img src="${esc(providerGroup.logo)}" alt=""></span>`
          : `<span class="av green" style="width:44px;height:44px;border-radius:11px">${ic('key')}</span>`;
      return `<div data-provider-card="${esc(providerGroup.providerId)}" style="display:flex;flex-direction:column;align-items:center;gap:7px;padding:12px 10px;border:1px solid #e1ece5;border-radius:10px;background:#fbfdfb"><span style="display:grid;place-items:center;width:58px;height:58px;border-radius:14px;background:#fff;border:1px solid #e4eee8;box-shadow:0 3px 10px rgba(32,82,55,.07)">${icon}</span><b style="font-size:10px;color:#405f4e;max-width:100%;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(providerGroup.providerName)}</b><select data-provider-model="${esc(providerGroup.providerId)}" class="field" style="width:100%;margin:0;font-size:9px;padding:4px"><option value="">选择模型</option>${providerGroup.models.map((model) => `<option value="${esc(model.providerId)}|${esc(model.modelId)}">${esc(model.modelName)}</option>`).join('')}</select></div>`;
    }).join('');
    grid.querySelectorAll('[data-provider-model]').forEach((select) => {
      select.addEventListener('change', () => {
        for (const value of [...selectedModels]) {
          if (value.startsWith(`${select.dataset.providerModel}|`)) selectedModels.delete(value);
        }
        if (select.value) selectedModels.add(select.value);
        const card = select.closest('[data-provider-card]');
        if (card) {
          card.style.borderColor = select.value ? '#8fc7a7' : '#e1ece5';
          card.style.background = select.value ? '#eef8f2' : '#fbfdfb';
          card.style.boxShadow = select.value ? 'inset 0 0 0 1px #8fc7a7' : 'none';
        }
        status.textContent = '';
      });
    });

    submit.onclick = async (click) => {
      click.preventDefault();
      if (!selectedModels.size) { status.textContent = '请至少选择一个模型'; return; }
      submit.disabled = true;
      try {
        const members = [...(team.members || [])];
        for (const selectedValue of selectedModels) {
          const agent = await ensureRoleAgent(['build', '代码实现', '成员', 'code'], selectedValue, roleDefaults('build'), group.name);
          if (members.some((member) => member.agentId === agent.id)) continue;
          members.push({ agentId: agent.id, projectRole: 'member', isLead: false, enabled: true, priority: Math.min(99, ...members.map((member) => member.priority || 0)) - 1 });
        }
        await api(`/api/settings/teams/${encodeURIComponent(team.id)}`, { method: 'PATCH', body: JSON.stringify({ members }) });
        const addedCount = selectedModels.size;
        dialog.close();
        await loadAll();
        B.toast(`已添加 ${addedCount} 个成员`);
      } catch (error) { status.textContent = '失败：' + error.message; }
      finally { submit.disabled = false; }
    };
  }
  function removeRealMember(group, agentId) {
    if (!agentId) return;
    const agent = (settings.agents || []).find((item) => item.id === agentId);
    if (!agent) return;
    if (!window.confirm(`把 ${agent.name || agent.id} 移出本群？\n只会移除成员关系，不会删除 Agent 配置。`)) return;
    (async () => {
      try {
        const detail = await api(`/api/projects/${encodeURIComponent(group.projectId)}`);
        const team = detail.project?.team;
        if (!team) throw new Error('本群没有可编辑团队');
        const target = (team.members || []).find((member) => member.agentId === agentId);
        if (!target) throw new Error('该成员不在群里');
        if (target.isLead) throw new Error('大脑成员不能直接移除，请先更换大脑');
        const remaining = (team.members || []).filter((member) => member.agentId !== agentId);
        if (!remaining.some((member) => member.enabled)) throw new Error('群里至少要保留一个启用成员');
        if (!remaining.some((member) => member.isLead)) throw new Error('群里必须保留大脑');
        await api(`/api/settings/teams/${encodeURIComponent(team.id)}`, { method: 'PATCH', body: JSON.stringify({ members: remaining }) });
        await loadAll();
        openRealInfo();
        B.toast('成员已移出本群');
      } catch (error) { B.toast('移除失败：' + error.message); }
    })();
  }
  function hardenUi() {
    const usageSection = document.querySelector('#usageSection');
    const codeScreen = document.querySelector('#codeScreen');
    if (usageSection && codeScreen) codeScreen.insertAdjacentElement('afterend', usageSection);
    installUiFixes();
    installAgentScorePanel();
    if (!document.querySelector('#usageNew')) setTimeout(renderUsageNew, 0);
    setInterval(renderUsageNew, 1200);
    document.addEventListener('click', () => setTimeout(renderUsageNew, 80), true);
    const infoButton = document.querySelector('#infoBtn');
    if (infoButton) { infoButton.title = '群设置：重命名 / 归档'; infoButton.setAttribute('aria-label', '群设置：重命名或归档群聊'); }
    const apiEntry = document.querySelector('#apiEntry');
    if (apiEntry && !document.querySelector('#rulesEntry')) {
      apiEntry.insertAdjacentHTML('afterend', '<a class="rules-entry" id="helpEntry" href="/help.html" style="display:block;width:100%;margin-top:6px;border:1px solid #cfe3d7;border-radius:7px;background:#f5fbf7;color:#2c6b4f;padding:6px 8px;font-size:9px;text-align:left;font-weight:700;text-decoration:none">帮助文档 · 全部功能说明</a><a class="rules-entry" id="usageEntry" href="/usage.html" style="display:block;width:100%;margin-top:6px;border:1px solid #d5e8dc;border-radius:7px;background:#fbfdfb;color:#456b55;padding:6px 8px;font-size:9px;text-align:left;text-decoration:none">消费记录 · 每个群费用</a><button class="rules-entry" id="quotaEntry" type="button" style="width:100%;margin-top:5px;border:1px solid #d5e8dc;border-radius:7px;background:#fbfdfb;color:#456b55;padding:6px 8px;font-size:9px;text-align:left">额度面板 · 悬浮窗</button><a class="rules-entry" id="settingsEntry" href="/settings.html" style="display:block;width:100%;margin-top:6px;border:1px solid #cfe3d7;border-radius:7px;background:#eef8f2;color:#2c6b4f;padding:6px 8px;font-size:9px;text-align:left;font-weight:700;text-decoration:none">设置 · 服务商 / 模型 / 职务权限</a><button class="rules-entry" id="archiveEntry" type="button" style="width:100%;margin-top:5px;border:1px solid #dce8df;border-radius:7px;background:#fbfdfb;color:#63806d;padding:6px 8px;font-size:9px;text-align:left">归档箱 · 恢复已完成项目</button><button class="rules-entry" id="leadershipQueueEntry" type="button" style="display:none;width:100%;margin-top:5px;border:1px solid #cfe3d7;border-radius:7px;background:#eef8f2;color:#2c6b4f;padding:6px 8px;font-size:9px;text-align:left;font-weight:700">建议群 · 软件改进建议</button>');
      document.querySelector('#rulesEntry')?.addEventListener('click', openRules, true);
      document.querySelector('#archiveEntry')?.addEventListener('click', openArchiveBin, true);
      document.querySelector('#quotaEntry')?.addEventListener('click', () => { window.mdcDesktop?.openQuota?.(); }, true);
      document.querySelector('#leadershipQueueEntry')?.addEventListener('click', openLeadershipQueue, true);
    }
    document.querySelectorAll('#apiOn,#apiOff').forEach((node) => { node.style.display = 'none'; });
    const note = document.querySelector('#apiDialog .note'); if (note) note.textContent = '';
    document.querySelector('#apiDialog h2').textContent = 'API 连接';
    document.querySelector('#apiDialog p').textContent = '密钥只保存在后端；这里展示真实连接状态，不读取或保存密钥。';
    document.querySelector('#apiHelp')?.remove();
    document.addEventListener('click', (event) => {
      if (event.target.closest('#apiSide') || event.target.closest('#apiEntry')) {
        event.preventDefault(); event.stopImmediatePropagation(); window.location.href = '/api.html';
      }
      if (event.target.closest('#infoBtn')) {
        event.preventDefault(); event.stopImmediatePropagation(); openRealInfo(event);
      }
      if (event.target.closest('#newGroup')) {
        event.preventDefault(); event.stopImmediatePropagation(); openConfiguredNew(event);
      }
    }, true);
    document.querySelector('#create')?.addEventListener('click', createConfiguredGroup, true);
    document.querySelector('#composer')?.addEventListener('submit', realSend, true);
    document.querySelector('#send')?.addEventListener('click', realSend, true);
    document.addEventListener('click', (event) => {
      if (!event.target.closest('#send')) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      realSend(event);
    }, true);
    document.addEventListener('keydown', (event) => {
      if (event.target.id !== 'input' || event.key !== 'Enter' || event.shiftKey || event.ctrlKey || event.metaKey) return;
      if (event.isComposing || event.keyCode === 229) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      realSend(event);
    }, true);
    document.querySelector('#stream')?.addEventListener('click', async (event) => {
      const target = event.target.closest('[data-changes]');
      if (!target) return;
      event.preventDefault(); event.stopImmediatePropagation();
      const group = B.groups.find((g) => g.id === B.activeId);
      const task = group?.tasks?.[target.dataset.changes];
      if (!group || !task) return;
      try {
        const diff = await api(`/api/projects/${encodeURIComponent(group.projectId)}/diff?taskId=${encodeURIComponent(task.id)}`);
        task.changes = (diff.files || []).slice(0, 30).map((file) => ({
          file: file.path,
          adds: (file.diff || '').split('\n').filter((line) => line.startsWith('+') && !line.startsWith('+++')).length,
          dels: (file.diff || '').split('\n').filter((line) => line.startsWith('-') && !line.startsWith('---')).length,
          summary: file.status || 'changed',
        }));
      } catch (error) {
        B.toast('改动读取失败：' + error.message);
      }
      B.openDetail(task.id, 'changes');
    }, true);
    document.addEventListener('click', (event) => {
      const link = event.target.closest('[data-provider-link]');
      if (link) { event.preventDefault(); event.stopImmediatePropagation(); openExternalUrl(link.dataset.providerLink); return; }
      if (event.target.closest('#planChangeBtn')) openPlanChangeDialog(event);
    }, true);
    document.addEventListener('keydown', (event) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault(); event.stopImmediatePropagation(); window.location.href = '/api.html';
      }
      if ((event.ctrlKey || event.metaKey) && event.key === ',') {
        event.preventDefault(); event.stopImmediatePropagation(); openSettingsPage();
      }
    }, true);
    document.querySelector('#groups')?.addEventListener('contextmenu', (event) => {
      const pinned = event.target.closest('[data-pin-project]');
      if (pinned) {
        event.preventDefault();
        event.stopImmediatePropagation();
        window.togglePinnedProject?.(pinned.dataset.pinProject);
        return;
      }
      const row = event.target.closest('[data-group]');
      if (!row) return;
      event.preventDefault();
      B.activeId = row.dataset.group;
      localStorage.setItem('mdcActiveGroup', B.activeId);
      B.render();
      updateConcurrencyLabel();
      reloadActive().then(openRealInfo);
    });
  }
  let startupProgressTimer = null;
  function showStartupProgress() {
    let panel = document.querySelector('#startupProgress');
    if (!panel) {
      panel = document.createElement('div');
      panel.id = 'startupProgress';
      panel.style.cssText = 'position:fixed;left:50%;top:92px;transform:translateX(-50%);z-index:9999;width:min(430px,calc(100vw - 28px));background:#fff;border:1px solid #cfe3d7;border-radius:12px;padding:11px 13px 10px;box-shadow:0 14px 36px rgba(22,52,38,.18)';
      panel.innerHTML = '<div style="display:flex;align-items:center;gap:7px;margin-bottom:7px"><span style="width:7px;height:7px;border-radius:50%;background:#2b7a58;box-shadow:0 0 8px #2b7a58;animation:cs-pulse 1.2s ease-in-out infinite"></span><b id="startupProgressTitle" style="font-size:11px;color:#2f5d46">正在启动任务</b><span id="startupProgressPct" style="margin-left:auto;font-size:9px;color:#7b9182">8%</span></div><div style="height:5px;border-radius:99px;background:#edf4ef;overflow:hidden"><i id="startupProgressBar" style="display:block;height:100%;width:8%;border-radius:99px;background:linear-gradient(90deg,#38bdf8,#4ae1ae);transition:width .45s ease"></i></div><div id="startupProgressText" style="margin-top:6px;font-size:9px;color:#7b9182">正在创建任务计划</div>';
      document.body.appendChild(panel);
    }
    panel.style.display = 'block';
    setStartupProgress(8, '正在创建任务计划');
    const startedAt = Date.now();
    clearInterval(startupProgressTimer);
    startupProgressTimer = setInterval(() => {
      const elapsed = Date.now() - startedAt;
      const percent = Math.min(88, 8 + Math.round(elapsed / 260));
      const text = elapsed < 3500 ? '正在创建任务计划' : elapsed < 9000 ? '正在分配 Agent 并准备工作区' : '任务已提交，等待首个执行事件';
      setStartupProgress(percent, text);
    }, 650);
  }
  function setStartupProgress(percent, text) {
    const bar = document.querySelector('#startupProgressBar');
    const pct = document.querySelector('#startupProgressPct');
    const label = document.querySelector('#startupProgressText');
    const title = document.querySelector('#startupProgressTitle');
    if (bar) bar.style.width = Math.max(0, Math.min(100, Number(percent) || 0)) + '%';
    if (pct) pct.textContent = Math.max(0, Math.min(100, Number(percent) || 0)) + '%';
    if (label && text) label.textContent = text;
    if (title && Number(percent) >= 100) title.textContent = '任务已启动';
  }
  function finishStartupProgress(delay) {
    clearInterval(startupProgressTimer);
    startupProgressTimer = null;
    setStartupProgress(100, '任务已启动，正在加载进度');
    setTimeout(() => {
      const panel = document.querySelector('#startupProgress');
      if (panel) panel.style.display = 'none';
    }, Number(delay) || 900);
  }

  async function startTaskFromChat() {
    const group = B.groups.find((item) => item.id === B.activeId);
    if (!group?.projectId) { B.toast('还没有项目群'); return; }
    if (group.suggestion) { B.toast('建议群不能直接启动开发任务'); return; }
    const users = (group.messages || []).filter((message) => message.kind === 'user' && String(message.text || '').trim());
    const isConfirmOnly = (value) => /^(确认|确定|开始|继续|可以|执行|好的?|行|OK|yes|go)[\s，。！!]*$/i.test(String(value || '').trim());
    const substantive = users.slice().reverse().find((message) => {
      const text = String(message.text || '').trim();
      return text.length >= 3 && !isConfirmOnly(text);
    });
    const input = document.querySelector('#input');
    const inputGoal = String(input?.value || '').trim();
    const goal = String(substantive?.text || (inputGoal && !isConfirmOnly(inputGoal) ? inputGoal : '')).trim();
    if (!goal) { B.toast('没有找到具体任务目标，请先输入要做什么，再点“开始任务”'); input?.focus(); return; }
    const fullGoal = goal;
    const pendingPlan = group.pendingPlan;
    if (pendingPlan?.blockedReason) { B.toast('方案尚未通过校验：' + pendingPlan.blockedReason); return; }
    const lastProposal = [...(group.messages || [])].reverse().find((message) => message.messageType === 'proposal_final');
    const planSummary = pendingPlan
      ? [pendingPlan.summary, ...(pendingPlan.tasks || []).slice(0, 6).map((task) => '• ' + (task.title || task.key))].filter(Boolean).join('\n')
      : lastProposal ? String(lastProposal.text || '').slice(0, 700) : '当前还没有最终方案；本次将按目标重新生成任务计划。';
    const confirmed = await confirmStart(planSummary, goal);
    if (!confirmed) return;
    showStartupProgress();
    let startupOk = false;
    const button = document.querySelector('[data-start-plan]') || document.querySelector('#startTask');
    button.disabled = true; button.textContent = '正在启动…';
    try {
      const result = await api('/api/autonomous/run', { method: 'POST', body: JSON.stringify({ projectId: group.projectId, goal: fullGoal, ...(pendingPlan?.id ? { planId: pendingPlan.id } : {}) }) });
      if (result?.report?.ok === false) {
        B.toast('任务已创建但执行被阻断：' + (result.report.blockedReason || '请查看任务详情'));
      } else {
        B.toast('任务已真正启动 · ' + (result?.report?.id || result?.runId || '运行中'));
      }
      group.pendingPlan = null;
      localStorage.removeItem(`mdcPendingPlan:${group.projectId}`);
      B.toast('启动请求已发送，正在创建任务…');
      await loadAll();
      B.render();
      scheduleRefresh();
      const waitUntil = Date.now() + 30000;
      let taskVisible = false;
      while (Date.now() < waitUntil) {
        const current = B.groups.find((item) => item.id === group.id);
        if (current && Object.keys(current.tasks || {}).length) { taskVisible = true; break; }
        setStartupProgress(88, '任务已提交，等待调度器派出第一个 Agent');
        await new Promise((resolve) => setTimeout(resolve, 1000));
        await loadAll();
        B.render();
      }
      startupOk = true;
      finishStartupProgress(taskVisible ? 600 : 1800);
    } catch (error) {
      clearInterval(startupProgressTimer);
      startupProgressTimer = null;
      const startupPanel = document.querySelector('#startupProgress');
      if (startupPanel) startupPanel.style.display = 'none';
      B.toast('任务启动失败：' + error.message);
    } finally {
      button.disabled = false; button.textContent = '▶ 开始任务';
    }
  }
  let codeScreenPoll = null;
  let codeScreenScroll = null;
  let codeScreenTaskId = '';
  let codeScreenFetching = false;

  function codeEscape(value) {
    return String(value).replace(/[&<>"]/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[char]));
  }

  function stopCodeScreen() {
    if (codeScreenPoll) { clearInterval(codeScreenPoll); codeScreenPoll = null; }
    if (codeScreenScroll) { clearInterval(codeScreenScroll); codeScreenScroll = null; }
    codeScreenTaskId = '';
  }

  const workspaceCodeCache = new Map();
  async function refreshWorkspaceCode(group, task) {
    if (codeScreenTaskId !== task.id) return false;
    const textFilePattern = /\.(?:html?|css|js|cjs|mjs|ts|tsx|jsx|json|md|txt|py|yml|yaml|xml|svg)$/i;
    let sourceTask = task;
    let sourceLabel = 'LIVE';
    let listing = null;
    try {
      listing = await api('/api/projects/' + encodeURIComponent(group.projectId) + '/files?taskId=' + encodeURIComponent(task.id));
    } catch { listing = null; }
    let allFiles = Array.isArray(listing?.files) ? listing.files : [];
    let candidates = allFiles.filter((file) => file.kind === 'file' && textFilePattern.test(file.path)).slice(0, 4);
    if (!candidates.length) {
      const latest = Object.values(group.tasks || {})
        .filter((item) => item && item.id !== task.id && ['done', 'completed', 'merged', 'integrated'].includes(String(item.status || '').toLowerCase()))
        .sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')))[0];
      if (latest) {
        try {
          const fallbackListing = await api('/api/projects/' + encodeURIComponent(group.projectId) + '/files?taskId=' + encodeURIComponent(latest.id));
          const fallbackFiles = Array.isArray(fallbackListing?.files) ? fallbackListing.files : [];
          const fallbackCandidates = fallbackFiles.filter((file) => file.kind === 'file' && textFilePattern.test(file.path)).slice(0, 4);
          if (fallbackCandidates.length) {
            sourceTask = latest;
            sourceLabel = 'LATEST';
            listing = fallbackListing;
            allFiles = fallbackFiles;
            candidates = fallbackCandidates;
          }
        } catch { /* keep waiting state */ }
      }
    }
    if (!candidates.length) return false;
    const chunks = [];
    let lineCount = 0;
    for (const file of candidates) {
      if (lineCount >= 260) break;
      const key = sourceTask.id + '|' + file.path;
      let entry = workspaceCodeCache.get(key);
      if (!entry || entry.size !== file.size || entry.modifiedAt !== file.modifiedAt) {
        try {
          const detail = await api('/api/projects/' + encodeURIComponent(group.projectId) + '/file?taskId=' + encodeURIComponent(sourceTask.id) + '&path=' + encodeURIComponent(file.path));
          entry = { ...file, content: String(detail.content || '') };
          workspaceCodeCache.set(key, entry);
        } catch { continue; }
      }
      const contentLines = String(entry.content || '').split(/\r?\n/);
      chunks.push('// ' + file.path + '  ·  ' + Number(file.size || 0).toLocaleString() + ' bytes  ·  ' + sourceLabel);
      chunks.push(...contentLines.slice(0, 120));
      chunks.push('');
      lineCount += Math.min(contentLines.length, 120) + 2;
    }
    if (!chunks.length) return false;
    const pre = document.querySelector('#csCode');
    if (pre) {
      pre.innerHTML = chunks.map((line) => {
        const cls = line.startsWith('//') ? 'cs-dim' : '';
        return '<span class="' + cls + '">' + codeEscape(line) + '</span>';
      }).join('\n');
      pre.scrollTop = 0;
    }
    const meta = document.querySelector('#csMeta');
    if (meta) meta.textContent = candidates.length + ' FILES · ' + lineCount + ' LINES · ' + sourceLabel;
    return true;
  }

  async function refreshCodeScreen(group, task) {
    if (codeScreenFetching) return;
    codeScreenFetching = true;
    try {
    if (await refreshWorkspaceCode(group, task)) {
      const clock = document.querySelector('#csClock');
      if (clock) clock.textContent = new Date().toLocaleTimeString('zh-CN', { hour12: false });
      return;
    }
      const data = await api('/api/projects/' + encodeURIComponent(group.projectId) + '/diff?taskId=' + encodeURIComponent(task.id));
      if (codeScreenTaskId !== task.id) return;
      const files = Array.isArray(data.files) ? data.files : [];
      const lines = [];
      for (const file of files.slice(0, 8)) {
        lines.push('// ' + file.path + '  [' + (file.status || 'M') + ']');
        lines.push(...String(file.diff || '').split(/\r?\n/).slice(0, 160));
        lines.push('');
      }
      const pre = document.querySelector('#csCode');
      const meta = document.querySelector('#csMeta');
      if (pre) {
        if (!lines.length) {
          pre.innerHTML = '<span class="cs-dim">// waiting for task output...\n// workspace is being written</span>';
        } else {
          pre.innerHTML = lines.map((line) => {
            const cls = line.startsWith('+') && !line.startsWith('+++') ? 'cs-add'
              : line.startsWith('-') && !line.startsWith('---') ? 'cs-del'
                : line.startsWith('@@') ? 'cs-hunk' : line.startsWith('//') ? 'cs-dim' : '';
            return '<span class="' + cls + '">' + codeEscape(line) + '</span>';
          }).join('\n');
        }
        pre.scrollTop = 0;
      }
      if (meta) meta.textContent = files.length + ' FILES · ' + lines.length + ' LINES · LIVE';
      const clock = document.querySelector('#csClock');
      if (clock) clock.textContent = new Date().toLocaleTimeString('zh-CN', { hour12: false });
    } catch {
      const pre = document.querySelector('#csCode');
      if (pre) pre.innerHTML = '<span class="cs-dim">// waiting for task output...</span>';
    } finally {
      codeScreenFetching = false;
    }
  }

  function showCodeIdle(section) {
    section.hidden = false;
    if (window.__mdcV3Code && window.__mdcV3Code.content) {
      const p0 = document.querySelector('#csCode');
      if (p0) p0.textContent = window.__mdcV3Code.content.split('\n').slice(0, 60).join('\n');
      const t0 = document.querySelector('#csTask');
      if (t0 && window.__mdcV3Code.title) t0.textContent = window.__mdcV3Code.title;
      const m0 = document.querySelector('#csMeta');
      if (m0 && window.__mdcV3Code.meta) m0.textContent = window.__mdcV3Code.meta;
      return;
    }
    const title = document.querySelector('#csTask');
    if (title) title.textContent = '系统待机';
    const meta = document.querySelector('#csMeta');
    if (meta) meta.textContent = 'STANDBY · BACKGROUND';
    const pre = document.querySelector('#csCode');
    if (pre) pre.innerHTML = '<span class="cs-dim">// SYSTEM STANDBY\n// 等待下一个任务...\n// 点击右上角“视频/音乐”载入本地循环背景与声音</span>';
    const clock = document.querySelector('#csClock');
    if (clock) clock.textContent = new Date().toLocaleTimeString('zh-CN', { hour12: false });
  }

  function renderCodeScreen() {
    const section = document.querySelector('#codeScreen');
    if (!section) return;
    const group = B.groups.find((item) => item.id === B.activeId);
    if (!group?.projectId) {
      section.hidden = true;
      stopCodeScreen();
      return;
    }
    section.hidden = false;
    const tasks = currentRunTasks(group);
    const active = tasks.find((task) => ['running', 'testing', 'reviewing', 'repairing'].includes(String(task.status || '').toLowerCase()));
    if (!active) {
      stopCodeScreen();
      showCodeIdle(section);
      return;
    }
    const title = document.querySelector('#csTask');
    if (title) title.textContent = active.title || '当前任务';
    if (codeScreenTaskId !== active.id) {
      codeScreenTaskId = active.id;
      const pre = document.querySelector('#csCode');
      if (pre) pre.innerHTML = '<span class="cs-dim">// connecting to live task output...</span>';
      void refreshCodeScreen(group, active);
    }
    if (!codeScreenPoll) {
      codeScreenPoll = setInterval(() => {
        const currentGroup = B.groups.find((item) => item.id === B.activeId);
        const currentTasks = currentGroup ? currentRunTasks(currentGroup) : [];
        const current = currentTasks.find((task) => ['running', 'testing', 'reviewing', 'repairing'].includes(String(task.status || '').toLowerCase()));
        if (!currentGroup) { section.hidden = true; stopCodeScreen(); return; }
        if (!current) { stopCodeScreen(); showCodeIdle(section); return; }
        if (current.id !== codeScreenTaskId) {
          codeScreenTaskId = current.id;
          const t = document.querySelector('#csTask');
          if (t) t.textContent = current.title || '当前任务';
        }
        void refreshCodeScreen(currentGroup, current);
      }, 1300);
    }
    if (!codeScreenScroll) {
      codeScreenScroll = setInterval(() => {
        const pre = document.querySelector('#csCode');
        if (!pre || pre.scrollHeight <= pre.clientHeight + 2) return;
        pre.scrollTop += 1;
        if (pre.scrollTop + pre.clientHeight >= pre.scrollHeight - 2) pre.scrollTop = 0;
      }, 55);
    }
  }

  window.__mdcRenderCodeScreen = renderCodeScreen;

  let csVideoObjectUrl = '';
  const csVideoInput = document.querySelector('#csVideoInput');
  if (csVideoInput) {
    csVideoInput.addEventListener('change', () => {
      const file = csVideoInput.files && csVideoInput.files[0];
      if (!file) return;
      const kind = String(file.type || '');
      if (!kind.startsWith('video/') && !kind.startsWith('audio/')) {
        B.toast('请选择视频或音频文件');
        return;
      }
      const video = document.querySelector('#csVideo');
      const section = document.querySelector('#codeScreen');
      if (!video) return;
      if (csVideoObjectUrl) URL.revokeObjectURL(csVideoObjectUrl);
      csVideoObjectUrl = URL.createObjectURL(file);
      video.src = csVideoObjectUrl;
      video.muted = false;
      video.volume = 1;
      video.loop = true;
      video.play().catch(() => B.toast('已载入文件；若没有声音，请再点一次“视频/音乐”并确认播放'));
      section?.classList.add('has-video');
      B.toast(kind.startsWith('audio/') ? '已载入本地音乐，声音已开启' : '已载入本地视频，声音已开启');
    });
  }

  function confirmStart(planSummary, goal) {
    return new Promise((resolve) => {
      const dialog = document.createElement('dialog');
      dialog.id = 'startTaskDialog';
      dialog.innerHTML = '<div class="dialog" style="width:min(560px,calc(100vw - 28px))"><div class="dialog-head"><div><h2>确认启动真实任务？</h2><p>大脑已汇总团队意见。确认后会创建 Run，按这版方案执行。</p></div><button class="x" type="button" aria-label="关闭">×</button></div><div class="label">已确认方案</div><pre style="max-height:240px;overflow:auto;white-space:pre-wrap;background:#f7f8f6;border:1px solid #e4e7e1;border-radius:12px;padding:12px;font-size:12px;line-height:1.6;margin:0 0 12px"></pre><div class="label">原始目标</div><p style="margin:0 0 14px;color:#586056;font-size:13px"></p><div class="dialog-actions"><button class="btn" type="button" data-cancel>取消</button><button class="btn primary" type="button" data-submit>确认启动</button></div></div>';
      document.body.appendChild(dialog);
      dialog.querySelector('pre').textContent = planSummary;
      dialog.querySelectorAll('p')[1].textContent = goal.slice(0, 500);
      const finish = (value) => { if (dialog.open) dialog.close(); dialog.remove(); resolve(value); };
      dialog.querySelector('.x').addEventListener('click', () => finish(false));
      dialog.querySelector('[data-cancel]').addEventListener('click', () => finish(false));
      dialog.querySelector('[data-submit]').addEventListener('click', () => finish(true));
      dialog.addEventListener('cancel', (event) => { event.preventDefault(); finish(false); });
      dialog.showModal();
    });
  }

  function askRejectFeedback() {
    return new Promise((resolve) => {
      const dialog = document.createElement('dialog');
      dialog.id = 'rejectProposalDialog';
      dialog.innerHTML = '<div class="dialog" style="width:min(520px,calc(100vw - 28px))"><div class="dialog-head"><div><h2>哪里不满意？</h2><p>把要改的点告诉大脑，团队会重新讨论并给出一版新方案。</p></div><button class="x" type="button" aria-label="关闭">×</button></div><label class="label" for="rejectFeedback">修改意见<textarea class="field" id="rejectFeedback" rows="4" placeholder="例如：先做最小可运行版本，明确谁负责 exe 打包，验收必须检查真实文件。"></textarea></label><div class="dialog-actions"><button class="btn" type="button" data-cancel>取消</button><button class="btn primary" type="button" data-submit>提交给大脑重新讨论</button></div></div>';
      document.body.appendChild(dialog);
      const finish = (value) => { if (dialog.open) dialog.close(); dialog.remove(); resolve(value); };
      dialog.querySelector('.x').addEventListener('click', () => finish(''));
      dialog.querySelector('[data-cancel]').addEventListener('click', () => finish(''));
      dialog.querySelector('[data-submit]').addEventListener('click', () => {
        const value = String(dialog.querySelector('#rejectFeedback').value || '').trim();
        if (!value) { dialog.querySelector('#rejectFeedback').focus(); return; }
        finish(value);
      });
      dialog.addEventListener('cancel', (event) => { event.preventDefault(); finish(''); });
      dialog.showModal();
      setTimeout(() => dialog.querySelector('#rejectFeedback')?.focus(), 0);
    });
  }

  async function rejectProposal() {
    const group = B.groups.find((item) => item.id === B.activeId);
    if (!group?.projectId) return;
    const goal = group.taskGoal || [...(group.messages || [])].reverse().find((message) => message.kind === 'user')?.text || '';
    const feedback = await askRejectFeedback();
    if (!feedback) return;
    B.toast('已发回大脑，重新讨论中…');
    try {
      await api('/api/projects/' + encodeURIComponent(group.projectId) + '/discuss', { method: 'POST', body: JSON.stringify({ goal, feedback: feedback.trim() }) });
      await reloadActive();
      B.render();
      B.toast('新方案已生成；旧方案的启动按钮已失效');
    } catch (error) {
      B.toast('重新讨论失败：' + error.message);
    }
  }

  document.addEventListener('click', (event) => {
    const planButton = event.target.closest('[data-start-plan]');
    if (!planButton) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    startTaskFromChat();
  }, true);
  document.addEventListener('click', (event) => {
    if (!event.target.closest('[data-reject-plan]')) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    rejectProposal();
  }, true);

  document.querySelector('#startTask')?.addEventListener('click', (event) => {
    event.preventDefault();
    startTaskFromChat();
  });

  document.querySelector('#concurrencyBtn')?.addEventListener('click', () => {
    document.querySelector('#infoBtn')?.click();
    setTimeout(() => document.querySelector('#projectConcurrency')?.focus(), 80);
  });

  async function boot() {
    overlay('正在读取本机项目与 Agent…');
    try {
      if (!window.mdcAuth?.getToken) throw new Error('没有桌面应用会话，请从 Multi 桌面端打开。');
      await loadAll();
        // 额度查询放后台，不阻塞首屏
        void (async () => {
          try {
            const quotaResult = await api('/api/quotas');
            window.__mdcQuotaSnapshot = quotaResult.quotas || null;
            window.__mdcQuotaProviders = quotaResult.quotas?.providers || [];
            if (typeof B.render === "function") B.render();
          } catch { /* 额度不可用不影响页面 */ }
        })();
      // 渲染去重：内容没变化就不重绘，避免整屏闪烁
      const __origRender = B.render.bind(B);
      let __lastRenderSig = '';
      B.render = function patchedRender(...args) {
        try {
          const active = (B.groups || []).find((item) => item.id === B.activeId) || {};
          const msgs = active.messages || [];
          const sig = [
            B.activeId || '',
            msgs.length,
            msgs.slice(-1)[0]?.id || '',
            active.v3Snapshot?.completed ?? '',
            active.pendingPlan?.id || active.activePlan?.id || '',
            (active.pendingStream || []).length,
            document.querySelector('dialog[open]') ? 'dialog' : '',
          ].join('|');
          if (sig === __lastRenderSig) { return; }
          __lastRenderSig = sig;
        } catch { /* 计算失败就正常渲染 */ }
        return __origRender(...args);
      };
      window.__mdcRefresh = async () => { await loadAll(); B.render(); };
      setInterval(() => {
        if (document.hidden || document.querySelector('dialog[open]')) return;
        window.__mdcRefresh?.().catch(() => {});
      }, 3000);
      const draftParam = new URLSearchParams(location.search).get('draft');
      const draftInput = document.querySelector('#input');
      if (draftParam && draftInput) {
        draftInput.value = draftParam;
        draftInput.dispatchEvent(new Event('input', { bubbles: true }));
        draftInput.focus();
      }
      hardenUi();
      const inspector = document.querySelector('#inspector');
      if (inspector) inspector.scrollTop = 0;
      hideOverlay();
      clearTimeout(refreshTimer);
      scheduleRefresh();
      B.toast('已进入项目群聊 · 真实项目数据');
    } catch (error) {
      fail(error.message || String(error));
    }
  }
  document.querySelector('#mobileGroupSelect')?.addEventListener('change', (event) => { B.activeId = event.target.value; localStorage.setItem('mdcActiveGroup', B.activeId); B.render(); reloadActive(); });
  boot();
})();

/* PROJECT_BRAIN_SWITCH: per-project lead provider/model switch. */
(() => {
  'use strict';
  const $ = (selector) => document.querySelector(selector);
  let lastSettings = null;
  let lastLead = null;

  async function api(path, options = {}) {
    let token = '';
    try { token = (await window.mdcAuth?.getToken?.()) || ''; } catch { /* no token */ }
    const headers = { ...(options.headers || {}) };
    if (token) headers['x-mdc-token'] = token;
    if (options.body && !headers['content-type']) headers['content-type'] = 'application/json';
    let response = await fetch(path, { ...options, cache: 'no-store', headers });
    if (response.status === 401 && window.mdcAuth?.refreshToken) {
      const fresh = await window.mdcAuth.refreshToken();
      if (fresh) { headers['x-mdc-token'] = fresh; response = await fetch(path, { ...options, cache: 'no-store', headers }); }
    }
    const body = await response.json().catch(() => null);
    if (!response.ok) throw new Error(body?.error || body?.message || 'HTTP ' + response.status);
    return body;
  }

  function group() {
    const B = window.__chatBridge;
    return B?.groups?.find((item) => item.id === B.activeId) || B?.groups?.[0];
  }

  async function resolveLead() {
    const current = group();
    if (!current) throw new Error('没有当前项目群');
    const response = await (window.attachTeams || ((s) => s))(await api('/api/settings'));
    const settings = response.settings || response;
    lastSettings = settings;
    let teamId = current.teamId;
    if (!teamId) {
      const projects = await api('/api/projects');
      teamId = (projects.items || []).find((item) => item.id === current.id)?.teamId;
    }
    const team = (settings.teams || []).find((item) => item.id === teamId);
    if (!team) throw new Error('当前群还没有团队配置');
    const leadId = team.assignments?.planner?.primaryAgentId || team.members?.find((member) => member.isLead)?.agentId;
    const lead = (settings.agents || []).find((item) => item.id === leadId);
    if (!lead) throw new Error('当前群没有可用的大脑 Agent');
    lastLead = lead;
    return { lead, team, settings };
  }

  function providerOptions(settings) {
    return (settings.providers || []).filter((provider) => provider.enabled && (provider.models || []).some((model) => model.enabled));
  }

  function fillModels(settings, providerId, selectedModelId) {
    const provider = providerOptions(settings).find((item) => item.id === providerId);
    const models = (provider?.models || []).filter((model) => model.enabled);
    const select = $('#brainModel');
    if (!select) return;
    select.innerHTML = models.map((model) => '<option value="' + String(model.id).replace(/"/g, '&quot;') + '">' + String(model.name || model.modelId) + '</option>').join('');
    if (selectedModelId && models.some((model) => model.id === selectedModelId)) select.value = selectedModelId;
  }

  async function openDialog() {
    const dialog = $('#brainDialog');
    if (!dialog) return;
    try {
      const { lead, settings } = await resolveLead();
      const providers = providerOptions(settings);
      const providerSelect = $('#brainProvider');
      providerSelect.innerHTML = providers.map((provider) => '<option value="' + String(provider.id).replace(/"/g, '&quot;') + '">' + String(provider.name || provider.kind) + '</option>').join('');
      const currentProvider = providers.find((provider) => provider.id === lead.providerId) || providers[0];
      if (!currentProvider) throw new Error('没有已启用且带可用模型的 Provider');
      providerSelect.value = currentProvider.id;
      fillModels(settings, currentProvider.id, lead.modelId);
      $('#brainHint').textContent = '当前大脑：' + lead.name + ' · ' + (currentProvider.name || currentProvider.kind);
      providerSelect.onchange = () => fillModels(settings, providerSelect.value, '');
      dialog.showModal();
    } catch (error) {
      window.__chatBridge?.toast?.('切换大脑失败：' + (error.message || error));
    }
  }

  async function save() {
    const dialog = $('#brainDialog');
    const button = $('#brainSave');
    if (!lastLead || !lastSettings) return;
    const providerId = $('#brainProvider')?.value;
    const modelId = $('#brainModel')?.value;
    if (!providerId || !modelId) { window.__chatBridge?.toast?.('请选择 Provider 和模型'); return; }
    button.disabled = true;
    button.textContent = '切换中...';
    try {
      await api('/api/settings/agents/' + encodeURIComponent(lastLead.id), {
        method: 'PATCH',
        body: JSON.stringify({ providerId, modelId }),
      });
      dialog?.close();
      window.__chatBridge?.toast?.('本群大脑已切换，下一轮生效');
      if (window.__mdcRefresh) await window.__mdcRefresh();
    } catch (error) {
      window.__chatBridge?.toast?.('切换失败：' + (error.message || error));
    } finally {
      button.disabled = false;
      button.textContent = '切换大脑';
    }
  }

  document.addEventListener('click', (event) => {
    if (event.target?.id === 'brainSwitch') openDialog();
    if (event.target?.id === 'brainSave') save();
  });
})();

/* QUOTA_BUTTON_PANEL: real quota dialog for the group header. */
(() => {
  'use strict';
  let dialog = null;

  async function token() {
    try { return (await window.mdcAuth?.getToken?.()) || ''; } catch { return ''; }
  }

  async function getQuotas(refresh) {
    const headers = {};
    const t = await token();
    if (t) headers['x-mdc-token'] = t;
    const response = await fetch('/api/quotas?' + (refresh ? 'refresh=1&' : '') + '_=' + Date.now(), { headers, cache: 'no-store' });
    const body = await response.json().catch(() => null);
    if (!response.ok) throw new Error(body?.error || body?.message || ('HTTP ' + response.status));
    return body?.quotas?.providers || [];
  }

  function ensureDialog() {
    if (dialog) return dialog;
    dialog = document.createElement('dialog');
    dialog.id = 'quotaDialog';
    dialog.innerHTML = '<div class="dialog" style="width:min(620px,calc(100vw - 26px))"><div class="dialog-head"><div><h2>额度面板</h2><p>读取各服务商的真实余额/额度；手动额度会标为“手动”。</p></div><button class="x" type="button" data-quota-close aria-label="关闭">×</button></div><div id="quotaDialogBody" style="display:grid;gap:7px;max-height:420px;overflow:auto;padding:2px"><div class="empty">正在读取…</div></div><div class="dialog-actions" style="display:flex;gap:6px;flex-wrap:wrap"><button class="btn" id="quotaManualGpt" type="button">设置 GPT 余额</button><button class="btn" id="quotaWorkbuddyRefresh" type="button">查询 WorkBuddy 积分</button><button class="btn" id="quotaDialogRefresh" type="button">刷新</button><a class="btn" href="/usage.html" style="text-decoration:none">查看总统计</a><button class="btn" data-quota-close type="button">关闭</button></div></div>';
    document.body.appendChild(dialog);
    dialog.addEventListener('click', (event) => {
      if (event.target === dialog || event.target.closest('[data-quota-close]')) dialog.close();
    });
    const gptManualBtn = dialog.querySelector('#quotaManualGpt');
    if (gptManualBtn) {
      gptManualBtn.addEventListener('click', async () => {
        const host = dialog.querySelector('#quotaDialogBody');
        if (!host) return;
        const old = host.querySelector('#mdcGptForm');
        if (old) { old.remove(); return; }
        let current;
        try {
          const res = await fetch('/api/quotas/manual', { cache: 'no-store' });
          const data = await res.json();
          current = data && data.openai ? data.openai.amountUsd : undefined;
        } catch (e) { current = undefined; }
        const form = document.createElement('div');
        form.id = 'mdcGptForm';
        form.style.cssText = 'display:flex;gap:8px;align-items:center;padding:10px;border:1px solid #cfe0f5;border-radius:10px;background:#eef5ff';
        form.innerHTML = '<b style="font-size:12px;color:#2c5d94;white-space:nowrap">GPT 余额（美元）</b>'
          + '<input id="mdcGptAmount" type="number" step="0.01" min="0" value="' + (current === undefined ? '' : current) + '" placeholder="例如 18.5" style="flex:1;min-width:0;padding:6px 8px;border:1px solid #c9d9ee;border-radius:7px;font-size:12.5px">'
          + '<button type="button" id="mdcGptOk" style="padding:6px 12px;border:0;background:#2f6fed;color:#fff;border-radius:7px;cursor:pointer;font-size:12px">保存</button>'
          + '<button type="button" id="mdcGptCancel" style="padding:6px 10px;border:1px solid #c9d9ee;background:#fff;border-radius:7px;cursor:pointer;font-size:12px">取消</button>';
        host.insertBefore(form, host.firstChild);
        const input = form.querySelector('#mdcGptAmount');
        input.focus();
        input.select();
        form.querySelector('#mdcGptCancel').onclick = () => form.remove();
        form.querySelector('#mdcGptOk').onclick = async () => {
          const amount = Number(input.value);
          if (!Number.isFinite(amount) || amount < 0) { input.style.borderColor = '#d14343'; return; }
          try {
            await fetch('/api/quotas/manual', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ amountUsd: amount, note: 'manual' }) });
            form.remove();
            await load(true);
          } catch (e) { window.alert('保存失败：' + e.message); }
        };
      });
    }
    dialog.querySelector('#quotaDialogRefresh').addEventListener('click', () => load(true));
    dialog.querySelector('#quotaWorkbuddyRefresh').addEventListener('click', () => load(true));
    return dialog;
  }

  async function load(refresh) {
    const body = dialog?.querySelector('#quotaDialogBody');
    if (!body) return;
    body.innerHTML = '<div class="empty" style="padding:10px">正在读取额度（实时查询，约 10–20 秒）…</div>';
    try {
      const providers = await getQuotas(refresh);
      let enabledNames = null;
      try {
        const settingsResponse = await fetch('/api/settings', { headers: { 'x-mdc-token': await token() }, cache: 'no-store' });
        const settingsBody = await settingsResponse.json();
        enabledNames = new Set((settingsBody.settings?.providers || []).filter((provider) => provider.enabled).map((provider) => provider.name));
      } catch { /* keep all providers when settings unavailable */ }
      const visibleProviders = enabledNames ? providers.filter((provider) => enabledNames.has(provider.name)) : providers;
      body.innerHTML = visibleProviders.length ? visibleProviders.map((provider) => {
        const tone = provider.ok ? '#2b6b4d' : (provider.manualRequired ? '#9a6a2f' : '#a05247');
        const label = provider.label || (provider.ok ? '可用' : '不可用');
        return '<div style="display:flex;align-items:center;gap:10px;padding:9px 10px;border:1px solid #e0ece4;border-radius:8px;background:#fbfdfb"><span style="font-size:16px">●</span><div style="min-width:0;flex:1"><b style="display:block;font-size:12px;color:#2f5d46">' + esc(provider.name || '服务商') + '</b><small style="display:block;font-size:10px;color:#7b9182">' + esc(provider.manualRequired ? '已连接 · 该服务商不提供余额查询' : label) + '</small></div><b style="font-size:11px;color:' + tone + '">' + (provider.manual ? '手动' : (provider.manualRequired ? '额度未知' : (provider.ok ? '在线' : (provider.label || '不可用')))) + '</b></div>';
      }).join('') + (visibleProviders.some((provider) => provider.manualRequired) ? '<div class="empty" style="padding:2px 4px;text-align:left;font-size:10px;color:#7b9182">WorkBuddy 需用 --remote-debugging-port=9333 启动才能读取积分；否则只能手动。</div>' : '') : '<div class="empty" style="padding:10px">暂无服务商额度数据</div>';
    } catch (error) {
      body.innerHTML = '<div class="empty" style="padding:10px;color:#a05247">额度读取失败：' + esc(error.message || error) + '</div>';
    }
  }

  function esc(value) {
    return String(value ?? '').replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
  }

  document.addEventListener('click', (event) => {
    const button = event.target?.closest?.('#quotaBtn');
    if (!button) return;
    event.preventDefault();
    event.stopPropagation();
    ensureDialog();
    if (typeof dialog.showModal === 'function') dialog.showModal();
    load(false);
  }, true);
})();
