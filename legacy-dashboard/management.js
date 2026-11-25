'use strict';

(() => {
  const find = (selector) => document.querySelector(selector);
  const panel = find('#management');
  const controls = find('#managementControls');
  const results = find('#managementResults');
  const pagination = find('#managementPagination');
  const dialog = find('#managementDialog');
  const chatDialog = find('#managementChatDialog');
  const chatMessages = find('#managementChatMessages');
  const chatError = find('#managementChatError');
  const previewDialog = find('#managementPreviewDialog');
  let chatProjectId = '';
  let chatConversationId = '';
  const form = find('#managementCreate');
  const labels = { Pending: '等待处理', Ready: '等待开始', Running: '正在开发', Retrying: '正在重试', Review: '等待检查', Blocked: '受阻', Completed: '已完成', Failed: '失败', Cancelled: '已取消' };
  const groups = { '': '全部任务', active: '正在开发', waiting: '等待处理', completed: '已完成', failed: '失败任务' };
  const pages = { 'my-projects': '我的项目', 'development-tasks': '开发任务' };
  const date = (value) => value ? new Date(value).toLocaleString(window.studioLocale.formatLocale(), { dateStyle: 'medium', timeStyle: 'short' }) : '暂无记录';
  const text = escapeHtml;
  const pill = (status) => `<span class="management-pill" data-state="${text(status)}">${text(labels[status] || status)}</span>`;
  const button = (action, title, id = '') => `<button type="button" data-action="${action}" data-id="${text(id)}">${title}</button>`;
  let view;
  let epoch = 0;
  let timer;

  async function request(path, options = {}) {
    const response = await authFetch('/api/' + path, { signal: AbortSignal.timeout(12000), ...options });
    const body = await response.json();
    if (!response.ok) throw new Error(body.error || `请求失败（${response.status}）`);
    return body;
  }

  function openingControls() {
    const search = '<input id="managementSearch" type="search" aria-label="关键词" placeholder="搜索名称或关键词">';
    if (view.page === 'my-projects') return `<div class="management-toolbar">${search}<select id="managementSort" aria-label="项目排序"><option value="">最近更新</option><option value="name">项目名称</option></select></div>`;
    return `<div class="management-tabs" aria-label="任务状态">${Object.entries(groups).map(([key, label]) => `<button type="button" data-group="${key}" aria-pressed="${!key}">${label}</button>`).join('')}</div>
      <div class="management-toolbar">${search}<select id="managementProject" aria-label="按项目筛选"><option value="">全部项目</option></select></div>`;
  }

  async function loadProjectOptions(current) {
    const select = find('#managementProject');
    if (!select) return;
    const list = [];
    let page = 1;
    try {
      for (;;) {
        const response = await request(`projects?size=50&page=${page}`);
        if (view !== current) return;
        list.push(...response.items);
        if (page >= response.pages) break;
        page += 1;
      }
      for (const project of list) {
        const option = new Option(project.name, project.id);
        option.dataset.i18nRaw = '';
        select.add(option);
      }
      select.value = current.projectId || '';
    } catch {
      if (view === current) select.options[0].text = '项目列表读取失败';
    }
  }

  function renderProjects(items) {
    return `<div class="management-grid">${items.map((project) => `<article class="management-card">
      <span class="management-card-mark" aria-hidden="true">${text([...project.name][0])}</span>
      <div><h3 data-i18n-raw>${text(project.name)}</h3><span class="management-pill">${project.archived ? '已归档' : '正常'}</span></div>
      <p ${project.description ? 'data-i18n-raw' : ''}>${text(project.description || '暂无项目描述')}</p>
      <span class="management-meta"><span>最近更新</span> ${date(project.updatedAt)}</span>
      <div><span class="management-meta">最近开发任务</span><p>${text(project.latestTask?.title || '暂无开发任务')}</p>${project.latestTask ? pill(project.latestTask.status) : ''}</div>
      <div class="management-actions">${view.id === project.id ? '' : button('project', '项目详情', project.id)}${button('chat', '项目聊天', project.id)}${button('preview', 'Agent 预览', project.id)}${button('workspace', '打开项目', project.id)}</div>
    </article>`).join('')}</div>`;
  }

  function renderTasks(items) {
    return `<div class="management-table">${items.map((task) => `<article class="management-row">
      <div><h3 data-i18n-raw>${text(task.title)}</h3><p>${text(task.projectName || '未知项目')}</p></div>
      <div>${task.pendingApproval ? '<span class="management-pill">等待审批</span>' : pill(task.status)}</div>
      <div class="management-task-progress" aria-label="任务进度"><progress max="100" value="${task.progress?.percent ?? 0}"></progress><small>${task.progress?.percent === null ? '进度不确定' : `${task.progress?.percent ?? 0}%`} · ${text(task.progress?.stageLabel || '等待阶段')}</small></div>
      <div class="management-actions">${button('task', '任务详情', task.id)}</div>
    </article>`).join('')}</div>`;
  }

  const phases = [
    ['需求分析', ['planner']], ['制定开发计划', ['planner']], ['编写程序', ['develop']],
    ['检查程序', ['review', 'final_review']], ['修复问题', []], ['测试验证', []], ['最终交付', ['integrate']],
  ];
  function timeline(detail) {
    const events = detail.orchestration?.events || [];
    const review = detail.reviews.at(-1);
    const test = [...detail.tests, ...detail.repairTests].sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
    return phases.map(([name, stages], index) => {
      const evidence = events.filter((event) => stages.includes(event.stage)).at(-1);
      if (index === 2 && !detail.runs.length) return { name };
      if (index === 3 && review) return { name, progress: review.approved ? 'completed' : 'failed', at: review.createdAt };
      if (index === 3 && !review && !detail.runs.length) return { name };
      if (index === 4) {
        const fix = detail.task.role === 'fixer' ? detail.task : detail.repairs[0];
        if (fix) return { name, progress: { Completed: 'completed', Failed: 'failed', Blocked: 'failed', Cancelled: 'failed', Running: 'started', Retrying: 'started', Pending: 'queued', Ready: 'queued' }[fix.status], at: fix.updatedAt };
      }
      if (index === 5 && test) {
        return { name, progress: test.passed ? 'completed' : 'failed', at: test.createdAt };
      }
      if (index === 0 && evidence) return { name, progress: evidence.status === 'completed' ? 'completed' : 'started', at: evidence.at };
      return { name, progress: evidence?.status, at: evidence?.at };
    });
  }

  function renderRuleApprovals(approvals) {
    const states = { pending: '等待审批', approved: '已批准', denied: '已拒绝', expired: '审批已超时' };
    const risk = { low: '低', medium: '中', high: '高', critical: '严重' };
    return approvals.map((approval) => `<section class="management-approval" aria-label="人工审批">
      <h3>人工审批 · ${states[approval.status] || '未知状态'}</h3>
      <p>风险等级 ${risk[approval.risk] || '未知'}</p><p>${text(approval.reason)}</p>
      ${approval.note ? `<p>${text(approval.note)}</p>` : ''}
      ${approval.status === 'pending' ? `<div class="management-actions">${button('approve-rule', '批准继续', approval.approvalId)}${button('deny-rule', '拒绝并阻断', approval.approvalId)}</div><p role="alert"></p>` : ''}
    </section>`).join('');
  }

  function renderTask(detail) {
    const { task, project, orchestration, runs, usage, workers, approvals, ruleApprovals } = detail;
    const steps = timeline(detail);
    const current = steps.filter((step) => step.progress && step.at).sort((a, b) => b.at.localeCompare(a.at))[0];
    const pendingRule = ruleApprovals.some((approval) => approval.status === 'pending');
    const needsAction = pendingRule || approvals.some((approval) => approval.status === 'pending');
    const latestFix = detail.repairs[0];
    const fixInProgress = latestFix && ['Pending', 'Ready', 'Running', 'Retrying'].includes(latestFix.status);
    const fixed = task.status === 'Failed' && latestFix?.status === 'Completed' && orchestration?.status === 'completed';
    const problem = latestFix?.lastError || task.blockedReason || task.lastError || orchestration?.blockedReason || orchestration?.error;
    const status = pendingRule ? '等待审批' : fixed ? '修复后已完成' : labels[task.status] || task.status;
    const integration = orchestration?.reportSummary?.integration;
    const delivery = orchestration?.status === 'completed' && integration?.passed
      ? '编排已完成，集成验收通过' : orchestration?.status === 'completed'
        ? '编排已完成，暂无集成验收记录' : orchestration?.status === 'failed' ? '未通过，交付已停止' : orchestration ? '交付尚未确认' : '暂无交付记录';
    const next = needsAction ? '等待用户审批' : fixInProgress ? '正在处理修复任务' : fixed ? '查看交付结果' : ['Failed', 'Cancelled', 'Blocked'].includes(task.status)
      ? '查看遇到的问题' : ({ Pending: '等待调度', Ready: '等待执行', Review: '等待检查', Completed: orchestration?.status === 'completed' ? '查看交付结果' : '等待交付确认' }[task.status] || '后端尚未记录下一步');
    const usageRows = usage.map((row) => `${row.provider} / ${row.model || '未知模型'} · Token ${row.totalTokens ?? '未知'} · Cost ${row.costUsd == null ? '未知' : '$' + row.costUsd}`);
    return `<article class="management-detail">
      <div class="management-actions">${button('back', '返回任务列表')} ${project ? button('workspace', '打开对应项目', project.id) : ''} ${button('reload', '刷新状态')}</div>
      <div class="management-task-heading"><h3>${text(task.title)}</h3><p>${text(project?.name || '未知项目')} · ${text(status)}</p></div>
      <div class="management-task-columns"><section aria-label="任务概况" class="management-task-summary">
      <h3>任务概况</h3><dl><dt>当前阶段</dt><dd>${text(pendingRule ? '等待审批' : fixInProgress ? '修复问题' : current?.name || '暂无阶段记录')}</dd><dt>下一步</dt><dd>${text(next)}</dd>
      <dt>用户处理</dt><dd>${needsAction ? '有待审批事项' : '暂无待审批事项'}</dd>
      <dt>遇到的问题</dt><dd>${text(problem || '暂无记录')}</dd><dt>交付结果</dt><dd>${delivery}</dd></dl>
      ${renderRuleApprovals(ruleApprovals)}
      </section><section aria-label="开发阶段" class="management-task-stages">
      <h3>开发阶段</h3><p>需求与计划共享分析记录，测试结果来自此任务。</p>
      <ol class="management-timeline">${steps.map((step) => `<li data-progress="${text(step.progress)}"><b>${step.name}</b><p>${({ completed: '已完成', started: '进行中', failed: '未通过', queued: '等待执行' })[step.progress] || '暂无阶段记录'}${step.at ? ' · ' + date(step.at) : ''}</p></li>`).join('')}</ol>
      </section></div>
      <details><summary>高级详情</summary>
      <dl><dt>RunId</dt><dd>${text([orchestration?.id, ...runs.map((run) => run.id)].filter(Boolean).join(' · ') || '暂无记录')}</dd>
      <dt>TaskId</dt><dd>${text(task.id)}</dd><dt>WorkerId</dt><dd>${text(workers.map((worker) => worker.workerId).join(' · ') || '暂无记录')}</dd>
      <dt>Provider</dt><dd>${text(task.provider)} ${text(task.model)}</dd>
      <dt>Token / Cost</dt><dd>${text(usageRows.join('；') || '未知')}</dd></dl>
      ${project ? button('diff', '查看项目 Git Diff', project.id) : ''}<pre id="managementDiff" hidden></pre>
      <h3>技术日志</h3><pre>${text(detail.events.map((event) => `${event.at} ${event.type} ${JSON.stringify(event.data)}`).join('\n') || '暂无任务日志')}</pre>
      </details></article>`;
  }

  async function load() {
    if (!view) return;
    const current = view;
    const ticket = ++epoch;
    results.innerHTML = '<div class="management-empty" role="status">读取数据中…</div>';
    pagination.replaceChildren();
    const projects = current.page === 'my-projects';
    const path = projects ? 'projects' : 'tasks';
    try {
      if (current.id) {
        const detail = await request(`${path}/${encodeURIComponent(current.id)}`);
        if (ticket !== epoch) return;
        if (!projects) { results.innerHTML = renderTask(detail); return; }
        const project = detail.project;
        results.innerHTML = `<div class="management-actions">${button('back', '返回项目列表')}${button('project-tasks', '查看此项目任务', project.id)}${project.latestTask ? button('latest-task', '查看最近开发任务', project.latestTask.id) : ''}</div>${renderProjects([project])}`;
        return;
      }
      const query = new URLSearchParams({ q: current.q, sort: current.sort, page: current.index, projectId: current.projectId, group: current.group });
      const data = await request(`${path}?${query}`);
      if (ticket !== epoch) return;
      current.index = data.page;
      results.innerHTML = data.items.length ? (projects ? renderProjects(data.items) : renderTasks(data.items))
        : `<div class="management-empty"><h3>${current.q || current.group || current.projectId ? '没有匹配的结果' : projects ? '还没有项目' : '还没有开发任务'}</h3><p>${projects ? '新建项目后，可在指挥中心发起开发任务。' : '开发任务创建后会显示在这里。'}</p>${projects ? button('new', '新建项目') : ''}</div>`;
      if (data.pages > 1) pagination.innerHTML = `<button data-action="prev" ${data.page <= 1 ? 'disabled' : ''}>上一页</button><span>${data.page} / ${data.pages} 页 · 共 ${data.total} 条</span><button data-action="next" ${data.page >= data.pages ? 'disabled' : ''}>下一页</button>`;
    } catch (error) {
      if (ticket === epoch) results.innerHTML = `<div class="management-empty"><p role="alert">${text(error.message)}</p>${button('reload', '重试')}</div>`;
    }
  }

  function navigate() {
    const [page, parameter] = location.hash.slice(1).split('?');
    const params = new URLSearchParams(parameter);
    epoch += 1;
    clearTimeout(timer);
    for (const link of document.querySelectorAll('.nav a')) {
      const active = link.hash.slice(1) === (page || 'overview');
      link.classList.toggle('active', active);
      if (active) link.setAttribute('aria-current', 'page'); else link.removeAttribute('aria-current');
    }
    if (!Object.hasOwn(pages, page)) {
      view = null;
      panel.hidden = true;
      delete document.body.dataset.management;
      if (['overview', 'devopsWorkspace', 'evidence', 'rulesCenter', 'engineeringCenter', 'settingsCenter', 'manualCenter'].includes(page)) {
        find(`#modeSwitch [data-mode="${page === 'overview' ? 'command' : 'devops'}"]`)?.click();
        document.getElementById(page === 'devopsWorkspace' ? 'aiWorkspace' : page)?.scrollIntoView({ block: 'start' });
      }
      return;
    }
    view = { page, id: params.get('id'), projectId: params.get('project') || '', q: '', sort: '', group: '', index: 1 };
    document.body.dataset.management = page;
    panel.hidden = false;
    if (find('#managementTitle')) find('#managementTitle').textContent = pages[page];
    find('#managementSubtitle').textContent = page === 'my-projects' ? '查看项目进展，继续最近的开发工作。' : '查看开发进展、待处理事项和交付结果。';
    find('#managementNew').hidden = page !== 'my-projects';
    controls.innerHTML = view.id ? '' : openingControls();
    if (!view.id) void loadProjectOptions(view);
    window.scrollTo(0, 0);
    void load();
  }

  async function fillProjectTeams() {
    const [teamData, agentData] = await Promise.all([request('settings/teams'), request('settings/agents')]);
    const teamSelect = find('#managementTeam');
    const leadSelect = find('#managementLead');
    const agents = new Map((agentData.agents || []).map((agent) => [agent.id, agent]));
    teamSelect.innerHTML = (teamData.teams || []).map((team) => `<option value="${escapeHtml(team.id)}">${escapeHtml(team.name)}</option>`).join('');
    teamSelect.value = teamData.defaultTeamId || teamData.teams?.[0]?.id || '';
    const fillLeads = () => {
      const team = (teamData.teams || []).find((item) => item.id === teamSelect.value);
      const members = (team?.members || []).filter((member) => member.enabled);
      leadSelect.innerHTML = members.map((member) => {
        const agent = agents.get(member.agentId);
        return `<option value="${escapeHtml(member.agentId)}" ${member.isLead ? 'selected' : ''}>${escapeHtml(agent?.name || member.agentId)} · ${escapeHtml(member.projectRole)}</option>`;
      }).join('');
      const checkboxes = find('#managementTeamAgents');
      checkboxes.innerHTML = [...agents.values()].map((agent) => `<label><input type="checkbox" data-team-agent value="${escapeHtml(agent.id)}" ${members.some((member) => member.agentId === agent.id) ? 'checked' : ''}>${escapeHtml(agent.name)} · ${escapeHtml(agent.role)}</label>`).join('');
    };
    teamSelect.onchange = fillLeads;
    fillLeads();
    find('#managementSaveTeam').onclick = async () => {
      const selected = [...find('#managementTeamAgents').querySelectorAll('[data-team-agent]:checked')].map((input) => input.value);
      if (!selected.length) throw new Error('自定义团队至少选择一个 Agent');
      const lead = selected.includes(leadSelect.value) ? leadSelect.value : selected[0];
      const name = (form.querySelector('[name="name"]').value || '项目').trim() + ' 团队';
      const created = await request('settings/teams', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name, members: selected.map((agentId) => ({
          agentId, projectRole: agents.get(agentId)?.role || 'worker', isLead: agentId === lead, enabled: true, priority: 50,
        })) }),
      });
      await fillProjectTeams();
      teamSelect.value = created.team.id;
      fillLeads();
      toast('已创建并选用项目团队');
    };
  }

  async function openProjectChat(projectId) {
    chatProjectId = projectId;
    chatError.textContent = '';
    chatMessages.textContent = '读取消息中…';
    const conversations = await request(`projects/${encodeURIComponent(projectId)}/conversations`);
    chatConversationId = conversations.conversations?.[0]?.id || '';
    if (!chatConversationId) throw new Error('项目会话不存在');
    const data = await request(`projects/${encodeURIComponent(projectId)}/conversations/${encodeURIComponent(chatConversationId)}/messages`);
    const agents = new Map();
    try {
      const settings = await request('settings/agents');
      for (const agent of settings.agents || []) agents.set(agent.id, agent.name);
    } catch { /* labels remain ids */ }
    find('#managementChatTitle').textContent = `项目聊天 · ${projectId}`;
    chatMessages.innerHTML = (data.messages || []).length ? data.messages.map((message) => {
      const sender = message.senderAgentId ? agents.get(message.senderAgentId) || message.senderAgentId : '你';
      return `<article class="management-chat-message"><b>${escapeHtml(sender)}</b><p>${escapeHtml(message.content)}</p></article>`;
    }).join('') : '<div class="management-empty">还没有消息。你可以向团队询问进度或发表意见。</div>';
    chatMessages.scrollTop = chatMessages.scrollHeight;
    if (!chatDialog.open) chatDialog.showModal();
  }

  async function openProjectPreview(projectId) {
    const [detail, progress, activity, settings] = await Promise.all([
      request(`projects/${encodeURIComponent(projectId)}`),
      request(`projects/${encodeURIComponent(projectId)}/progress`),
      request(`projects/${encodeURIComponent(projectId)}/activity?limit=80`),
      request('settings'),
    ]);
    const agents = new Map((settings.agents || settings.settings?.agents || []).map((agent) => [agent.id, agent]));
    const providers = new Map((settings.providers || []).map((provider) => [provider.id, provider]));
    const project = detail.project || {};
    const team = project.team || { members: [] };
    find('#managementPreviewTitle').textContent = `${project.name || projectId} · Agent 协作预览`;
    find('#managementPreviewNodes').innerHTML = (team.members || []).filter((member) => member.enabled).map((member) => {
      const agent = agents.get(member.agentId);
      const provider = providers.get(agent?.providerId);
      const model = provider?.models?.find((item) => item.id === agent?.modelId);
      const agentTask = (progress.tasks || []).find((row) => row.agentProfileId === member.agentId
        && ['running', 'reviewing', 'testing'].includes(row.status));
      const live = Boolean(agentTask);
      return `<article class="management-preview-node" data-state="${live ? 'running' : 'idle'}"><h3>${escapeHtml(agent?.name || member.agentId)}</h3><p>${escapeHtml(member.projectRole)}${member.isLead ? ' · 负责人' : ''}</p><p>${escapeHtml(provider?.name || 'Provider 未绑定')} / ${escapeHtml(model?.name || agent?.modelId || '模型未绑定')}</p><p>${agentTask ? `${escapeHtml(agentTask.stageLabel)} · ${escapeHtml(agentTask.taskId)}` : '空闲或等待事件'}</p></article>`;
    }).join('') || '<div class="management-empty">当前项目团队没有启用的 Agent。</div>';
    find('#managementPreviewEvents').innerHTML = (activity.events || []).slice().reverse().map((event) => `<li>${escapeHtml(new Date(event.at).toLocaleTimeString())} · ${escapeHtml(event.type)}${event.taskId ? ' · ' + escapeHtml(event.taskId) : ''}</li>`).join('') || '<li>暂无真实项目事件</li>';
    previewDialog.showModal();
  }

  async function openCreateTeams() {
    // Kept as a small helper so the project dialog always starts from real teams.
    return fillProjectTeams();
  }

  async function openCreate() {
    form.reset();
    find('#managementCreateError').textContent = '';
    try {
      await openCreateTeams();
      dialog.showModal();
    } catch (failure) {
      find('#managementCreateError').textContent = failure.message;
      dialog.showModal();
    }
  }

  panel.addEventListener('click', async (event) => {
    const target = event.target.closest('button');
    if (!target || !view) return;
    if (target.matches('[data-group]')) {
      view.group = target.dataset.group;
      view.index = 1;
      controls.querySelectorAll('[data-group]').forEach((item) => item.setAttribute('aria-pressed', String(item === target)));
      void load();
      return;
    }
    const { action, id } = target.dataset;
    if (action === 'new') void openCreate();
    if (action === 'reload') void load();
    if (action === 'prev' || action === 'next') { view.index += action === 'prev' ? -1 : 1; void load(); }
    if (action === 'back') location.hash = view.page;
    if (action === 'project' || action === 'task') location.hash = `${view.page}?id=${encodeURIComponent(id)}`;
    if (action === 'project-tasks') location.hash = `development-tasks?project=${encodeURIComponent(id)}`;
    if (action === 'latest-task') location.hash = `development-tasks?id=${encodeURIComponent(id)}`;
    if (action === 'approve-rule' || action === 'deny-rule') {
      const section = target.closest('.management-approval');
      const buttons = [...section.querySelectorAll('button')];
      const notice = section.querySelector('[role="alert"]');
      const decision = action === 'approve-rule' ? 'approve' : 'deny';
      if (buttons.some((item) => item.disabled)) return;
      buttons.forEach((item) => { item.disabled = true; });
      try {
        await request(`rules/approvals/${encodeURIComponent(id)}/${decision}`, {
          method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ note: decision === 'approve' ? '用户批准继续' : '用户拒绝本次变更' }),
        });
        if (section.isConnected) await load();
      } catch {
        notice.textContent = '提交审批失败。请刷新状态，确认该审批是否已处理。';
        buttons.forEach((item) => { item.disabled = false; });
      }
    }
    if (action === 'chat') {
      try { await openProjectChat(id); } catch (error) { toast(error.message, true); }
    }
    if (action === 'preview') {
      try { await openProjectPreview(id); } catch (error) { toast(error.message, true); }
    }
    if (action === 'workspace') {
      const current = view;
      try {
        const { project } = await request(`projects/${encodeURIComponent(id)}`);
        if (view !== current) return;
        window.dispatchEvent(new CustomEvent('mdc:open-project', { detail: project }));
        location.hash = 'devopsWorkspace';
      } catch (error) { toast(error.message, true); }
    }
    if (action === 'diff') {
      const output = find('#managementDiff');
      output.hidden = false;
      output.textContent = '读取差异中…';
      try {
        const diff = await request(`projects/${encodeURIComponent(id)}/diff`);
        output.textContent = diff.files.map((file) => `${file.path}\n${file.diff || ''}`).join('\n') || '暂无项目差异';
      } catch (error) { output.textContent = error.message; }
    }
  });

  controls.addEventListener('input', (event) => {
    if (event.target.id !== 'managementSearch') return;
    view.q = event.target.value;
    view.index = 1;
    clearTimeout(timer);
    timer = setTimeout(load, 180);
  });
  controls.addEventListener('change', (event) => {
    if (event.target.id === 'managementSort') view.sort = event.target.value;
    else if (event.target.id === 'managementProject') view.projectId = event.target.value;
    else return;
    view.index = 1;
    void load();
  });
  find('#managementNew').addEventListener('click', openCreate);
  find('#managementCancel').addEventListener('click', () => dialog.close());
  find('#managementChatAiSummary').addEventListener('click', async () => {
    if (!chatProjectId || !chatConversationId) return;
    try {
      const result = await request(`projects/${encodeURIComponent(chatProjectId)}/conversations/${encodeURIComponent(chatConversationId)}/summary`, {
        method: 'POST', body: '{}',
      });
      chatError.textContent = result.aiSummary || 'AI 摘要为空';
    } catch (error) { chatError.textContent = error.message; }
  });
  find('#managementChatClose').addEventListener('click', () => chatDialog.close());
  find('#managementChatSummary').addEventListener('click', async () => {
    if (!chatProjectId || !chatConversationId) return;
    try {
      const { summary } = await request(`projects/${encodeURIComponent(chatProjectId)}/conversations/${encodeURIComponent(chatConversationId)}/summary`);
      chatError.textContent = `消息 ${summary.messageCount} 条 · 参与者 ${summary.participants.join(', ')} · 最近用户：${summary.lastUserMessage || '无'} · 最近 Agent：${summary.lastAgentMessage || '无'}`;
    } catch (error) { chatError.textContent = error.message; }
  });
  find('#managementPreviewClose').addEventListener('click', () => previewDialog.close());
  find('#managementChatForm').addEventListener('submit', async (event) => {
    event.preventDefault();
    const input = find('#managementChatInput');
    const submit = event.currentTarget.querySelector('[type="submit"]');
    if (!chatProjectId || !chatConversationId || submit.disabled) return;
    submit.disabled = true;
    chatError.textContent = '';
    try {
      await request(`projects/${encodeURIComponent(chatProjectId)}/conversations/${encodeURIComponent(chatConversationId)}/messages`, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ content: input.value, messageType: 'user_message', respond: true }),
      });
      input.value = '';
      await openProjectChat(chatProjectId);
    } catch (failure) { chatError.textContent = failure.message; }
    finally { submit.disabled = false; }
  });
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const submit = form.querySelector('[type="submit"]');
    const error = find('#managementCreateError');
    if (submit.disabled) return;
    submit.disabled = true;
    error.textContent = '';
    try {
      const payload = Object.fromEntries(new FormData(form));
      for (const key of ['rootPath', 'projectType', 'budgetUsd']) {
        if (payload[key] === '' || payload[key] === undefined) delete payload[key];
      }
      const { project } = await request('projects', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload) });
      dialog.close();
      void fetchState();
      location.hash = `my-projects?id=${encodeURIComponent(project.id)}`;
    } catch (failure) { error.textContent = failure.message; }
    finally { submit.disabled = false; }
  });
  window.addEventListener('hashchange', navigate);
  void resolveAuthToken().then(navigate);
})();
