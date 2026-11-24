'use strict';

(() => {
  const byId = (id) => document.getElementById(id);
  const text = (id, value) => { byId(id).textContent = value; };
  const providerNames = { deepseek: 'DeepSeek', openai: 'OpenAI / GPT', qwen: 'Qwen', codex: 'Codex CLI', scripted: 'Scripted' };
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

  function connection(provider, health, model) {
    if (!health) return '未验证';
    const reason = health.reason || model?.reason || '';
    if (/未配置|not configured/i.test(reason)) return '未配置';
    if (/scripted.only/i.test(reason)) return '隔离环境未验证';
    if (provider === 'openai' && health.available) return '模型列表可访问';
    if (health.available && health.authenticated) return '已连接';
    if (health.available) return '待认证';
    if (/认证|auth|401|403/i.test(reason)) return '认证异常';
    return '不可用';
  }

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

  function render({ state, health, workers, models, history, runs, settings }) {
    const providerHealth = health?.providers;
    const modelRows = models?.models;
    const workerRows = workers?.workers;
    const taskRows = state?.tasks;
    const costs = state?.costReport;
    const labels = new Map((taskRows || []).map((task) => [task.id, task.title || task.taskKey || task.id]));
    document.querySelectorAll('#modelMatrix .model-card').forEach((card) => {
      const provider = card.dataset.model;
      const h = providerHealth?.[provider];
      const model = modelRows?.find((item) => item.provider === provider);
      const related = workerRows?.filter((item) => item.provider === provider && ['running', 'starting', 'paused'].includes(item.status));
      const executing = related?.find((item) => item.status === 'running' || item.status === 'starting');
      const worker = executing || related?.[0];
      const task = taskRows?.find((item) => item.id === worker?.taskId);
      const configured = settings?.providers?.find((item) => item.kind === provider);
      const configuredModel = configured?.models?.find((item) => item.default && item.enabled);
      const lastKnown = (state?.usage || []).find((entry) => entry.provider === provider && entry.model);
      const connectionLabel = connection(provider, h, model);
      card.dataset.state = executing ? 'active' : worker ? 'paused' : connectionLabel === '已连接' ? 'online' : 'offline';
      const set = (field, value) => { card.querySelector('[data-field="' + field + '"]').textContent = value; };
      const pill = card.querySelector('.model-state');
      pill.textContent = connectionLabel;
      pill.title = h?.reason || '';
      set('model', worker?.model || task?.model || model?.model || lastKnown?.model || configuredModel?.modelId || '—');
      set('task', worker ? labels.get(worker.taskId) || worker.taskId || '任务名称不可用' : '—');
      card.querySelector('[data-field="task"]').title = card.querySelector('[data-field="task"]').textContent;
      set('runtime', executing ? (executing.status === 'starting' ? '正在启动' : '正在执行')
        : worker ? '已暂停' : !workerRows ? '状态不可用' : h?.available ? '待命' : '未运行');
      const metrics = model?.metrics;
      set('tokens', metrics && Number.isFinite(metrics.inputTokens) && Number.isFinite(metrics.outputTokens)
        ? integer(metrics.inputTokens + metrics.outputTokens) + window.studioLocale.phrase(' 词元', ' tokens') : 'Token 未知');
      const bucket = costs && (costs.providers[provider] || { calls: 0 });
      set('cost', window.studioLocale.phrase('今日', 'Today') + ' · ' + window.studioLocale.translate(ledger(bucket)));
    });

    renderFlow(runs?.runs, workerRows, taskRows);
    text('u6-today', ledger(costs?.totals));
    text('u6-month', ledger(history?.monthTotals));
    const availableModels = modelRows?.filter((model) => model.provider in providerNames && model.provider !== 'scripted');
    text('u6-tokens', availableModels?.length === 4 && availableModels.every((model) => Number.isFinite(model.metrics?.inputTokens)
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
