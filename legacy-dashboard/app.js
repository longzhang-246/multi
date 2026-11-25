'use strict';

const $ = (selector) => document.querySelector(selector);
let authToken = '';

async function resolveAuthToken() {
  try {
    if (window.mdcAuth?.getToken) authToken = (await window.mdcAuth.getToken()) || '';
  } catch {
    authToken = '';
  }
}

function authHeaders(extra = {}) {
  return { ...extra, ...(authToken ? { 'x-mdc-token': authToken } : {}) };
}

async function authFetch(path, options = {}) {
  await authReady;
  return fetch(path, { ...options, headers: authHeaders(options.headers || {}) });
}

const state = {
  data: null,
  events: [],
  eventSeqs: new Set(),
  refreshTimer: null,
  busy: false,
};

const STATUS_GROUPS = [
  { id: 'queue', title: '待执行', states: ['Pending', 'Ready'] },
  { id: 'running', title: '运行中', states: ['Running', 'Retrying'] },
  { id: 'review', title: '待验收', states: ['Review'] },
  { id: 'done', title: '已完成', states: ['Completed'] },
  { id: 'error', title: '异常', states: ['Blocked', 'Failed', 'Cancelled'] },
];

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (char) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[char]);
}

function fmtTime(iso) {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}:${String(date.getSeconds()).padStart(2, '0')}`;
}

function shortPath(value) {
  if (!value) return '';
  const parts = String(value).split(/[\\/]/);
  return parts.slice(-2).join('/');
}

function toast(message, error = false) {
  const node = $('#toast');
  node.textContent = message;
  node.className = `toast${error ? ' error' : ''}`;
  node.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => { node.hidden = true; }, 4200);
}

async function fetchState() {
  try {
    const response = await authFetch('/api/state');
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    state.data = await response.json();
    render();
  } catch (error) {
    toast(`读取状态失败: ${error.message}`, true);
  }
}

function latestTasks() {
  const data = state.data;
  if (!data) return [];
  const project = data.projects?.[0];
  if (!project) return data.tasks || [];
  const tasks = (data.tasks || []).filter((task) => task.projectId === project.id);
  return tasks.length ? tasks : data.tasks || [];
}

function latestProjectRuns(tasks) {
  const ids = new Set(tasks.map((task) => task.id));
  return (state.data?.runs || []).filter((run) => ids.has(run.taskId));
}

function render() {
  if (!state.data) return;
  const projectSelect = $('#homeProject');
  if (projectSelect) {
    const current = projectSelect.value;
    projectSelect.innerHTML = '<option value="">选择项目</option>' + (state.data.projects || []).map((project) => `<option data-i18n-raw value="${escapeHtml(project.id)}">${escapeHtml(project.name || project.id)}</option>`).join('');
    projectSelect.value = current || state.data.projects?.[0]?.id || '';
  }
  renderProviders();
  renderCostModels();
  renderDag();
  renderTakeovers();
  renderMetrics();
  renderBoard();
  renderAgents();
  renderEvidence();
  renderApprovals();
  renderNotice();
  loadWorkers();
  $('#providerTime').textContent = `state @ ${fmtTime(state.data.at)}`;
}

async function loadWorkers() {
  const list = $('#workerList');
  if (!list) return;
  try {
    const response = await authFetch('/api/workers');
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const workers = (await response.json()).workers || [];
    const count = (status) => workers.filter((worker) => worker.status === status).length;
    $('#workerTotal').textContent = workers.length;
    $('#workerRunning').textContent = count('running') + count('starting') + count('paused');
    $('#workerSuccess').textContent = count('success');
    $('#workerFailed').textContent = count('failed');
    $('#workerCancelled').textContent = count('cancelled');
    $('#workerAbnormal').textContent = count('abnormal_exit');
    list.innerHTML = workers.length ? workers.map((worker) => `<div class="approval-row"><div><b class="mono">${escapeHtml(worker.workerId)}</b><span>PID ${escapeHtml(worker.pid || 'unavailable')} · Job unavailable · ${escapeHtml(worker.provider)} / ${escapeHtml(worker.model || '—')} · ${escapeHtml(worker.status)}</span><span>${escapeHtml(worker.projectId)} · ${escapeHtml(worker.runId)} · ${escapeHtml(worker.taskId)}</span><span>运行时间 ${escapeHtml(worker.startedAt ? Math.max(0, ((worker.endedAt ? new Date(worker.endedAt) : new Date()).getTime() - new Date(worker.startedAt).getTime())) + ' ms' : 'unavailable')} · CPU unavailable · RSS unavailable</span></div><div class="approval-actions"><button class="btn tiny" data-worker-view="${escapeHtml(worker.workerId)}">详情</button>${worker.status === 'running' ? `<button class="btn tiny ghost" data-worker-action="pause" data-worker-id="${escapeHtml(worker.workerId)}">暂停</button>` : ''}${worker.status === 'paused' ? `<button class="btn tiny ghost" data-worker-action="resume" data-worker-id="${escapeHtml(worker.workerId)}">恢复</button>` : ''}${['starting','running','paused'].includes(worker.status) ? `<button class="btn tiny ghost" data-worker-action="cancel" data-worker-id="${escapeHtml(worker.workerId)}">取消</button>` : ''}</div></div>`).join('') : '<div class="empty">暂无 Worker</div>';
  } catch (error) { list.innerHTML = `<div class="empty">Worker API failed: ${escapeHtml(error.message)}</div>`; }
}

async function showWorker(workerId) {
  try {
    const [detail, logs] = await Promise.all([authFetch(`/api/workers/${encodeURIComponent(workerId)}`), authFetch(`/api/workers/${encodeURIComponent(workerId)}/logs?limit=200`)]);
    const worker = await detail.json(); const logBody = await logs.json();
    $('#workerDetail').textContent = JSON.stringify({ worker, logs: logBody.lines || [] }, null, 2);
  } catch (error) { $('#workerDetail').textContent = `Worker detail failed: ${error.message}`; }
}

async function controlWorker(workerId, action) {
  try { const response = await authFetch(`/api/workers/${encodeURIComponent(workerId)}/${action}`, { method: 'POST', headers: { 'content-type': 'application/json' } }); const body = await response.json(); if (!response.ok) throw new Error(body.error || `HTTP ${response.status}`); toast(`Worker ${action} requested`); await loadWorkers(); } catch (error) { toast(error.message, true); }
}

function renderApprovals() {
  const approvals = (state.data?.approvals || []).slice().reverse();
  const pending = approvals.filter((approval) => approval.status === 'pending').length;
  $('#approvalBadge').textContent = `${pending} pending`;
  $('#approvalList').innerHTML = approvals.length ? approvals.slice(0, 8).map((approval) => `
    <div class="approval-row ${escapeHtml(approval.status)}">
      <div><b>${escapeHtml(approval.action)}</b><span>${escapeHtml(approval.risk)} · ${escapeHtml(approval.reason || '')}</span></div>
      <div class="approval-actions">
        ${approval.status === 'pending' ? `
          <button class="btn tiny" data-approval="${escapeHtml(approval.id)}" data-decision="approve">批准</button>
          <button class="btn tiny ghost" data-approval="${escapeHtml(approval.id)}" data-decision="deny">拒绝</button>
        ` : `<span class="pill">${escapeHtml(approval.status)}</span>`}
      </div>
    </div>
  `).join('') : '<div class="empty">暂无审批</div>';
}

function renderAutonomy(report) {
  if (!report) return;
  const summary = report.reportSummary || report;
  const status = report.status || (summary.ok ? 'completed' : (summary.blockedReason ? 'failed' : 'running'));
  $('#autonomyState').textContent = status;
  const homeStatus = $('#homeRunStatus');
  if (homeStatus && report.goal && report.id === homeRunId) {
    const stage = report.events?.at(-1)?.stage;
    homeStatus.textContent = [report.goal, status, stage].filter(Boolean).join(' · ');
    homeStatus.hidden = false;
  }
  const taskList = Array.isArray(summary.tasks) ? summary.tasks : (Array.isArray(report.tasks) ? report.tasks : []);
  const reviewList = Array.isArray(summary.reviews) ? summary.reviews : (Array.isArray(report.reviews) ? report.reviews : []);
  const tasks = taskList.map((task) => `
    <div class="autonomy-task">
      <span class="pill">${escapeHtml(task.role)}</span>
      <b>${escapeHtml(task.title)}</b>
      <span>${escapeHtml(task.status)}</span>
      <span>${task.reviewApproved === undefined ? 'review —' : task.reviewApproved ? 'review ✅' : 'review ❌'}</span>
    </div>
  `).join('');
  const reviews = reviewList.filter((review) => !review.approved).map((review) => `
    <div class="autonomy-issue">❌ ${escapeHtml((review.issues || []).join('；'))}</div>
  `).join('');
  const routes = (Array.isArray(summary.modelRoutes) ? summary.modelRoutes : []).map((route) => `
    <div class="autonomy-task"><span class="pill">${escapeHtml(route.executor || '—')}</span><b>${escapeHtml(route.taskKey || '')}</b><span>${escapeHtml(route.reason || '')}</span></div>
  `).join('');
  const events = (report.events || []).slice(-8).map((event) => `
    <div class="autonomy-task"><span class="pill">${escapeHtml(event.stage)}</span><span>${escapeHtml(event.status)}</span><span>${escapeHtml(event.message || '')}</span></div>
  `).join('');
  $('#autonomyResult').innerHTML = `
    <div class="autonomy-summary">realAi=<b>${summary.realAi ? 'true' : 'false'}</b> · provider=${escapeHtml(summary.provider || '—')} · ${escapeHtml(summary.blockedReason || report.error || '')}</div>
    ${tasks || '<div class="empty">等待计划</div>'}
    ${routes}
    ${reviews}
    <div class="autonomy-summary">integration: ${summary.integration?.passed ? '✅ passed' : '—'} ${summary.integration?.commit ? `· ${escapeHtml(summary.integration.commit.slice(0, 10))}` : ''} · finalReview: ${summary.finalReview?.passed ? '✅' : '—'}</div>
    ${events}
  `;
}

let autonomyRunId = '';
let homeRunId = '';
let autonomyAbort = null;

async function connectAutonomyRun(runId) {
  if (autonomyAbort) autonomyAbort.abort();
  const controller = new AbortController();
  autonomyAbort = controller;
  try {
    const response = await authFetch(`/api/orchestrator/runs/${encodeURIComponent(runId)}/events`, {
      headers: { accept: 'text/event-stream' },
      signal: controller.signal,
    });
    if (!response.ok || !response.body) throw new Error(`SSE HTTP ${response.status}`);
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    while (!controller.signal.aborted) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const blocks = buffer.split('\n\n');
      buffer = blocks.pop() || '';
      for (const block of blocks) {
        for (const line of block.split('\n')) {
          if (!line.startsWith('data: ')) continue;
          let payload;
          try { payload = JSON.parse(line.slice(6)); } catch { continue; }
          if (payload.type === 'snapshot') renderAutonomy(payload.run);
          if (payload.type === 'event') {
            const current = await authFetch(`/api/orchestrator/runs/${encodeURIComponent(runId)}`)
              .then((r) => r.json())
              .catch(() => null);
            if (current?.run) renderAutonomy(current.run);
            if (payload.event?.stage === 'finish') {
              controller.abort();
              autonomyAbort = null;
            }
          }
        }
      }
    }
  } catch {
    if (!controller.signal.aborted) {
      setTimeout(() => connectAutonomyRun(runId), 1500);
    }
  }
}

async function runAutonomy(fromHome = false) {
  if ($('#runAutonomy').disabled) return;
  const goal = ($('#homeGoal')?.value || $('#autonomyGoal')?.value || '').trim();
  if (!goal) { toast('请先输入开发目标', true); return; }
  const selectedProject = $('#homeProject')?.value;
  const project = (state.data?.projects || []).find((item) => item.id === selectedProject) || state.data?.projects?.[0];
  if (!project) { toast('没有项目，请先运行 demo', true); return; }
  $('#runAutonomy').disabled = true;
  if ($('#homeStartTask')) $('#homeStartTask').disabled = true;
  try {
    const response = await authFetch('/api/orchestrator/runs', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      goal,
      projectId: project.id,
      ...(window.__MDC_UI_TEST_MODE === true ? {
        testMode: true,
        plannerMode: 'rules',
        reviewerMode: 'deterministic',
      } : {}),
    }),
    });
    const body = await response.json();
    if (!response.ok) throw new Error(body.error || `HTTP ${response.status}`);
    autonomyRunId = body.runId;
    if (fromHome) homeRunId = body.runId;
    if ($('#homeGoal')) $('#homeGoal').value = '';
    if (fromHome) $('#autonomyGoal').value = '';
    renderAutonomy(body.run);
    connectAutonomyRun(autonomyRunId);
    toast(`后台运行已创建: ${autonomyRunId}`);
  } catch (error) {
    $('#autonomyState').textContent = 'failed';
    $('#autonomyResult').innerHTML = `<div class="autonomy-summary">${escapeHtml(error.message)}</div>`;
    toast(`创建失败: ${error.message}`, true);
  } finally {
    $('#runAutonomy').disabled = false;
    if ($('#homeStartTask')) $('#homeStartTask').disabled = false;
  }
}

function startHomeTask() {
  const home = $('#homeGoal');
  const legacy = $('#autonomyGoal');
  if (home && legacy) legacy.value = home.value;
  void runAutonomy(true);
}

async function controlAutonomy(action) {
  if (!autonomyRunId) { toast('还没有后台运行', true); return; }
  try {
    const response = await authFetch(`/api/orchestrator/runs/${encodeURIComponent(autonomyRunId)}/${action}`, { method: 'POST' });
    const body = await response.json();
    if (!response.ok) throw new Error(body.error || `HTTP ${response.status}`);
    renderAutonomy(body.run);
    toast(`${action} 已提交`);
  } catch (error) {
    toast(`${action} 失败: ${error.message}`, true);
  }
}

async function decideApproval(id, approved) {  try {
    const response = await authFetch(`/api/approvals/${encodeURIComponent(id)}/decision`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ approved, by: 'dashboard-user', reason: approved ? 'dashboard approve' : 'dashboard deny' }),
    });
    const body = await response.json();
    if (!response.ok) throw new Error(body.error || `HTTP ${response.status}`);
    toast(approved ? '审批已批准' : '审批已拒绝');
    fetchState();
  } catch (error) {
    toast(`审批失败: ${error.message}`, true);
  }
}

function renderNotice() {
  const providers = state.data?.providers || {};
  const codex = providers.codex;
  const deepseek = providers.deepseek;
  const text = [];
  if (codex) {
    text.push(codex.authenticated
      ? `Codex 已登录${codex.version ? `（${codex.version}）` : ''}，但代码实测额度耗尽，当前不能执行真实任务。`
      : `Codex 不可用：${codex.reason || '未登录'}`);
  }
  if (deepseek) text.push(deepseek.available ? 'DeepSeek Key 已配置。' : `DeepSeek 不可用：${deepseek.reason || '无 Key'}。`);
  text.push('当前可运行的是 scripted Provider：真实写文件、真实测试，但不是 AI 调用。');
  $('#notice').querySelector('span').textContent = text.join(' ');
}

function providerCard(name, provider, fallback) {
  if (!provider) {
    return `<div class="provider-card"><div class="provider-top"><i class="status-dot bad"></i><b>${escapeHtml(name)}</b></div><p>${escapeHtml(fallback)}</p></div>`;
  }
  const helper = window.studioProviderStatus;
  const connection = window.studioConnections?.[provider.kind];
  const cls = connection?.state === 'connected' ? 'ok' : 'warn';
  const stateText = helper ? helper.label(connection) : '状态不可用';
  return `
    <div class="provider-card">
      <div class="provider-top"><i class="status-dot ${cls}"></i><b>${escapeHtml(name)}</b><span class="pill">${escapeHtml(stateText)}</span></div>
      <p>${escapeHtml(helper?.detail(connection) || (provider.kind === 'scripted' ? '本地测试' : ''))}</p>
      <span class="tag">${escapeHtml(provider.version || provider.kind || '')}</span>
    </div>
  `;
}

function renderProviders() {
  const providers = state.data?.providers || {};
  $('#providerGrid').innerHTML = [
    providerCard('Qwen API', providers.qwen, '总指挥候选'),
    providerCard('Codex CLI', providers.codex, '未检查'),
    providerCard('DeepSeek API', providers.deepseek, '未检查'),
    providerCard('OpenAI / GPT', providers.openai, '未检查'),
    providerCard('Scripted', providers.scripted, '调度验证专用'),
  ].join('');
}

function renderDag() {
  const tasks = (state.data?.tasks || []).slice(-14);
  const deps = state.data?.dependencies || [];
  const dag = $('#taskDag');
  if (dag) {
    dag.innerHTML = tasks.length ? tasks.map((task) => {
      const parentIds = deps.filter((dep) => dep.taskId === task.id).map((dep) => dep.dependsOnId);
      return `<div class="dag-node">
        <div><span class="pill">${escapeHtml(task.role || 'worker')}</span><b>${escapeHtml(task.title || task.id)}</b></div>
        <span class="tag">${escapeHtml(task.status || '')} · ${escapeHtml(task.provider || '—')}${task.providerLocked ? ' · locked' : ''}</span>
        <span class="tag">deps: ${parentIds.length ? parentIds.map((id) => id.slice(0, 8)).join(', ') : 'root'}</span>
      </div>`;
    }).join('') : '<div class="empty">暂无任务</div>';
  }
  const timeline = $('#parallelTimeline');
  if (timeline) {
    const runs = (state.data?.runs || []).filter((run) => run.provider && run.startedAt).slice(-12);
    timeline.innerHTML = runs.length ? runs.map((run) => `<div class="timeline-row">
      <span class="pill">${escapeHtml(run.provider)}</span>
      <b>${escapeHtml((run.taskId || '').slice(0, 10))}</b>
      <span class="tag">${escapeHtml(run.status)} · ${escapeHtml(run.model || '')}</span>
      <span class="tag">${escapeHtml(run.startedAt ? new Date(run.startedAt).toLocaleTimeString() : '')}</span>
    </div>`).join('') : '<div class="empty">暂无运行</div>';
    $('#dagState').textContent = `${tasks.length} tasks · ${runs.length} runs`;
  }
}

function renderTakeovers() {
  const handoffs = (state.data?.handoffs || []).filter((handoff) => handoff.kind === 'failure').slice(-8).reverse();
  const root = $('#takeoverTimeline');
  if (!root) return;
  if (!handoffs.length) {
    root.innerHTML = '<div class="empty">暂无 Provider 故障接管</div>';
    return;
  }
  root.innerHTML = handoffs.map((handoff) => `
    <div class="takeover-item">
      <div><span class="pill">${escapeHtml(handoff.failureType || 'failure')}</span>
      <b>${escapeHtml(handoff.failedProvider || '—')}</b> → Handoff ${escapeHtml(handoff.id.slice(0, 10))}</div>
      <span class="tag">${escapeHtml(handoff.errorMessage || '')}</span>
      <span class="tag">checkpoint ${escapeHtml(handoff.checkpointId || '—')} · git ${escapeHtml((handoff.gitHead || '').slice(0, 10))} · files ${(handoff.filesChanged || []).length} · tests ${(handoff.tests || []).length}</span>
      <span class="tag">未完成：${escapeHtml((handoff.unresolved || []).join('; ') || '—')}</span>
    </div>
  `).join('');
}


async function loadModelRoutes() {
  try {
    const response = await authFetch('/api/model-routes');
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const { routes } = await response.json();
    const root = $('#modelRoutes');
    if (!root) return;
    root.innerHTML = routes.length ? routes.slice(-12).reverse().map((route) => `
      <div class="takeover-row">
        <b>${escapeHtml(route.fromProvider || route.executor || '—')} → ${escapeHtml(route.toProvider || route.executor || '—')}</b>
        <span class="tag">${escapeHtml(route.fromModel || '?')} → ${escapeHtml(route.toModel || '?')}</span>
        <span class="tag">${escapeHtml(route.reason || '')}</span>
        <span class="tag">${escapeHtml(route.priceImpact || '')}</span>
      </div>`).join('') : '<div class="empty">No routes</div>';
    $('#modelRoutesState').textContent = `${routes.length} route(s)`;
  } catch (error) {
    $('#modelRoutesState').textContent = 'unavailable';
  }
}

async function loadCostHistory() {
  try {
    const [historyResponse, pricesResponse] = await Promise.all([
      authFetch('/api/costs/history?days=30'),
      authFetch('/api/cost-prices/history'),
    ]);
    if (!historyResponse.ok) throw new Error(`HTTP ${historyResponse.status}`);
    const history = await historyResponse.json();
    const prices = pricesResponse.ok ? await pricesResponse.json() : { history: [] };
    renderMonthlyBudget(history.monthlyBudget, history.monthTotals);
    const root = $('#costHistory');
    if (root) {
      root.innerHTML = history.days.length ? history.days.slice().reverse().map((day) => `
        <div class="takeover-row">
          <b>${escapeHtml(day.day)}</b>
          <span class="tag">${day.calls} calls</span>
          <span class="tag">known $${Number(day.knownCostUsd || 0).toFixed(4)}</span>
          <span class="tag">unknown ${day.unknownCalls || 0}</span>
          <span class="tag">${Object.keys(day.providers || {}).map((p) => `${p}:${day.providers[p].calls}`).join(' · ')}</span>
        </div>`).join('') : '<div class="empty">No history</div>';
      $('#costHistoryState').textContent = `${history.days.length} day(s) · month $${Number(history.monthTotals?.knownCostUsd || 0).toFixed(4)}`;
    }
    const priceRoot = $('#priceHistory');
    if (priceRoot) {
      priceRoot.innerHTML = (prices.history || []).length ? prices.history.slice().reverse().map((item) => `
        <div class="takeover-row"><b>${escapeHtml(item.recordedAt || '')}</b><span class="tag">${(item.prices || []).length} price(s)</span></div>`).join('') : '<div class="empty">No price versions</div>';
    }
  } catch (error) {
    const node = $('#costHistoryState');
    if (node) node.textContent = 'unavailable';
  }
}

function renderMonthlyBudget(mb, totals) {
  const root = $('#monthlyBudgetBody');
  if (!root) return;
  if (!mb || !mb.configured) {
    root.innerHTML = '<div class="empty">Monthly budget not configured</div>';
    $('#monthlyBudgetState').textContent = 'not configured';
    return;
  }
  const pct = Math.max(0, Math.min(100, Number(mb.percent || 0)));
  root.innerHTML = `
    <div class="budget-grid">
      <div class="budget-cell"><span>Limit</span><strong>$${Number(mb.limitUsd).toFixed(2)}</strong></div>
      <div class="budget-cell"><span>Used</span><strong>$${Number(mb.usedUsd || 0).toFixed(4)}</strong></div>
      <div class="budget-cell"><span>Remaining</span><strong>$${Number(mb.remainingUsd || 0).toFixed(4)}</strong></div>
      <div class="budget-cell"><span>Unknown calls</span><strong>${Number(mb.unknownCalls || 0)}</strong></div>
    </div>
    <div class="budget-bar" role="progressbar" aria-valuenow="${pct}" aria-valuemin="0" aria-valuemax="100"><span style="width:${pct}%"></span></div>
    <div class="mono">${pct}% of monthly budget${totals ? ` · ${totals.calls} calls` : ''}</div>`;
  $('#monthlyBudgetState').textContent = `${pct}%`;
}

async function loadUsageDetails() {
  try {
    const response = await authFetch('/api/usage?limit=100');
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const { usage } = await response.json();
    const root = $('#usageDetail');
    if (!root) return;
    root.innerHTML = usage.length ? usage.map((item) => `
      <div class="takeover-row usage-row">
        <b>${escapeHtml(item.provider)} / ${escapeHtml(item.model || 'unknown')}</b>
        <span class="tag">worker ${escapeHtml(item.workerId || 'unavailable')}</span>
        <span class="tag">run ${escapeHtml(item.runId || 'unavailable')}</span>
        <span class="tag">task ${escapeHtml(item.taskId || 'unavailable')}</span>
        <span class="tag">agent ${escapeHtml(item.agentId || 'unavailable')}</span>
        <span class="tag">in ${item.inputTokens ?? 'unknown'} / out ${item.outputTokens ?? 'unknown'} / total ${item.totalTokens ?? 'unknown'}</span>
        <span class="tag">cost ${typeof item.costUsd === 'number' ? `$${Number(item.costUsd).toFixed(4)}` : 'unknown'}</span>
        <span class="tag" title="${escapeHtml(item.requestId || '')}">req ${escapeHtml(item.requestId || 'unavailable')} / att ${escapeHtml(item.attemptId || 'unavailable')}</span>
        <span class="tag">${escapeHtml(item.usageStatus || 'unknown')}</span>
        <span class="tag">${escapeHtml(item.createdAt || '')}</span>
      </div>`).join('') : '<div class="empty">No usage</div>';
    $('#usageState').textContent = `${usage.length} record(s)`;
  } catch (error) {
    $('#usageState').textContent = 'unavailable';
  }
}

async function loadOps() {
  try {
    const [healthResponse, queueResponse] = await Promise.all([
      authFetch('/api/agents/health'),
      authFetch('/api/queue'),
    ]);
    if (!healthResponse.ok) throw new Error(`Health HTTP ${healthResponse.status}`);
    if (!queueResponse.ok) throw new Error(`Queue HTTP ${queueResponse.status}`);
    const { agents, summary } = await healthResponse.json();
    const { queue, budget } = await queueResponse.json();
    $('#queueState').textContent = budget?.allowed === false
      ? `paused · ${budget.reason}`
      : `queued ${queue.queued} · active ${queue.active}/${queue.maxConcurrent}`;
    $('#agentHealth').innerHTML = (agents || []).slice(-10).map((agent) => `
      <div class="health-row">
        <i class="status-dot ${agent.status === 'Running' || agent.status === 'Idle' ? 'ok' : agent.status === 'Stalled' || agent.status === 'Failed' ? 'bad' : 'warn'}"></i>
        <b>${escapeHtml(agent.name)}</b><span class="pill">${escapeHtml(agent.status)}</span>
        <span class="tag">${escapeHtml(agent.provider)} · pid ${escapeHtml(String(agent.pid || '—'))} · ${escapeHtml(agent.reason)}</span>
      </div>
    `).join('') || '<div class="empty">暂无 Agent</div>';
    $('#queueList').innerHTML = `
      <div class="health-row"><b>queued</b><span>${queue.queued}</span></div>
      <div class="health-row"><b>active</b><span>${queue.active}/${queue.maxConcurrent}</span></div>
      <div class="health-row"><b>continuous</b><span>${queue.running ? 'on' : 'off'}</span></div>
      <div class="health-row"><b>budget gate</b><span>${budget?.allowed === false ? 'PAUSED' : 'OPEN'}</span></div>
      <div class="tag">health: ${escapeHtml(JSON.stringify(summary))}</div>`;
  } catch (error) {
    $('#queueState').textContent = 'error';
    $('#agentHealth').innerHTML = `<div class="empty">${escapeHtml(error.message)}</div>`;
  }
}

async function loadAiRoster() {
  try {
    const [gptResponse, qwenResponse, modelsResponse] = await Promise.all([
      authFetch('/api/gpt/status'),
      authFetch('/api/qwen/status'),
      authFetch('/api/models'),
    ]);
    if (!gptResponse.ok) throw new Error(`GPT HTTP ${gptResponse.status}`);
    if (!qwenResponse.ok) throw new Error(`Qwen HTTP ${qwenResponse.status}`);
    if (!modelsResponse.ok) throw new Error(`Models HTTP ${modelsResponse.status}`);
    const { status } = await gptResponse.json();
    const { status: qwenStatus } = await qwenResponse.json();
    const { models } = await modelsResponse.json();
    $('#gptState').textContent = qwenStatus.configured ? 'commander=qwen' : (status.configured ? 'commander=gpt' : 'no commander');
    const byProvider = Object.fromEntries((models || []).map((model) => [model.provider, model]));
    const cards = [
      {
        name: 'Qwen',
        role: '当前总指挥 / Planner · Reviewer · 可执行',
        status: qwenStatus.configured ? 'commander online' : 'Blocked',
        detail: qwenStatus.reason || '未配置',
        model: byProvider.qwen,
        cls: qwenStatus.configured ? 'ok' : 'bad',
      },
      {
        name: 'DeepSeek',
        role: '平等执行 / 全角色',
        status: byProvider.deepseek?.status || (state.data?.providers?.deepseek?.authenticated ? 'online' : 'offline'),
        detail: byProvider.deepseek?.reason || state.data?.providers?.deepseek?.reason || '未检查',
        model: byProvider.deepseek,
        cls: byProvider.deepseek?.status === 'Online' ? 'ok' : 'bad',
      },
      {
        name: 'Codex',
        role: '平等执行 / 全角色',
        status: byProvider.codex?.status === 'Online' ? 'online · quota unknown' : (byProvider.codex?.status || 'offline'),
        detail: byProvider.codex?.reason || state.data?.providers?.codex?.reason || '未检查',
        model: byProvider.codex,
        cls: byProvider.codex?.status === 'Online' ? 'warn' : 'bad',
      },
      {
        name: 'GPT',
        role: '未来总指挥候选 / Reviewer',
        status: status.configured ? 'online' : '未来候选',
        detail: status.reason,
        model: byProvider.openai,
        cls: status.configured ? 'ok' : 'bad',
      },
    ];
    $('#aiRoster').innerHTML = cards.map((card) => {
      const metrics = card.model?.metrics;
      const kind = card.model?.provider || ({ Qwen: 'qwen', DeepSeek: 'deepseek', Codex: 'codex', GPT: 'openai' })[card.name];
      const connection = window.studioConnections?.[kind];
      const display = window.studioProviderStatus;
      return `
      <div class="ai-card">
        <div class="ai-card-top"><i class="status-dot ${connection?.state === 'connected' ? 'ok' : 'warn'}"></i><b>${escapeHtml(card.name)}</b><span class="pill">${escapeHtml(display.label(connection))}</span></div>
        <p>${escapeHtml(card.role)}</p>
        <span class="tag">${escapeHtml(display.detail(connection))}</span>
        ${metrics ? `<span class="tag">calls ${metrics.calls} · tokens ${(metrics.inputTokens || 0) + (metrics.outputTokens || 0)} · cost ${metrics.costStatus === 'actual' ? `$${Number(metrics.costUsd || 0).toFixed(4)}` : 'unknown'} · success ${Math.round((metrics.successRate || 0) * 100)}%</span>` : ''}
      </div>`;
    }).join('');
  } catch (error) {
    $('#gptState').textContent = 'error';
    $('#aiRoster').innerHTML = `<div class="empty">${escapeHtml(error.message)}</div>`;
  }
}


function renderCostModels() {
  const data = state.data?.costPolicy;
  const root = $('#costModels');
  if (!root) return;
  if (!data) { root.innerHTML = '<div class="empty">No cost policy</div>'; return; }
  const providers = ['deepseek', 'openai', 'codex', 'qwen'];
  root.innerHTML = providers.map((provider) => {
    const bucket = data.providers?.[provider] || { calls: 0, knownCostUsd: 0, unknownCalls: 0 };
    const budget = data.models?.[`${provider}:${provider}`] || data.providers?.[provider]?.budget;
    const pct = data.providers?.[provider]?.percent;
    return `<div class="ai-card"><div class="ai-card-top"><b>${escapeHtml(provider)}</b><span class="pill">${bucket.calls} calls</span></div>`
      + `<span class="tag">known $${Number(bucket.knownCostUsd || 0).toFixed(4)} · unknown ${bucket.unknownCalls || 0}`
      + `${pct === undefined ? '' : ` · ${pct}% budget`}${budget ? '' : ' · no budget'}</span></div>`;
  }).join('');
  const warnings = data.warnings || [];
  $('#costPolicyState').textContent = warnings.length ? `${warnings.length} warning(s)` : 'within budget';
}
function renderMetrics() {
  const tasks = latestTasks();
  const total = tasks.length;
  const done = tasks.filter((task) => task.status === 'Completed').length;
  const running = tasks.filter((task) => task.status === 'Running' || task.status === 'Retrying').length;
  const bad = tasks.filter((task) => ['Blocked', 'Failed'].includes(task.status)).length;
  $('#mTotal').textContent = total;
  $('#mDone').textContent = done;
  $('#mRunning').textContent = running;
  $('#mBlocked').textContent = bad;
  const cost = state.data?.costReport;
  $('#mCost').textContent = cost ? `$${Number(cost.totals?.knownCostUsd || 0).toFixed(4)}` : '—';
  $('#mUnknown').textContent = cost ? String(cost.totals?.unknownCalls || 0) : '—';
}

function taskCard(task) {
  const provider = task.provider || '—';
  const scripted = provider === 'scripted';
  const time = task.status === 'Completed'
    ? `完成 ${fmtTime(task.completedAt)}`
    : task.status === 'Running'
      ? `开始 ${fmtTime(task.startedAt)}`
      : `尝试 ${task.attempts}/${task.maxAttempts}`;
  return `
    <div class="task-card" style="border-left:3px solid ${statusColor(task.status)}">
      <b>${escapeHtml(task.title)}</b>
      <div class="meta">
        <span class="pill${scripted ? ' scripted' : ''}">${escapeHtml(provider)}</span>
        <span>${escapeHtml(time)}</span>
      </div>
      <div class="claim" title="${escapeHtml(task.fileClaims?.join(', '))}">${escapeHtml(task.fileClaims?.join(', ') || '')}</div>
      ${task.lastError || task.blockedReason ? `<div class="reason">${escapeHtml(task.lastError || task.blockedReason)}</div>` : ''}
    </div>
  `;
}

function statusColor(status) {
  return {
    Pending: '#8b98a5', Ready: '#60a5fa', Running: '#5eead4', Retrying: '#fbbf24',
    Review: '#a78bfa', Completed: '#34d399', Blocked: '#fb7185', Failed: '#fb7185', Cancelled: '#64748b',
  }[status] || '#8b98a5';
}

function renderBoard() {
  const tasks = latestTasks();
  const project = state.data?.projects?.[0];
  $('#boardMeta').textContent = project
    ? `${project.name} · ${tasks.length} 个任务 · 分支 ${project.baseBranch}`
    : '暂无项目';
  const html = STATUS_GROUPS.map((group) => {
    const items = tasks.filter((task) => group.states.includes(task.status));
    return `
      <div class="column">
        <h3>${group.title}<span>${items.length}</span></h3>
        ${items.length ? items.map(taskCard).join('') : '<div class="empty">空</div>'}
      </div>
    `;
  }).join('');
  $('#board').innerHTML = html;
}

function renderAgents() {
  const agents = state.data?.agents || [];
  if (!agents.length) {
    $('#agentGrid').innerHTML = '<div class="empty">尚未创建 Agent</div>';
    return;
  }
  const recent = [...agents].slice(-6).reverse();
  const canVisual = Boolean(window.visualConsole);
  $('#agentGrid').innerHTML = recent.map((agent) => `
    <div class="agent-card">
      <div class="agent-avatar">${escapeHtml((agent.name || 'A').slice(0, 1))}</div>
      <div>
        <b>${escapeHtml(agent.name)}</b>
        <span>${escapeHtml(agent.provider)} · ${escapeHtml(agent.role)}</span>
      </div>
      <div class="right">
        <div class="status-text ${agent.status === 'idle' ? 'idle' : ''}">${escapeHtml(agent.status)}</div>
        <span>${agent.currentTaskId ? escapeHtml(agent.currentTaskId.slice(-6)) : 'no task'}</span>
        ${canVisual ? `<button class="btn tiny ghost visual-open" data-agent-id="${escapeHtml(agent.id)}" title="打开独立 ConPTY 终端">终端</button>` : ''}
      </div>
    </div>
  `).join('');
}

async function openAgentVisual(agentId) {
  if (!window.visualConsole) {
    toast('可视化窗口只能在 Electron 桌面应用中使用', true);
    return;
  }
  const agent = (state.data?.agents || []).find((entry) => entry.id === agentId);
  if (!agent) {
    toast('找不到 Agent', true);
    return;
  }
  const project = state.data?.projects?.[0];
  const task = (state.data?.tasks || []).find((entry) => entry.id === agent.currentTaskId);
  try {
    const response = await authFetch('/api/visual/sessions', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        agentId: agent.id,
        agentName: agent.name,
        provider: agent.provider,
        model: agent.model || null,
        taskId: task?.id || null,
        taskTitle: task?.title || null,
        cwd: project?.rootPath || '',
      }),
    });
    const body = await response.json();
    if (!response.ok) throw new Error(body.error || `HTTP ${response.status}`);
    await window.visualConsole.open(body.session.id);
    toast(`已打开 ${agent.name} 的独立终端窗口`);
  } catch (error) {
    toast(`打开终端失败: ${error.message}`, true);
  }
}

function renderEvidence() {
  const tasks = latestTasks();
  const ids = new Set(tasks.map((task) => task.id));
  const tests = (state.data?.tests || [])
    .filter((test) => ids.has(test.taskId) || String(test.taskId).startsWith('integration_'))
    .slice(0, 6);
  const runs = latestProjectRuns(tasks);
  const ended = runs.filter((run) => run.endedAt);
  let parallelText = '无并行证据';
  if (ended.length >= 2) {
    const start = Math.max(...ended.map((run) => new Date(run.startedAt).getTime()));
    const end = Math.min(...ended.map((run) => new Date(run.endedAt).getTime()));
    const overlap = Math.max(0, end - start);
    parallelText = overlap > 0 ? `并行重叠 ${overlap}ms` : '顺序执行';
  }
  $('#parallelBadge').textContent = parallelText;

  if (!tests.length) {
    $('#evidenceList').innerHTML = '<div class="empty">还没有测试结果</div>';
    return;
  }
  $('#evidenceList').innerHTML = tests.map((test) => `
    <div class="evidence-item">
      <div class="top">
        <b>${test.taskId?.startsWith('integration_') ? '集成回归' : '验收测试'}</b>
        <span class="${test.passed ? 'pass' : 'fail'}">${test.passed ? 'PASS' : 'FAIL'} · exit ${test.exitCode}</span>
      </div>
      <code>${escapeHtml(test.command)}</code>
      <div class="foot"><span>${test.durationMs}ms</span><span>${fmtTime(test.createdAt)}</span></div>
    </div>
  `).join('');
}

function renderLogs() {
  const root = $('#log');
  const events = state.events.slice(-250);
  if (!events.length) {
    root.innerHTML = '<div class="log-line muted">等待事件…</div>';
    return;
  }
  root.innerHTML = events.map((event) => {
    const message = event.data?.message || event.data?.reason || event.data?.error || event.data?.status || '';
    return `<div class="log-line"><span class="t">${fmtTime(event.at)}</span><span class="ty">${escapeHtml(event.type)}</span><span class="msg">${escapeHtml(message)}</span></div>`;
  }).join('');
  root.scrollTop = root.scrollHeight;
}

function scheduleRefresh() {
  clearTimeout(state.refreshTimer);
  state.refreshTimer = setTimeout(fetchState, 350);
}

function connectEvents() {
  const controller = new AbortController();
  state.eventAbort = controller;
  (async () => {
    while (!controller.signal.aborted) {
      try {
        const response = await authFetch('/api/events?after=0', {
          headers: { accept: 'text/event-stream' },
          signal: controller.signal,
        });
        if (!response.ok || !response.body) throw new Error(`SSE HTTP ${response.status}`);
        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        while (!controller.signal.aborted) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const blocks = buffer.split('\n\n');
          buffer = blocks.pop() || '';
          for (const block of blocks) {
            for (const line of block.split('\n')) {
              if (!line.startsWith('data: ')) continue;
              try {
                const event = JSON.parse(line.slice(6));
                if (event && event.seq && !state.eventSeqs.has(event.seq)) {
                  state.eventSeqs.add(event.seq);
                  state.events.push(event);
                  if (state.events.length > 500) state.events.splice(0, state.events.length - 500);
                  renderLogs();
                  if (/task|run|test|demo|workspace|provider/.test(event.type)) scheduleRefresh();
                }
              } catch {
                /* ignore malformed */
              }
            }
          }
        }
      } catch {
        if (controller.signal.aborted) break;
      }
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
  })();
}

async function startDemo() {
  if (state.busy) return;
  state.busy = true;
  const button = $('#runDemo');
  button.disabled = true;
  button.textContent = '启动中…';
  try {
    const response = await authFetch('/api/demo', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ provider: 'scripted' }),
    });
    const body = await response.json();
    if (!response.ok) throw new Error(body.error || `HTTP ${response.status}`);
    toast('scripted 演示已启动：真实写文件 + 真实测试，等待事件…');
    setTimeout(fetchState, 600);
  } catch (error) {
    toast(error.message, true);
  } finally {
    state.busy = false;
    button.disabled = false;
    button.textContent = '运行 scripted 演示';
  }
}

$('#refresh').addEventListener('click', fetchState);
$('#refreshWorkers')?.addEventListener('click', loadWorkers);
$('#workerList')?.addEventListener('click', (event) => { const view = event.target.closest('[data-worker-view]'); const action = event.target.closest('[data-worker-action]'); if (view) showWorker(view.dataset.workerView); if (action) controlWorker(action.dataset.workerId, action.dataset.workerAction); });
$('#runDemo').addEventListener('click', startDemo);
$('#agentGrid').addEventListener('click', (event) => {
  const button = event.target.closest('[data-agent-id]');
  if (button) openAgentVisual(button.dataset.agentId);
});
$('#approvalList').addEventListener('click', (event) => {
  const button = event.target.closest('[data-approval]');
  if (button) decideApproval(button.dataset.approval, button.dataset.decision === 'approve');
});
$('#runAutonomy').addEventListener('click', () => runAutonomy());
$('#homeStartTask')?.addEventListener('click', startHomeTask);
$('#pauseAutonomy').addEventListener('click', () => controlAutonomy('pause'));
$('#resumeAutonomy').addEventListener('click', () => controlAutonomy('resume'));
$('#cancelAutonomy').addEventListener('click', () => controlAutonomy('cancel'));
$('#clearLogs').addEventListener('click', () => {
  state.events = [];
  state.eventSeqs = new Set();
  renderLogs();
});

setInterval(() => {
  $('#clock').textContent = new Date().toTimeString().slice(0, 8);
}, 1000);

const authReady = resolveAuthToken();
authReady
  .then(() => fetchState())
  .then(() => loadAiRoster())
  .then(() => loadOps())
  .then(() => loadModelRoutes())
  .then(() => loadCostHistory())
  .then(() => loadUsageDetails())
  .then(() => renderDag())
  .then(() => renderTakeovers())
  .then(() => connectEvents())
  .catch(() => connectEvents());
