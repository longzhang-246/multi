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
    let body = null;
    try { body = await response.json(); } catch { /* no body */ }
    if (!response.ok) throw new Error(body?.error || `HTTP ${response.status}`);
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
    if (value.includes('workbuddy') || value.includes('work buddy')) return 'brand-workbuddy';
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
    if (value.includes('workbuddy') || value.includes('work buddy')) return 'assets/providers/workbuddy.svg';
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
    const detail = await api(`/api/projects/${encodeURIComponent(project.id)}`);
    const p = detail.project || project;
    const team = p.team || (settings.teams || [])[0] || { members: [] };
    const members = teamMembers(team);
    let conversation = null;
    let messages = [];
    try {
      const conversations = await api(`/api/projects/${encodeURIComponent(p.id)}/conversations`);
      conversation = conversations.conversations?.[0] || null;
      if (conversation) {
        const response = await api(`/api/projects/${encodeURIComponent(p.id)}/conversations/${encodeURIComponent(conversation.id)}/messages?limit=200`);
        messages = response.messages || [];
      }
    } catch { /* project may have no chat yet */ }
    let progress = { tasks: [] };
    try { progress = await api(`/api/projects/${encodeURIComponent(p.id)}/progress`); } catch { /* no tasks */ }
    const tasks = await projectTaskDetails(p.id, progress);
    const activity = await api(`/api/projects/${encodeURIComponent(p.id)}/activity?limit=120`).catch(() => ({ events: [] }));
    const usageSummary = await api('/api/usage/summary').catch(() => ({ totalCostUsd: 0, byProject: {} }));
    const usageRows = await api('/api/usage?limit=500').then((response) => response.usage || []).catch(() => []);
    const handoffs = handoffsFor({ members }, activity);
    const taskMap = Object.fromEntries(tasks.map((task) => [task.id, task]));
    const groupUsage = usageSummary.byProject?.[p.id] || { calls: 0, costUsd: 0 };
    const day = usageSummary.day || new Date().toLocaleDateString('en-CA');
    const modelMap = {};
    const modelTotalMap = {};
    for (const usage of usageRows) {
      if (usage.projectId !== p.id && !(usage.taskId && taskMap[usage.taskId])) continue;
      const key = `${usage.provider || 'unknown'} / ${usage.model || 'unknown'}`;
      modelTotalMap[key] = (modelTotalMap[key] || 0) + (usage.costUsd || 0);
      if (String(usage.createdAt || '').slice(0, 10) !== day) continue;
      modelMap[key] = (modelMap[key] || 0) + (usage.costUsd || 0);
    }
    const usageStats = {
      groupTotal: groupUsage.costUsd || 0,
      groupCalls: groupUsage.calls || 0,
      modelsToday: Object.entries(modelMap).sort((a, b) => b[1] - a[1]).slice(0, 8),
      modelsTotal: Object.entries(modelTotalMap).sort((a, b) => b[1] - a[1]).slice(0, 12),
      globalTotal: usageSummary.totalCostUsd || 0,
      day,
    };
    const open = tasks.find((task) => task.status === 'running' || task.status === 'blocked') || tasks[tasks.length - 1] || null;
    if (open) open.step = stepsForTask(open).find((s) => s.status === 'current')?.number || 1;
    const steps = stepsForTask(open);
    for (const step of steps) {
      step.items = tasks.filter((task) => task.step === step.number);
      step.count = step.items.length;
      step.currentItem = step.items.find((task) => task.id === open?.id)?.id || '';
    }
    const msgs = [];
    for (const message of messages) {
      const kind = messageKind(message);
      if (kind === 'sys') msgs.push({ id: message.id, kind: 'sys', text: message.content, at: fmt(message.createdAt) });
      else msgs.push({ id: message.id, kind, memberId: message.senderAgentId, text: message.content, at: fmt(message.createdAt) });
    }
    if (open) msgs.push({ id: 'taskcard_' + open.id, kind: 'task', taskId: open.id, at: fmt(open.updatedAt) });
    const when = fmt(p.updatedAt || p.createdAt);
    return {
      id: p.id,
      projectId: p.id,
      conversationId: conversation?.id || '',
      rootPath: p.rootPath || '',
      teamId: team.id || p.teamId || '',
      teamMembers: (team.members || []).map((member) => ({ ...member })),
      name: p.name,
      project: p.name,
      leadership: p.projectType === 'leadership-software',
      suggestion: p.projectType === 'suggestion',
      when: when || '—',
      members,
      steps,
      planLocked: true,
      planTaskCount: tasks.length,
      workStarted: tasks.length > 0 || Boolean(open),
      currentTask: open?.id || '',
      tasks: taskMap,
      usageStats,
      handoffList: handoffs,
      currentHandoff: handoffs[0]?.id || '',
      messages: msgs,
      draft: B.groups?.find((g) => g.id === p.id)?.draft || '',
      reply: null,
      demo: false,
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
  async function loadAll() {
    const [settingsResponse, projectsResponse] = await Promise.all([api('/api/settings'), api('/api/projects?size=50')]);
    settings = {
      ...settingsResponse,
      ...(settingsResponse.settings || {}),
      providers: settingsResponse.providers || settingsResponse.settings?.providers || [],
      agents: settingsResponse.agents || settingsResponse.settings?.agents || [],
      providerConnections: settingsResponse.providerConnections || {},
    };
    const projects = projectsResponse.items || [];
    const next = [];
    for (const project of projects) {
      try { next.push(await loadGroup(project)); } catch (error) {
        next.push({
          ...placeholderGroup(),
          id: project.id, projectId: project.id, name: project.name, project: project.name,
          messages: [{ id: 'error-' + project.id, kind: 'sys', text: '项目读取失败：' + error.message, at: '' }],
        });
      }
    }
    B.groups = next.length ? next.sort((a, b) => Number(Boolean(b.leadership)) - Number(Boolean(a.leadership))) : [placeholderGroup()];
    const queueEntry = document.querySelector('#leadershipQueueEntry');
    if (queueEntry) queueEntry.style.display = B.groups.some((group) => group.suggestion || group.leadership) ? 'block' : 'none';
    B.apiConnected = Object.values(settings.providerConnections || {}).some((state) => state?.state === 'connected');
    B.activeId = B.groups.some((g) => g.id === B.activeId) ? B.activeId : B.groups[0].id;
    B.render();
    applyRealLabels();
  }
  function applyRealLabels() {
    const strip = document.querySelector('.strip-left');
    if (strip) strip.innerHTML = '<span class="demo-pill" style="background:#e4f3e9;border-color:#cbe4d5;color:#1f654b"><i class="demo-dot"></i>真实项目</span><span>来自本机 Supervisor · 项目、任务和聊天会保留在现有数据中</span>';
    document.querySelectorAll('.demo-badge').forEach((node) => { node.textContent = 'LIVE'; node.style.background = '#e6f4eb'; node.style.borderColor = '#cce5d8'; node.style.color = '#27745b'; });
    const kicker = document.querySelector('.kicker'); if (kicker) kicker.textContent = '五步交付 · LIVE';
    const foot = document.querySelector('.insp-foot span'); if (foot) foot.textContent = '本地项目 · 真实事件';
    const apiText = document.querySelector('#apiEntryText');
    if (apiText) {
      const connections = Object.entries(settings?.providerConnections || {}).filter(([, v]) => v?.state === 'connected').map(([k]) => k);
      apiText.textContent = B.apiConnected ? `${connections.length} 个 Provider 已连接` : '未连接 · 发送任务前会拦截';
    }
    const apiDot = document.querySelector('#apiDot'); if (apiDot) apiDot.classList.toggle('off', !B.apiConnected);
  }
  function setApiLive() {
    B.apiConnected = Object.values(settings?.providerConnections || {}).some((state) => state?.state === 'connected');
    applyRealLabels();
  }
  async function openRealApi() {
    try {
      const fresh = await api('/api/settings');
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
        settings = await api('/api/settings');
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
        settings = await api('/api/settings');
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
        settings = await api('/api/settings');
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
      settings = await api('/api/settings');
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
  async function realSend(event) {
    if (event) { event.preventDefault(); event.stopImmediatePropagation(); }
    const group = B.groups.find((g) => g.id === B.activeId);
    const input = document.querySelector('#input');
    const text = input.value.trim();
    if (!group || !text || busy) return;
    if (!group.projectId) { B.toast('请先用左侧“建群”创建项目'); return; }
    if (!B.apiConnected) {
      group.draft = input.value;
      group.messages.push({ id: 'noapi-' + Date.now(), kind: 'noapi', text: '', at: '' });
      B.render();
      B.toast('API 未连接：输入已保留，连接后可继续');
      return;
    }
    busy = true;
    group.draft = '';
    B.render();
    try {
      if (document.querySelector('#taskMode').classList.contains('active')) {
        await api(`/api/projects/${encodeURIComponent(group.projectId)}/conversations/${encodeURIComponent(group.conversationId || '')}/messages`, {
          method: 'POST', body: JSON.stringify({ content: text, respond: false }),
        }).catch(() => null);
        const accepted = await api("/api/autonomous/run", { method: "POST", body: JSON.stringify({ projectId: group.projectId, goal: text }) });
        B.toast("任务已提交，正在后台运行");
        await reloadActive();
        void watchAutonomousRun(accepted.runId, group.id);
        scheduleRefresh();
      } else {
        const result = await api(`/api/projects/${encodeURIComponent(group.projectId)}/conversations/${encodeURIComponent(group.conversationId || '')}/messages`, {
          method: 'POST', body: JSON.stringify({ content: text, respond: true, broadcast: !text.includes('@') }),
        });
        B.toast(result.reply ? 'Agent 已回复' : '消息已保存');
        await reloadActive();
      }
    } catch (error) {
      group.messages.push({ id: 'err-' + Date.now(), kind: 'sys', text: '请求失败：' + error.message, at: '' });
      group.draft = text;
      if (input) input.value = text;
      B.render();
      B.toast(error.message);
    } finally {
      busy = false;
    }
  }
  async function watchAutonomousRun(runId, groupId) {
    while (runId) {
      await new Promise((resolve) => setTimeout(resolve, 3000));
      try {
        const { run } = await api("/api/orchestrator/runs/" + encodeURIComponent(runId));
        if (B.activeId === groupId) await reloadActive();
        if (!["queued", "running", "paused"].includes(run.status)) {
          if (B.activeId === groupId) B.toast(run.status === "completed" ? "任务已通过验收" : (run.error || "请查看项目进度"));
          return;
        }
      } catch {
        if (B.activeId === groupId) B.toast("暂时无法刷新进度，请查看项目状态");
        return;
      }
    }
  }
  async function reloadActive() {
    const group = B.groups.find((g) => g.id === B.activeId);
    if (!group?.projectId) return;
    try {
      const fresh = await loadGroup({ id: group.projectId, name: group.name });
      const index = B.groups.findIndex((g) => g.id === group.id);
      if (index >= 0) B.groups[index] = fresh;
      B.render();
      applyRealLabels();
    } catch (error) {
      B.toast('刷新失败：' + error.message);
    }
  }
  function scheduleRefresh() {
    clearTimeout(refreshTimer);
    refreshTimer = setTimeout(async () => { await reloadActive(); scheduleRefresh(); }, 15000);
  }
  async function createRealGroup(event) {
    if (event) { event.preventDefault(); event.stopImmediatePropagation(); }
    const name = document.querySelector('#newName').value.trim();
    const error = document.querySelector('#newError');
    if (!name) { error.textContent = '请先给项目群起一个名字。'; error.classList.add('show'); return; }
    try {
      await api('/api/projects', { method: 'POST', body: JSON.stringify({ name, description: '项目群聊' }) });
      document.querySelector('#newDialog').close();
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
    if (body) body.innerHTML = `<div style="display:flex;align-items:center;gap:10px;padding-bottom:10px;border-bottom:1px solid #edf4ef"><div class="composite">${infoMembers.slice(0,4).map((m) => m.logo ? `<span class="av brand"><img src="${esc(m.logo)}" alt=""></span>` : `<span class="av ${m.color}">${ic(m.icon)}</span>`).join('')}</div><div><b style="font-size:13px">${esc(group.name)}</b><div style="font-size:9px;color:#8b9e91;margin-top:2px">${esc(group.project)} · ${infoMembers.length} 个模型 · ${esc(group.when)}</div></div><span class="demo-badge" style="margin-left:auto">LIVE</span></div><div class="model-card-grid">${infoMembers.map((m) => `<div class="model-card"><span class="model-tile">${m.logo ? `<span class="av brand"><img src="${esc(m.logo)}" alt=""></span>` : `<span class="av ${m.color}">${ic(m.icon)}</span>`}</span><b>${esc(m.provider)}</b><small>${esc(m.model)}</small>${!group.suggestion && m.id !== brainMember?.agentId ? `<button type="button" data-remove-member="${esc(m.id)}" style="margin-top:5px;border:1px solid #ecd4ce;border-radius:5px;background:#fff8f6;color:#a05247;font-size:8px;padding:2px 7px;cursor:pointer">移除</button>` : ''}</div>`).join('')}</div><p class="note">${group.suggestion ? '建议群只接收其他群大脑提交的软件改进建议，只讨论方案，不修改软件源码，不派发代码任务。' : group.leadership ? '领导群权限仅限软件本体仓库：规划/开发/审查/测试/集成五个角色不跨项目访问。' : '群设置只影响这个项目；删除采用归档，不删除源码、任务和历史。'}</p>`;
    if (body) body.insertAdjacentHTML('beforeend', '<p class="note" style="background:#f7faf7;border-color:#dce8df;color:#708779">不再手动分配五个职务；方案确认后由大脑统一分配任务和权限。</p>');
    body?.querySelectorAll('[data-remove-member]').forEach((button) => {
      button.addEventListener('click', () => removeRealMember(group, button.dataset.removeMember), true);
    });
    const actions = document.querySelector('#infoDialog .dialog-actions');
    if (actions) {
      const management = group.suggestion
        ? '<button class="btn" id="addMember" type="button">添加成员</button><button class="btn" id="leadershipReports" type="button">建议列表</button><button class="btn" id="renameGroup" type="button">重命名</button><button class="btn" id="deleteGroup" type="button" style="border-color:#eccdc7;color:#a15348">归档群聊</button><button class="btn" id="purgeGroup" type="button" style="border-color:#dcb4ad;color:#9b3f35;font-weight:750">彻底删除</button>'
        : group.leadership
          ? '<button class="btn" id="leadershipReports" type="button">建议列表</button><span class="status" style="font-size:9px;color:#8a9f90">领导群 · 不可删除</span>'
          : '<button class="btn" id="addMember" type="button">添加成员</button><button class="btn" id="reportSoftware" type="button">提交改进建议</button><button class="btn" id="mySuggestions" type="button">我的建议记录</button><button class="btn" id="renameGroup" type="button">重命名</button><button class="btn" id="deleteGroup" type="button" style="border-color:#eccdc7;color:#a15348">归档群聊</button><button class="btn" id="purgeGroup" type="button" style="border-color:#dcb4ad;color:#9b3f35;font-weight:750">彻底删除</button>';
      actions.innerHTML = `${management}<button class="btn primary" data-close="infoDialog" type="button">关闭</button>`;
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
  function renderConfiguredRoles() {
    const preview = document.querySelector('#rolePreview');
    if (!preview) return;
    const models = configuredModels();
    if (!models.length) {
      preview.innerHTML = '<div class="empty" style="padding:7px">没有已连接且已启用模型的 Provider。请先在 API 连接中保存 Key。</div>';
      return;
    }
    const cards = models.map((model) => {
      const logo = model.logoClass ? `<span class="av brand ${model.logoClass}" style="width:28px;height:28px"></span>` : `<span class="av brand" style="width:28px;height:28px">${ic('key')}</span>`;
      return `<label style="display:flex;align-items:center;gap:5px;border:1px solid #e1ece5;border-radius:6px;padding:5px;background:#fbfdfb;font-size:9px;color:#587664;cursor:pointer"><input type="checkbox" data-model-pick value="${esc(model.providerId)}|${esc(model.modelId)}" checked>${logo}<span style="min-width:0"><b style="display:block;font-size:9px;color:#42614f">${esc(model.providerName)}</b><small style="display:block;font-size:8px;color:#90a297;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:95px">${esc(model.modelName)}</small></span></label>`;
    }).join('');
    preview.innerHTML = `<div style="font-size:9px;color:#668170;margin:2px 0 5px">已连接的模型（${models.length} 个）· GPT 默认当大脑，其他勾选模型加入为待分配成员</div><div style="display:grid;grid-template-columns:1fr 1fr;gap:4px">${cards}</div>`;
  }
  function renderAutoRoles() {
    const target = document.querySelector('#roleAuto');
    if (!target) return;
    const models = configuredModels();
    const selected = [...document.querySelectorAll('#rolePreview [data-model-pick]:checked')]
      .map((input) => models.find((model) => `${model.providerId}|${model.modelId}` === input.value)).filter(Boolean);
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
    document.querySelector('#newName').value = '';
    const nameInput = document.querySelector('#newName');
    if (nameInput) nameInput.focus();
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
    const preview = document.querySelector('#rolePreview');
    if (preview) preview.style.maxHeight = '300px';
  }
  function backendRole(roleKey) {
    return roleKey === 'plan' ? 'planner' : roleKey === 'review' ? 'reviewer' : roleKey === 'deliver' ? 'integrator' : 'worker';
  }
  async function ensureRoleAgent(role, modelValue, permissions, groupName) {
    const [providerId, modelId] = String(modelValue || '').split('|');
    if (!providerId || !modelId) throw new Error('每个角色都必须选择一个已配置模型');
    if (!permissions.length) throw new Error(role[1] + '至少选择一个权限');
    let name = `${groupName} · ${role[2]}`;
    let suffix = 2;
    while ((settings.agents || []).some((agent) => agent.name === name)) name = `${groupName} · ${role[2]} ${suffix++}`;
    const existing = (settings.agents || []).find((agent) => agent.name === name && agent.providerId === providerId && agent.modelId === modelId);
    if (existing) return existing;
    const created = await api('/api/settings/agents', {
      method: 'POST',
      body: JSON.stringify({
        name, role: backendRole(role[0]), providerId, modelId, permissions,
        capabilities: ['software-development'], tools: ['readFile', 'writeFile'],
        systemPrompt: '遵守工程规则、预算、ReviewGate 与最小权限。', inputFormat: 'text', outputFormat: 'files+summary',
        budgetUsd: 2, timeoutMs: 120000, concurrency: 1, autoJoin: true,
      }),
    });
    const agent = created.agent;
    const tested = await api(`/api/settings/agents/${encodeURIComponent(agent.id)}/test`, { method: 'POST', body: '{}' });
    if (!tested.agent?.test?.passed) throw new Error(`${role[1]} Agent 校验失败：${tested.agent?.test?.message || '配置不完整'}`);
    const enabled = await api(`/api/settings/agents/${encodeURIComponent(agent.id)}/enable`, { method: 'POST', body: '{}' });
    return enabled.agent || agent;
  }
  async function createConfiguredGroup(event) {
    if (event) { event.preventDefault(); event.stopImmediatePropagation(); }
    const name = document.querySelector('#newName').value.trim();
    const error = document.querySelector('#newError');
    const button = document.querySelector('#create');
    if (!name) { error.textContent = '请先给项目群起一个名字。'; error.classList.add('show'); return; }
    const models = [...document.querySelectorAll('#rolePreview [data-model-pick]:checked')].map((input) => input.value);
    if (!models.length) { error.textContent = '至少选择一个已连接模型。'; error.classList.add('show'); return; }
    if (button) { button.disabled = true; button.textContent = '创建中…'; }
    try {
      const rootPath = document.querySelector('#newRoot')?.value.trim() || '';
      const initGit = document.querySelector('#initGit')?.checked === true;
      const configured = configuredModels();
      const selected = [...document.querySelectorAll('#rolePreview [data-model-pick]:checked')].map((input) => input.value);
      let gptModel = selected.find(isGptModelValue);
      if (!gptModel) {
        const gptChoice = configured.find((model) => isGptModelValue(`${model.providerId}|${model.modelId}`));
        if (gptChoice) gptModel = `${gptChoice.providerId}|${gptChoice.modelId}`;
      }
      if (!gptModel) throw new Error('至少需要一个 GPT/OpenAI 模型作为大脑');
      let brainModel = gptModel;
      let brainAgent;
      try {
        brainAgent = await ensureRoleAgent(['plan', '方案制定', '大脑', 'spark'], brainModel, roleDefaults('plan'), name);
      } catch (gptError) {
        const fallback = configured.find((model) => !isGptModelValue(`${model.providerId}|${model.modelId}`));
        if (!fallback) throw new Error(`GPT 大脑不可用，且没有备用模型：${gptError.message}`);
        brainModel = `${fallback.providerId}|${fallback.modelId}`;
        brainAgent = await ensureRoleAgent(['plan', '方案制定', '大脑', 'spark'], brainModel, roleDefaults('plan'), name);
        B.toast(`GPT 不可用，已用 ${fallback.providerName} / ${fallback.modelName} 当大脑`);
      }
      const memberModels = [...new Set([...selected, gptModel, brainModel])].filter((value) => value && value !== brainModel);
      const memberAgents = [];
      for (const modelValue of memberModels) {
        const agent = await ensureRoleAgent(['build', '代码实现', '成员', 'code'], modelValue, roleDefaults('build'), name);
        memberAgents.push(agent);
      }
      const members = [
        { agentId: brainAgent.id, projectRole: 'planner', isLead: true, enabled: true, priority: 100 },
        ...memberAgents.map((agent, index) => ({ agentId: agent.id, projectRole: 'member', isLead: false, enabled: true, priority: 90 - index })),
      ];
      const baseTeamName = `${name} · 群团队`;
      let teamName = baseTeamName;
      let teamSuffix = 2;
      while ((settings.teams || []).some((team) => team.name === teamName)) teamName = `${baseTeamName} ${teamSuffix++}`;
      const teamResponse = await api('/api/settings/teams', { method: 'POST', body: JSON.stringify({ name: teamName, description: '项目群聊：GPT 大脑 + 待分配成员', members }) });
      const team = teamResponse.team;
      const projectResponse = await api('/api/projects', { method: 'POST', body: JSON.stringify({ name, description: '项目群聊', teamId: team.id, leadAgentId: brainAgent.id, ...(rootPath ? { rootPath, initGit } : {}) }) });
      document.querySelector('#newDialog').close();
      settings = await api('/api/settings');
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
      #taskMode{display:none!important}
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
  function renderUsageNew() {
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
    const u = group?.usageStats || {};
    const today = new Map(u.modelsToday || []);
    const totals = new Map(u.modelsTotal || []);
    const names = [...new Set([...totals.keys(), ...today.keys()])];
    const money = (value) => '$' + Number(value || 0).toFixed(6);
    const groupToday = [...today.values()].reduce((sum, value) => sum + Number(value || 0), 0);
    panel.innerHTML = `${names.length ? `<div class="usage-models" style="border-top:0;padding-top:0">${names.map((name) => `<div class="usage-model"><span>${esc(name)}</span><b>累计 ${money(totals.get(name))} · 今日 ${money(today.get(name))}</b></div>`).join('')}</div>` : '<div class="usage-global">还没有模型消耗记录</div>'}<div class="usage-row" style="margin-top:6px"><span>本群总消耗</span><b>${money(u.groupTotal)}</b></div><div class="usage-row"><span>本群今日</span><b>${money(groupToday)}</b></div><div class="usage-global">全部项目当前总消耗：<b>${money(u.globalTotal)}</b></div>`;
  }
  function installCommanderButton() {
    const taskButton = document.querySelector('#taskMode');
    if (!taskButton || document.querySelector('#confirmPlan')) return;
    taskButton.insertAdjacentHTML('afterend', '<button class="task-mode" id="confirmPlan" type="button" title="由总指挥根据任务复杂度和模型余额分配" style="border-color:#b9d9c5;background:#e8f5ed;color:#246246;font-weight:750">确认方案，开始分配</button>');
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
        button.disabled = false; button.textContent = '确认方案，开始分配';
      }
    }, true);
  }
  function openAssignmentPreview(group, goal, firstPreview) {
    let dialog = document.querySelector('#assignPreviewDialog');
    if (!dialog) {
      dialog = document.createElement('dialog');
      dialog.id = 'assignPreviewDialog';
      dialog.innerHTML = '<div class="dialog" style="width:min(680px,calc(100vw - 26px));max-height:86vh;overflow:auto"><div class="dialog-head"><div><h2>分配前额度检查</h2><p>总指挥只会把任务分给余额/额度充足且能力匹配的模型。</p></div><button class="x" type="button" aria-label="关闭">×</button></div><div id="assignPreviewBody"></div><div class="dialog-actions" style="display:flex;gap:6px;flex-wrap:wrap"><button class="btn" id="assignPreviewRecharge" type="button">去充值 / 设置余额</button><button class="btn" id="assignPreviewRecheck" type="button">重新检查</button><button class="btn primary" id="assignPreviewContinue" type="button">继续分配</button><button class="btn" data-close-preview type="button">取消</button></div></div>';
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
        const result = await api(`/api/projects/${encodeURIComponent(group.projectId)}/assign`, { method: 'POST', body: JSON.stringify({ goal }) });
        dialog.close();
        B.toast(`总指挥 ${result.commander?.name || ''} 已分配 ${result.assignments?.length || 0} 个任务`);
        await loadAll();
      } catch (error) {
        B.toast('总指挥分配失败：' + error.message);
      } finally { continueButton.disabled = false; continueButton.textContent = '继续分配'; }
    };
    if (!dialog.open) dialog.showModal();
  }
  function installGlobalQuotaBar() {
    if (document.querySelector('#globalQuotaBar')) return;
    const bar = document.createElement('div');
    bar.id = 'globalQuotaBar';
    bar.className = 'global-quota-bar';
    bar.innerHTML = '<span class="gq-title">余额</span><span class="gq-chip" data-quota="loading">读取中…</span><button class="gq-refresh" id="globalQuotaRefresh" type="button">刷新</button>';
    document.body.insertBefore(bar, document.querySelector('.app'));
    document.body.classList.add('has-global-quota');
    const render = async (force = false) => {
      const button = document.querySelector('#globalQuotaRefresh');
      if (button) button.disabled = true;
      try {
        const result = await api(`/api/quotas?${force ? 'refresh=1&' : ''}_=${Date.now()}`);
        const q = result.quotas || {};
        const ds = q.deepseek || {};
        const oa = q.openai || {};
        const qw = q.qwen || {};
        const cx = q.codex || {};
        const p5 = cx.ok ? Math.max(0, 100 - Number(cx.primaryUsed || 0)) : null;
        const pw = cx.ok ? Math.max(0, 100 - Number(cx.secondaryUsed || 0)) : null;
        const set = (key, text, tone) => {
          const chip = document.querySelector(`[data-quota="${key}"]`);
          if (!chip) return;
          chip.textContent = text;
          chip.dataset.tone = tone || '';
          chip.title = text;
        };
        const providers = q.providers || [];
        const title = bar.querySelector('.gq-title');
        const refresh = bar.querySelector('#globalQuotaRefresh');
        bar.querySelectorAll('.gq-chip').forEach((chip) => chip.remove());
        if (refresh) {
          for (const provider of providers) {
            const chip = document.createElement('span');
            chip.className = 'gq-chip';
            chip.dataset.quota = provider.id;
            chip.dataset.tone = provider.ok ? 'ok' : 'off';
            chip.textContent = `${provider.name} ${provider.label}`;
            chip.title = provider.manualRequired ? '该服务商没有可用余额接口，请手动配置' : provider.label;
            bar.insertBefore(chip, refresh);
          }
          if (!providers.length) {
            const chip = document.createElement('span');
            chip.className = 'gq-chip'; chip.dataset.quota = 'none'; chip.dataset.tone = 'off'; chip.textContent = '暂无服务商';
            bar.insertBefore(chip, refresh);
          }
        }
      } catch (error) {
        document.querySelectorAll('[data-quota]').forEach((chip) => { chip.textContent = '余额读取失败'; chip.dataset.tone = 'off'; });
      } finally {
        if (button) button.disabled = false;
      }
    };
    document.querySelector('#globalQuotaRefresh')?.addEventListener('click', () => render(true), true);
    render();
    setInterval(() => render(), 60_000);
  }
  function installSuggestionPanel() {
    const inspector = document.querySelector('.inspector');
    if (!inspector) return;
    document.querySelector('#quotaPanel')?.remove();
    if (document.querySelector('#suggestionPanel')) return;
    const firstSection = inspector.querySelector('.section');
    const section = document.createElement('div');
    section.className = 'section';
    section.id = 'suggestionPanel';
    section.innerHTML = '<div class="section-head"><b>建议列表</b><button class="reduce" id="suggestionPanelRefresh" type="button">刷新</button></div><div id="suggestionList"><div class="empty" style="padding:7px">正在读取…</div></div>';
    if (firstSection) inspector.insertBefore(section, firstSection); else inspector.appendChild(section);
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
    let selectedValue = '';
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
    grid.innerHTML = choices.map((choice) => {
      const icon = choice.logoClass
        ? `<span class="av brand ${choice.logoClass}" style="width:44px;height:44px;border-radius:11px"></span>`
        : choice.logo
          ? `<span class="av brand" style="width:44px;height:44px;border-radius:11px"><img src="${esc(choice.logo)}" alt=""></span>`
          : `<span class="av green" style="width:44px;height:44px;border-radius:11px">${ic('key')}</span>`;
      return `<button type="button" data-member-model="${esc(choice.providerId)}|${esc(choice.modelId)}" style="display:flex;flex-direction:column;align-items:center;gap:5px;padding:11px 7px 9px;border:1px solid #e1ece5;border-radius:10px;background:#fbfdfb;cursor:pointer"><span style="display:grid;place-items:center;width:58px;height:58px;border-radius:14px;background:#fff;border:1px solid #e4eee8;box-shadow:0 3px 10px rgba(32,82,55,.07)">${icon}</span><b style="font-size:10px;color:#405f4e;max-width:100%;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(choice.providerName)}</b><small style="font-size:8px;color:#91a397;max-width:100%;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(choice.modelName)}</small></button>`;
    }).join('');
    grid.querySelectorAll('[data-member-model]').forEach((card) => {
      card.addEventListener('click', () => {
        selectedValue = card.dataset.memberModel || '';
        grid.querySelectorAll('[data-member-model]').forEach((item) => {
          item.style.borderColor = item === card ? '#8fc7a7' : '#e1ece5';
          item.style.background = item === card ? '#eef8f2' : '#fbfdfb';
          item.style.boxShadow = item === card ? 'inset 0 0 0 1px #8fc7a7' : 'none';
        });
      });
    });
    submit.onclick = async (click) => {
      click.preventDefault();
      if (!selectedValue) { status.textContent = '请选择一个模型'; return; }
      submit.disabled = true;
      try {
        const memberRole = ['build', '代码实现', '成员', 'code'];
        const agent = await ensureRoleAgent(memberRole, selectedValue, roleDefaults('build'), group.name);
        if ((team.members || []).some((member) => member.agentId === agent.id)) throw new Error('这个 Agent 已在群里');
        const members = [...(team.members || []), { agentId: agent.id, projectRole: 'member', isLead: false, enabled: true, priority: Math.min(99, ...(team.members || []).map((member) => member.priority || 0)) - 1 }];
        await api(`/api/settings/teams/${encodeURIComponent(team.id)}`, { method: 'PATCH', body: JSON.stringify({ members }) });
        dialog.close();
        await loadAll();
        B.toast('成员已加入，等待规划者分配职务');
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
    installUiFixes();
    installGlobalQuotaBar();
    installCommanderButton();
    installSuggestionPanel();
    if (!document.querySelector('#usageNew')) setTimeout(renderUsageNew, 0);
    setInterval(renderUsageNew, 1200);
    document.addEventListener('click', () => setTimeout(renderUsageNew, 80), true);
    const infoButton = document.querySelector('#infoBtn');
    if (infoButton) { infoButton.title = '群设置：重命名 / 归档'; infoButton.setAttribute('aria-label', '群设置：重命名或归档群聊'); }
    const apiEntry = document.querySelector('#apiEntry');
    if (apiEntry && !document.querySelector('#rulesEntry')) {
      apiEntry.insertAdjacentHTML('afterend', '<a class="rules-entry" id="helpEntry" href="/help.html" style="display:block;width:100%;margin-top:6px;border:1px solid #cfe3d7;border-radius:7px;background:#f5fbf7;color:#2c6b4f;padding:6px 8px;font-size:9px;text-align:left;font-weight:700;text-decoration:none">帮助文档 · 全部功能说明</a><a class="rules-entry" id="settingsEntry" href="/settings.html" style="display:block;width:100%;margin-top:6px;border:1px solid #cfe3d7;border-radius:7px;background:#eef8f2;color:#2c6b4f;padding:6px 8px;font-size:9px;text-align:left;font-weight:700;text-decoration:none">设置 · 服务商 / 模型 / 职务权限</a><button class="rules-entry" id="rulesEntry" type="button" style="width:100%;margin-top:5px;border:1px solid #dce8df;border-radius:7px;background:#fbfdfb;color:#63806d;padding:6px 8px;font-size:9px;text-align:left">规则经验 · 工程规则与踩坑记录</button><button class="rules-entry" id="archiveEntry" type="button" style="width:100%;margin-top:5px;border:1px solid #dce8df;border-radius:7px;background:#fbfdfb;color:#63806d;padding:6px 8px;font-size:9px;text-align:left">归档箱 · 恢复已完成项目</button><button class="rules-entry" id="leadershipQueueEntry" type="button" style="display:none;width:100%;margin-top:5px;border:1px solid #cfe3d7;border-radius:7px;background:#eef8f2;color:#2c6b4f;padding:6px 8px;font-size:9px;text-align:left;font-weight:700">建议群 · 软件改进建议</button>');
      document.querySelector('#rulesEntry')?.addEventListener('click', openRules, true);
      document.querySelector('#archiveEntry')?.addEventListener('click', openArchiveBin, true);
      document.querySelector('#leadershipQueueEntry')?.addEventListener('click', openLeadershipQueue, true);
    }
    document.querySelectorAll('#apiOn,#apiOff').forEach((node) => { node.style.display = 'none'; });
    const note = document.querySelector('#apiDialog .note'); if (note) note.textContent = '';
    document.querySelector('#apiDialog h2').textContent = 'API 连接';
    document.querySelector('#apiDialog p').textContent = '密钥只保存在后端；这里展示真实连接状态，不读取或保存密钥。';
    document.querySelector('#apiHelp')?.remove();
    document.addEventListener('click', (event) => {
      if (event.target.closest('#apiSide') || event.target.closest('#apiEntry')) {
        event.preventDefault(); event.stopImmediatePropagation(); openSettingsPage();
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
        event.preventDefault(); event.stopImmediatePropagation(); openSettingsPage();
      }
      if ((event.ctrlKey || event.metaKey) && event.key === ',') {
        event.preventDefault(); event.stopImmediatePropagation(); openSettingsPage();
      }
    }, true);
    document.querySelector('#groups')?.addEventListener('contextmenu', (event) => {
      const row = event.target.closest('[data-group]');
      if (!row) return;
      event.preventDefault();
      B.activeId = row.dataset.group;
      B.render();
      openRealInfo();
    });
  }
  async function boot() {
    overlay('正在读取本机项目与 Agent…');
    try {
      if (!window.mdcAuth?.getToken) throw new Error('没有桌面应用会话，请从 Multi 桌面端打开。');
      await loadAll();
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
  boot();
})();
