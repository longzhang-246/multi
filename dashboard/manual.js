'use strict';
(() => {
  const root = document.getElementById('manualCenter');
  if (!root) return;
  const shell = document.querySelector('.app');
  if (shell && root.parentElement !== shell) shell.appendChild(root);
  const $ = (s) => root.querySelector(s);
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const now = (v) => v ? new Date(v).toLocaleString('zh-CN', { hour12: false }) : '-';
  let plans = [], current = null, agents = [], projects = [], tasks = [], editingKey = '';
  let noticeTimer = 0;
  const request = async (path, options = {}) => {
    const fetchImpl = typeof authFetch === 'function' ? authFetch : fetch;
    const response = await fetchImpl(path, { ...options, cache: 'no-store' });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(body.error || `${path} ${response.status}`);
    return body;
  };
  const notice = (text, error = false) => {
    const el = $('#mcNotice'); el.hidden = false; el.textContent = text; el.toggleAttribute('data-error', error);
    clearTimeout(noticeTimer); noticeTimer = setTimeout(() => { el.hidden = true; }, 4200);
  };
  const badge = (s) => `<span class="mc-pill ${s === 'approved' ? 'ok' : s === 'rejected' ? 'bad' : 'warn'}">${esc(s)}</span>`;

  async function loadAll() {
    const [planData, settingData, projectData] = await Promise.all([
      request('/api/manual/plans'), request('/api/settings'), request('/api/projects').catch(() => ({ projects: [] })),
    ]);
    plans = planData.plans || [];
    agents = settingData.agents || [];
    projects = Array.isArray(projectData) ? projectData : (projectData.items || projectData.projects || []);
    if (current) current = plans.find((p) => p.id === current.id) || null;
    if (!current && plans.length) current = plans[0];
    render();
  }

  function render() {
    const select = $('#mcPlanSelect');
    select.innerHTML = plans.length ? plans.map((p) => `<option value="${esc(p.id)}">${esc(p.goal)} · v${p.currentVersion} · ${esc(p.status)}</option>`).join('') : '<option value="">暂无计划</option>';
    if (current) select.value = current.id;
    $('#mcPlanStatus').innerHTML = current ? badge(current.status) : '';
    if (!current) {
      $('#mcSummary').innerHTML = '<div class="mc-empty">还没有计划。点击“生成计划”由 Planner 创建 v1。</div>';
      $('#mcTasks').replaceChildren(); $('#mcVersions').replaceChildren(); $('#mcApprovalState').replaceChildren();
      return;
    }
    tasks = (current.versions.at(-1)?.tasks || []).map((t) => ({ ...t }));
    const approved = tasks.filter((t) => t.approvalStatus === 'approved').length;
    const rejected = tasks.filter((t) => t.approvalStatus === 'rejected').length;
    const pending = tasks.filter((t) => !['approved', 'rejected', 'cancelled'].includes(t.approvalStatus)).length;
    $('#mcSummary').innerHTML = `<div class="mc-stat"><b>${tasks.length}</b><span>任务</span></div><div class="mc-stat"><b>${approved}</b><span>已批准任务</span></div><div class="mc-stat"><b>${pending}</b><span>待审批任务</span></div><div class="mc-stat"><b>${rejected}</b><span>已拒绝任务</span></div>`;
    $('#mcTasks').innerHTML = tasks.length ? tasks.map((t) => `<article class="mc-task" data-task-key="${esc(t.key)}"><div class="mc-task-head"><b>${esc(t.title)}</b>${badge(t.approvalStatus || 'pending')}<span class="mc-pill">${esc(t.role)}</span><span class="mc-pill">${esc(t.provider)}</span></div><p>${esc(t.description)}</p><div class="mc-task-meta"><span>${esc(t.key)}</span><span>依赖：${esc((t.dependsOn || []).join(', ') || '无')}</span><span>${esc(t.agentProfileId ? (agents.find((a) => a.id === t.agentProfileId)?.name || t.agentProfileId) : '自动 Agent')}</span></div><div class="mc-task-actions"><button data-mc-task="edit">编辑</button><button data-mc-task="delete">删除</button><button data-mc-task="approve">批准任务</button><button data-mc-task="reject">拒绝任务</button><button data-mc-task="cancel">取消</button></div></article>`).join('') : '<div class="mc-empty">计划中没有任务。</div>';
    $('#mcApprovalState').innerHTML = `${badge(current.status)} <span class="mc-pill">${approved}/${tasks.length} 任务已批准</span>`;
    $('#mcVersions').innerHTML = current.versions.slice().reverse().map((v) => `<div class="mc-version"><b>v${v.version}</b><span>${esc(v.reason)}</span><span>${esc(v.actor)}</span><span>${esc(now(v.createdAt))}</span></div>`).join('');
    $('#mcRunState').textContent = current.execution ? `Run ${current.execution.runId}` : '未执行';
    $('#mcExecution').innerHTML = current.execution
      ? `<p class="mc-hint">计划已创建真实 Orchestration Run：<b>${esc(current.execution.runId)}</b></p><div class="mc-actions"><button type="button" class="mc-btn" data-mc-action="refresh-run">刷新运行状态</button><button type="button" class="mc-btn" data-mc-action="pause-run">暂停 Run</button><button type="button" class="mc-btn" data-mc-action="resume-run">恢复 Run</button><button type="button" class="mc-btn" data-mc-action="cancel-run">取消 Run</button></div><div id="mcRunDetail" class="mc-empty">点击刷新读取真实 Run/Task 状态。</div>`
      : '<div class="mc-empty">计划尚未执行。先批准计划，再逐任务批准，最后点击“执行已批准计划”。</div>';
  }

  async function refreshRun() {
    const runId = current?.execution?.runId; if (!runId) return;
    try {
      const data = await request(`/api/orchestrator/runs/${encodeURIComponent(runId)}/workspace`);
      const run = data.run || {};
      const tasks = data.tasks || [];
      const state = run.status || 'unknown';
      $('#mcRunState').textContent = `Run ${runId} · ${state}`;
      $('#mcRunDetail').innerHTML = `<div class="mc-task-meta"><span>${esc(state)}</span><span>${tasks.length} tasks</span><span>${tasks.filter((t) => t.status === 'Completed').length} completed</span></div>` + tasks.map((t) => `<div class="mc-task"><div class="mc-task-head"><b>${esc(t.title)}</b><span class="mc-pill">${esc(t.status)}</span></div></div>`).join('');
    } catch (error) { notice(error.message, true); }
  }

  function openTask(key) {
    const t = tasks.find((x) => x.key === key) || { key: `task-${tasks.length + 1}`, title: '', description: '', role: 'worker', provider: 'scripted', dependsOn: [], fileClaims: [], acceptance: { file: '', args: [], display: '' }, priority: 0, agentProfileId: '' };
    editingKey = key;
    $('#mcTaskKey').value = t.key; $('#mcTaskTitle').value = t.title; $('#mcTaskDesc').value = t.description;
    $('#mcTaskRole').value = t.role; $('#mcTaskPriority').value = t.priority ?? 0;
    $('#mcTaskDeps').value = (t.dependsOn || []).join(','); $('#mcTaskFiles').value = (t.fileClaims || []).join(',');
    $('#mcTaskAgent').innerHTML = '<option value="">自动选择</option>' + agents.filter((a) => a.lifecycle === 'ENABLED' && a.test?.passed).map((a) => `<option value="${esc(a.id)}">${esc(a.name)} · ${esc(a.role)}</option>`).join('');
    $('#mcTaskAgent').value = t.agentProfileId || '';
    $('#mcEditDialog').showModal();
  }

  function saveTask(event) {
    event.preventDefault();
    const key = $('#mcTaskKey').value.trim();
    if (!key) return notice('任务 key 不能为空', true);
    let t = tasks.find((x) => x.key === editingKey);
    if (!t) { t = { key, title: '', description: '', role: 'worker', provider: 'scripted', dependsOn: [], fileClaims: [], acceptance: { file: '', args: [], display: '' }, priority: 0 }; tasks.push(t); }
    t.key = key; t.title = $('#mcTaskTitle').value.trim(); t.description = $('#mcTaskDesc').value.trim(); t.role = $('#mcTaskRole').value;
    t.priority = Number($('#mcTaskPriority').value || 0);
    t.dependsOn = $('#mcTaskDeps').value.split(',').map((v) => v.trim()).filter(Boolean);
    t.fileClaims = $('#mcTaskFiles').value.split(',').map((v) => v.trim()).filter(Boolean);
    t.agentProfileId = $('#mcTaskAgent').value || undefined;
    $('#mcEditDialog').close();
    current.versions[current.versions.length - 1].tasks = tasks.map((x) => ({ ...x }));
    render(); notice('任务已修改；请点击“保存新版本”提交');
  }

  async function saveVersion() {
    if (!current) return;
    try {
      const result = await request(`/api/manual/plans/${encodeURIComponent(current.id)}`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ version: current.currentVersion, tasks, actor: 'user', reason: `用户编辑计划 v${current.currentVersion + 1}` }) });
      current = result.plan; await loadAll(); notice(`计划已保存为 v${current.currentVersion}`);
    } catch (error) { notice(error.message, true); }
  }
  async function planAction(action) {
    if (!current) return;
    try { const result = await request(`/api/manual/plans/${encodeURIComponent(current.id)}/${action}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ actor: 'user', reason: action === 'approve' ? '用户批准计划' : '用户拒绝计划' }) }); current = result.plan; await loadAll(); notice(action === 'approve' ? '计划已批准' : '计划已拒绝'); } catch (error) { notice(error.message, true); }
  }
  async function taskAction(key, action) {
    try { const result = await request(`/api/manual/plans/${encodeURIComponent(current.id)}/tasks/${encodeURIComponent(key)}/${action}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ actor: 'user', reason: action }) }); current = result.plan; await loadAll(); notice('任务状态已保存'); } catch (error) { notice(error.message, true); }
  }

  root.addEventListener('click', async (event) => {
    const target = event.target.closest('button'); if (!target) return;
    if (target.dataset.mcAction === 'generate') { $('#mcProject').innerHTML = projects.map((p) => `<option value="${esc(p.id)}">${esc(p.name)}</option>`).join(''); $('#mcGenerateDialog').showModal(); return; }
    if (target.dataset.mcAction === 'add-task') { editingKey = ''; openTask(''); return; }
    if (target.dataset.mcAction === 'save') { await saveVersion(); return; }
    if (target.dataset.mcAction === 'approve') { await planAction('approve'); return; }
    if (target.dataset.mcAction === 'reject') { await planAction('reject'); return; }
    if (target.dataset.mcAction === 'execute') {
      if (!current) return;
      try { const result = await request(`/api/manual/plans/${encodeURIComponent(current.id)}/execute`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ testMode: location.search.includes('test=1') }) }); current = result.plan || current; await loadAll(); notice(`真实 Run 已创建：${result.runId}`); } catch (error) { notice(error.message, true); }
      return;
    }
    if (target.dataset.mcAction === 'pause-run' || target.dataset.mcAction === 'resume-run' || target.dataset.mcAction === 'cancel-run') {
      const runId = current?.execution?.runId; if (!runId) return;
      const action = target.dataset.mcAction.replace('-run', '');
      try { await request(`/api/orchestrator/runs/${encodeURIComponent(runId)}/${action}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ reason: `用户${action}` }) }); await refreshRun(); notice(`Run 已${action === 'pause' ? '暂停' : action === 'resume' ? '恢复' : '取消'}`); } catch (error) { notice(error.message, true); }
      return;
    }
    if (target.dataset.mcClose) { document.getElementById(target.dataset.mcClose)?.close(); return; }
    const row = target.closest('[data-task-key]');
    if (row && target.dataset.mcTask) {
      const key = row.dataset.taskKey;
      if (target.dataset.mcTask === 'edit') openTask(key);
      else if (target.dataset.mcTask === 'delete') { tasks = tasks.filter((x) => x.key !== key); current.versions[current.versions.length - 1].tasks = tasks.map((x) => ({ ...x })); render(); notice('已从当前编辑版本移除；保存新版本后生效'); }
      else await taskAction(key, target.dataset.mcTask);
    }
  });
  $('#mcPlanSelect').addEventListener('change', () => { current = plans.find((p) => p.id === $('#mcPlanSelect').value) || null; render(); });
  $('#mcRefresh').addEventListener('click', () => loadAll().catch((e) => notice(e.message, true)));
  $('#mcGenerateForm').addEventListener('submit', async (event) => {
    event.preventDefault();
    try { const projectId = $('#mcProject').value; const goal = $('#mcGoal').value.trim(); if (!projectId || !goal) throw new Error('项目和目标必填'); const preview = await request('/api/planner/preview', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ projectId, goal }) }); const created = await request('/api/manual/plans', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ projectId, goal, plan: preview.plan, actor: 'planner' }) }); current = created.plan; $('#mcGenerateDialog').close(); await loadAll(); notice('AI 计划已保存为 v1，请审核'); } catch (error) { notice(error.message, true); }
  });
  $('#mcEditForm').addEventListener('submit', saveTask);
  const route = () => document.body.toggleAttribute('data-manual-page', location.hash.startsWith('#manualCenter'));
  window.addEventListener('hashchange', route); route();
  loadAll().catch((e) => notice(e.message, true));
})();
