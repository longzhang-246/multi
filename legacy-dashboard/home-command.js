'use strict';

(() => {
  const byId = (id) => document.getElementById(id);
  const text = (id, value) => { byId(id).textContent = value; };
  const providerNames = { deepseek: 'DeepSeek', openai: 'OpenAI / GPT', qwen: 'Qwen', claude: 'Claude', doubao: '豆包', custom: '自定义 API', codex: 'Codex CLI', scripted: 'Scripted' };
  const stages = {
    queue: 'queue', provider: 'dispatch', planner: 'planner', develop: 'develop',
    review: 'review', final_review: 'review', integrate: 'integrate',
  };
  const roles = { planner: 'planner', reviewer: 'review', tester: 'test', fixer: 'fix', integrator: 'integrate' };
  const statuses = {
    queued: '等待调度', running: '执行中', paused: '已暂停', completed: '已完成',
    failed: '失败', blocked: '已阻断', cancelled: '已取消', budget_blocked: '预算阻断',
  };
  const integer = (value) => Number.isFinite(value) ? value.toLocaleString(window.studioLocale.formatLocale()) : '—';
  const dollars = (value) => Number.isFinite(value) ? 'USD ' + value.toFixed(6) : '—';
  const ledger = (bucket) => {
    if (!bucket) return '—';
    if (!bucket.calls) return '无记录';
    if (bucket.unknownCalls) {
      const count = window.studioLocale.phrase(bucket.unknownCalls + ' 笔未知', bucket.unknownCalls + ' unknown calls');
      return bucket.knownCostUsd > 0 ? dollars(bucket.knownCostUsd) + ' · ' + count : count;
    }
    return dollars(bucket.knownCostUsd);
  };

  function renderFlow(runs, workers, tasks) {
    const run = runs?.find((item) => ['running', 'paused', 'queued'].includes(item.status)) || runs?.[0];
    const recent = run?.events || [];
    const detail = [...recent].reverse().find((event) => stages[event.stage]);
    const inRun = workers?.filter((worker) => {
      const task = tasks?.find((item) => item.id === worker.taskId);
      return run && (worker.orchestrationId === run.id || task?.orchestrationId === run.id);
    }) || [];
    const active = inRun.filter((item) => ['running', 'starting'].includes(item.status));
    const activeRoles = new Set(active.map((item) => item.phase?.toLowerCase() === 'testing' ? 'test' : roles[tasks?.find((task) => task.id === item.taskId)?.role] || 'develop').filter(Boolean));
    const current = new Set(activeRoles.size ? activeRoles : detail ? [stages[detail.stage]] : []);
    if (run?.status === 'queued') current.add('queue');
    const failed = ['failed', 'blocked', 'budget_blocked'].includes(run?.status);
    const done = new Set(recent.filter((event) => event.status === 'completed').map((event) => stages[event.stage]));
    if (recent.some((event) => event.stage === 'queue')) done.add('queue');
    if (detail?.stage === 'provider') {
      current.delete('dispatch');
    }
    if (recent.some((event) => event.stage === 'develop')) done.add('dispatch');
    if (recent.some((event) => event.stage === 'review' && event.status === 'completed')) done.add('test');
    const repair = run?.status === 'running' && activeRoles.has('fix');
    byId('u6-repair').hidden = !repair;
    byId('u6-flow-goal').hidden = !run;
    text('u6-flow-goal', run?.goal || '');
    text('u6-flow-status', !runs ? '运行记录不可用' : run ? (statuses[run.status] || run.status) : '暂无运行');
    document.querySelectorAll('.u6-flow-node').forEach((node) => {
      const step = node.dataset.step;
      const live = current.has(step) && run?.status === 'running' && (activeRoles.size > 0 || detail?.status === 'started');
      node.dataset.state = live ? 'active' : current.has(step) && failed ? 'failed'
        : current.has(step) && run?.status === 'paused' ? 'paused' : done.has(step) ? 'completed'
        : current.has(step) && run?.status === 'queued' ? 'queued' : 'waiting';
    });
  }

  function list(id, rows, empty) {
    byId(id).replaceChildren(...(rows.length ? rows : [empty]).map((entry) => {
      const line = document.createElement('p');
      line.textContent = entry;
      return line;
    }));
  }

  function render({ state, workers, models, history, runs, settings }) {
    const modelRows = models?.models;
    const workerRows = workers?.workers;
    const taskRows = state?.tasks;
    const costs = state?.costReport;
    const labels = new Map((taskRows || []).map((task) => [task.id, task.title || task.taskKey || task.id]));
    const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
    const appSettings = settings?.settings || {};
    const profiles = new Map((appSettings.agents || []).map((agent) => [agent.id, agent]));
    const team = (appSettings.teams || []).find((item) => item.id === appSettings.defaultTeamId) || (appSettings.teams || [])[0];
    const members = (team?.members || []).filter((member) => member.enabled);
    if (members.length) {
      byId('modelMatrix').innerHTML = members.map((member) => {
        const agent = profiles.get(member.agentId);
        const provider = (settings?.providers || []).find((item) => item.id === agent?.providerId);
        const kind = provider?.kind || 'scripted';
        const mark = esc((agent?.name || member.agentId).slice(0, 2).toUpperCase());
        return `<article class="model-card ${esc(kind)}" data-model="${esc(kind)}" data-agent-id="${esc(member.agentId)}" data-state="unverified">
          <div class="u6-agent-head"><span class="u6-agent-mark" aria-hidden="true">${mark}</span><h3>${esc(agent?.name || member.agentId)}</h3><span class="model-state">读取中</span></div>
          <p class="model-role">${esc(member.projectRole)}${member.isLead ? ' · 负责人' : ''}</p>
          <dl class="u6-agent-fields">
            <div><dt>模型</dt><dd data-field="model">—</dd></div>
            <div><dt>当前任务</dt><dd data-field="task">—</dd></div>
            <div><dt>运行状态</dt><dd data-field="runtime">—</dd></div>
          </dl>
          <div class="model-stats"><span data-field="tokens">— Token</span><span data-field="cost">—</span></div>
        </article>`;
      }).join('');
    }
    document.querySelectorAll('#modelMatrix .model-card').forEach((card) => {
      const member = members.find((item) => item.agentId === card.dataset.agentId);
      const profile = member ? profiles.get(member.agentId) : undefined;
      const providerKind = card.dataset.model;
      const provider = profile ? (settings?.providers || []).find((item) => item.id === profile.providerId) : undefined;
      const connectedKind = provider?.kind || providerKind;
      const model = modelRows?.find((item) => item.provider === connectedKind);
      const related = workerRows?.filter((item) => item.provider === connectedKind && ['running', 'starting', 'paused'].includes(item.status));
      const executing = related?.find((item) => item.status === 'running' || item.status === 'starting');
      const worker = executing || related?.[0];
      const task = taskRows?.find((item) => item.id === worker?.taskId);
      const configured = provider || (settings?.providers || []).find((item) => item.kind === connectedKind);
      const configuredModel = configured?.models?.find((item) => item.id === profile?.modelId) || configured?.models?.find((item) => item.default && item.enabled);
      const lastKnown = (state?.usage || []).find((entry) => entry.provider === connectedKind && entry.model);
      const connection = settings?.providerConnections?.[connectedKind];
      const status = window.studioProviderStatus;
      card.dataset.connection = connection?.state || 'unavailable';
      card.dataset.state = executing ? 'active' : worker ? 'paused' : 'offline';
      const set = (field, value) => { card.querySelector('[data-field="' + field + '"]').textContent = value; };
      const pill = card.querySelector('.model-state');
      pill.textContent = status.label(connection);
      const detail = status.detail(connection);
      pill.title = detail;
      card.querySelector('.model-stats').title = detail;
      set('model', worker?.model || task?.model || configuredModel?.modelId || model?.model || lastKnown?.model || '—');
      set('task', worker ? labels.get(worker.taskId) || worker.taskId || '任务名称不可用' : '—');
      card.querySelector('[data-field="task"]').title = card.querySelector('[data-field="task"]').textContent;
      set('runtime', executing ? (executing.status === 'starting' ? '正在启动' : '正在执行')
        : worker ? '已暂停' : !workerRows ? '状态不可用' : connection && !['unconfigured','connection_failed','auth_failed'].includes(connection.state) ? '待命' : '未运行');
      const metrics = model?.metrics;
      set('tokens', metrics && Number.isFinite(metrics.inputTokens) && Number.isFinite(metrics.outputTokens)
        ? integer(metrics.inputTokens + metrics.outputTokens) + window.studioLocale.phrase(' 词元', ' tokens') : 'Token 未知');
      const bucket = costs && (costs.providers[connectedKind] || { calls: 0 });
      set('cost', window.studioLocale.phrase('今日', 'Today') + ' · ' + window.studioLocale.translate(ledger(bucket)));
    });

    renderFlow(runs?.runs, workerRows, taskRows);
    text('u6-today', ledger(costs?.totals));
    text('u6-month', ledger(history?.monthTotals));
    const activeKinds = new Set(members.map((member) => {
      const profile = profiles.get(member.agentId);
      return (settings?.providers || []).find((item) => item.id === profile?.providerId)?.kind;
    }).filter(Boolean));
    if (!activeKinds.size) ['deepseek', 'openai', 'qwen', 'codex'].forEach((kind) => activeKinds.add(kind));
    const availableModels = modelRows?.filter((model) => activeKinds.has(model.provider) && model.provider !== 'scripted');
    text('u6-tokens', availableModels?.length === activeKinds.size && availableModels.every((model) => Number.isFinite(model.metrics?.inputTokens)
      && Number.isFinite(model.metrics?.outputTokens))
      ? integer(availableModels.reduce((total, model) => total + model.metrics.inputTokens + model.metrics.outputTokens, 0)) : '未知');
    text('u6-remaining', settings?.budget?.config?.enabled === false ? '预算未启用' : costs?.budget?.unknownCalls ? '未知 · 有未计价调用' : dollars(costs?.budget?.remainingCostUsd));
    const entries = Object.entries(costs?.models || {});
    list('u6-model-costs', entries.map(([model, bucket]) => model + ' · ' + window.studioLocale.translate(ledger(bucket))), costs ? '今日暂无模型费用记录' : '模型费用不可用');
    list('u6-tests', (state?.tests || []).slice(0, 3).map((result) => {
      const status = result.exitCode === 0 ? '通过' : Number.isInteger(result.exitCode) ? '失败 · 退出码 ' + result.exitCode : '退出码未知';
      return (labels.get(result.taskId) || result.taskId || '测试') + ' · ' + window.studioLocale.translate(status);
    }), state ? '暂无测试结果' : '测试结果不可用');
    const recent = runs?.runs || state?.runs || [];
    list('u6-runs', recent.slice(0, 3).map((run) => (run.goal || labels.get(run.taskId) || run.id) + ' · ' + window.studioLocale.translate(statuses[run.status] || run.status)),
      runs || state ? '暂无执行记录' : '执行记录不可用');
  }

  function updateNav() {
    const hash = location.hash || '#overview';
    document.querySelectorAll('.nav a').forEach((link) => {
      const selected = link.hash === hash;
      link.classList.toggle('active', selected);
      if (selected) link.setAttribute('aria-current', 'page');
      else link.removeAttribute('aria-current');
    });
  }
  window.addEventListener('hashchange', updateNav);
  updateNav();
  window.studioHomeCommand = { render };
})();
