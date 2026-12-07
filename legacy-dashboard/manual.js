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
  const approvalLabels = { draft: '草案', pending: '待审批', pending_approval: '待审批', approved: '已批准', rejected: '已拒绝', cancelled: '已取消' };
  const roleLabels = { worker: '开发', reviewer: '审查', tester: '测试', fixer: '修复', integrator: '集成' };
  const badge = (s) => `<span class="mc-pill ${s === 'approved' ? 'ok' : s === 'rejected' ? 'bad' : 'warn'}">${esc(approvalLabels[s] || s)}</span>`;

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
    select.innerHTML = plans.length ? plans.map((p) => `<option value="${esc(p.id)}">${esc(p.goal)} · v${p.currentVersion} · ${esc(approvalLabels[p.status] || p.status)}</option>`).join('') : '<option value="">暂无计划</option>';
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
    $('#mcTasks').innerHTML = tasks.length ? tasks.map((t) => `<article class="mc-task" data-task-key="${esc(t.key)}"><div class="mc-task-head"><b>${esc(t.title)}</b>${badge(t.approvalStatus || 'pending')}<span class="mc-pill">${esc(roleLabels[t.role] || t.role)}</span></div><p>${esc(t.description)}</p><div class="mc-task-meta"><span>${esc(t.key)}</span><span>依赖：${esc((t.dependsOn || []).join(', ') || '无')}</span><span>${esc(t.agentProfileId ? (agents.find((a) => a.id === t.agentProfileId)?.name || t.agentProfileId) : '自动 Agent')}</span></div><div class="mc-task-actions"><button data-mc-task="edit">编辑</button><button data-mc-task="delete">删除</button><button data-mc-task="approve">批准任务</button><button data-mc-task="reject">拒绝任务</button><button data-mc-task="cancel">取消</button></div></article>`).join('') : '<div class="mc-empty">计划中没有任务。</div>';
    $('#mcApprovalState').innerHTML = `${badge(current.status)} <span class="mc-pill">${approved}/${tasks.length} 任务已批准</span>`;
    $('#mcVersions').innerHTML = current.versions.slice().reverse().map((v) => `<div class="mc-version"><b>v${v.version}</b><span>${esc(v.reason)}</span><span>${esc(v.actor)}</span><span>${esc(now(v.createdAt))}</span></div>`).join('');
    if (current.execution) $('#mcSummary').after($('#mcRunCard'));
    else root.insertBefore($('#mcRunCard'), $('#mcGenerateDialog'));
    $('#mcRunState').textContent = current.execution ? '读取运行状态' : '未执行';
    $('#mcExecution').classList.toggle('mc-empty', !current.execution);
    $('#mcExecution').innerHTML = current.execution
      ? '<div id="mcRunDetail" aria-live="polite">正在读取执行进度</div>'
      : '<div class="mc-empty">计划尚未执行。先批准计划，再逐任务批准，最后点击“执行已批准计划”。</div>';
  }

  const runStates = { queued: '排队中', running: '运行中', paused: '已暂停', completed: '已完成', failed: '失败', cancelled: '已取消', timed_out: '超时', interrupted: '服务中断' };
  const taskStates = { Pending: '等待依赖', Ready: '等待调度', Retrying: '等待重试', Running: '正在执行', Review: '审查中', Completed: '已完成', Failed: '失败', Blocked: '已阻断', Cancelled: '已取消' };
  let refreshing = false;
  async function refreshRun() {
    const runId = current?.execution?.runId;
    if (!runId || refreshing || !$('#mcRunDetail')) return;
    refreshing = true;
    try {
      const data = await request(`/api/orchestrator/runs/${encodeURIComponent(runId)}/workspace`);
      const detail = $('#mcRunDetail');
      if (!detail || current?.execution?.runId !== runId) return;
      const { run, tasks, workers, usage, events, approvals } = data;
      const finished = tasks.filter((task) => task.status === 'Completed').length;
      const active = ['running', 'paused'].includes(run.status);
      const next = tasks.find((task) => !task.manualPaused && ['Ready', 'Pending', 'Retrying'].includes(task.status));
      const latest = run.events.at(-1);
      const stages = { plan: '制定计划', develop: '执行开发任务', review: '审查与修复', integrate: '集成验收', recover: '从检查点恢复' };
      const stage = active ? stages[run.currentStage] || runStates[run.status] : runStates[run.status];
      $('#mcRunState').textContent = runStates[run.status] || run.status;
      const content = `<div class="mc-task-meta"><b>${esc(projects.find((project) => project.id === run.projectId)?.name || current.goal)}</b><span>${esc(run.error || stage || latest?.message)}</span></div>
        <div class="mc-task-meta"><progress aria-label="任务完成进度" max="${Math.max(1, tasks.length)}" value="${finished}"></progress><span>${finished} / ${tasks.length} 已完成</span><span>下一步：${esc(active && next ? next.title : runStates[run.status])}</span></div>
        <div class="mc-actions">${run.status === 'running' ? '<button class="mc-btn" data-mc-action="pause-run">暂停运行</button>' : ''}${run.status === 'paused' ? '<button class="mc-btn" data-mc-action="resume-run">恢复运行</button>' : ''}${active ? '<button class="mc-btn" data-mc-action="cancel-run">取消运行</button>' : ''}${run.status === 'interrupted' ? '<button class="mc-btn" data-mc-action="recover-run">从检查点恢复</button>' : ''}</div>
        ${tasks.map((task) => {
          const worker = workers.find((item) => item.taskId === task.id);
          const approval = approvals.find((item) => item.taskId === task.id && item.status === 'pending');
          const taskActive = active && ['Pending', 'Ready', 'Running', 'Retrying'].includes(task.status);
          return `<div class="mc-task"><div class="mc-task-head"><b>${esc(task.title)}</b><span class="mc-pill">${esc(approval ? '等待人工审批' : task.manualPaused || worker?.status === 'paused' ? '已暂停' : taskStates[task.status] || task.status)}</span><span>${esc(worker?.agentName || task.agentName || '')}</span></div>
          ${approval ? `<p>${esc(approval.reason)}</p><div class="mc-actions" data-run-approval="${esc(approval.approvalId)}"><button class="mc-btn" data-run-approval-action="approve">批准执行</button><button class="mc-btn" data-run-approval-action="deny">拒绝</button></div>` : ''}
          ${task.blockedReason || task.lastError ? `<p>${esc(task.blockedReason || task.lastError)}</p>` : ''}
          ${taskActive ? `<div class="mc-actions" data-run-task="${esc(task.id)}"><button class="mc-btn" data-run-task-action="${task.manualPaused ? 'resume' : 'pause'}">${task.manualPaused ? '恢复' : '暂停'}任务</button><button class="mc-btn" data-run-task-action="cancel">取消任务</button></div>` : ''}</div>`;
        }).join('')}
        <details><summary>高级详情</summary><p>RunId ${esc(runId)}</p>${tasks.map((task) => `<p>${esc(task.title)} · TaskId ${esc(task.id)} · <button class="mc-btn" data-run-inspect="diff" data-inspect-id="${esc(task.id)}" data-inspect-project="${esc(run.projectId)}">Git Diff</button></p>`).join('')}
        ${workers.map((worker) => `<p>WorkerId ${esc(worker.workerId)} · ${esc(worker.provider)} · ${esc(worker.model)} · <button class="mc-btn" data-run-inspect="logs" data-inspect-id="${esc(worker.workerId)}">日志</button></p>`).join('')}
        <p>Token ${usage.reduce((total, row) => total + (row.inputTokens || 0) + (row.outputTokens || 0), 0)} · Cost $${usage.reduce((total, row) => total + (row.costUsd || 0), 0).toFixed(4)}</p>
        <ul>${events.slice(-12).map((event) => `<li>${esc(now(event.at))} ${esc(event.type)}</li>`).join('')}</ul>
        <pre id="mcDiagnostic" hidden></pre></details>`;
      if (detail.dataset.content !== content) {
        const open = detail.querySelector('details')?.open;
        const diagnostic = detail.querySelector('#mcDiagnostic')?.textContent;
        detail.innerHTML = content;
        if (diagnostic) { $('#mcDiagnostic').textContent = diagnostic; $('#mcDiagnostic').hidden = false; }
        detail.dataset.content = content;
        detail.querySelector('details').open = Boolean(open);
      }
    } catch (error) { notice(error.message, true); }
    finally { refreshing = false; }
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
    if (!t) { t = { key, title: '', description: '', role: 'worker', provider: 'scripted', dependsOn: [], fileClaims: [], acceptance: tasks.find((task) => task.acceptance?.file)?.acceptance || { file: '', args: [], display: '' }, priority: 0 }; tasks.push(t); }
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
    if (target.dataset.runInspect) {
      const runId = current?.execution?.runId;
      const id = encodeURIComponent(target.dataset.inspectId);
      const show = (value) => {
        const region = $('#mcDiagnostic');
        if (!region || current?.execution?.runId !== runId) return;
        region.textContent = value;
        region.hidden = false;
      };
      try {
        const diff = target.dataset.runInspect === 'diff';
        const result = await request(diff
          ? `/api/projects/${encodeURIComponent(target.dataset.inspectProject)}/diff?taskId=${id}`
          : `/api/workers/${id}/logs?limit=100`);
        show(diff ? result.files.map((file) => file.diff).join('\n').slice(0, 20000) || '没有文件差异'
          : result.lines.join('\n').slice(-20000) || '暂无日志');
      } catch (error) { show(error.message); }
      return;
    }
    if (target.dataset.runApprovalAction) {
      const id = target.closest('[data-run-approval]').dataset.runApproval;
      try {
        await request(`/api/rules/approvals/${encodeURIComponent(id)}/${target.dataset.runApprovalAction}`, { method: 'POST', body: '{}' });
        await refreshRun();
      } catch (error) { notice(error.message, true); }
      return;
    }
    if (target.dataset.runTaskAction) {
      const taskId = target.closest('[data-run-task]').dataset.runTask;
      try {
        await request(`/api/orchestrator/runs/${encodeURIComponent(current.execution.runId)}/tasks/${encodeURIComponent(taskId)}/${target.dataset.runTaskAction}`, { method: 'POST' });
        await refreshRun();
      } catch (error) { notice(error.message, true); }
      return;
    }
    if (['pause-run', 'resume-run', 'cancel-run', 'recover-run'].includes(target.dataset.mcAction)) {
      const runId = current?.execution?.runId; if (!runId) return;
      const action = target.dataset.mcAction.replace('-run', '');
      try { await request(`/api/orchestrator/runs/${encodeURIComponent(runId)}/${action}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ reason: `用户${action}`, confirm: action === 'recover' }) }); await refreshRun(); notice(`Run 已${action === 'pause' ? '暂停' : action === 'resume' ? '恢复' : '取消'}`); } catch (error) { notice(error.message, true); }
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
  $('#mcTheme').addEventListener('click', () => document.getElementById('themeToggle')?.click());
  $('#mcRefresh').addEventListener('click', () => loadAll().catch((e) => notice(e.message, true)));
  $('#mcGenerateForm').addEventListener('submit', async (event) => {
    event.preventDefault();
    try { const projectId = $('#mcProject').value; const goal = $('#mcGoal').value.trim(); if (!projectId || !goal) throw new Error('项目和目标必填'); const preview = await request('/api/planner/preview', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ projectId, goal }) }); const created = await request('/api/manual/plans', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ projectId, goal, plan: preview.plan, actor: 'planner' }) }); current = created.plan; $('#mcGenerateDialog').close(); await loadAll(); notice('AI 计划已保存为 v1，请审核'); } catch (error) { notice(error.message, true); }
  });
  $('#mcEditForm').addEventListener('submit', saveTask);
  const route = () => document.body.toggleAttribute('data-manual-page', location.hash.startsWith('#manualCenter'));
  window.addEventListener('hashchange', route); route();
  setInterval(() => { if (!document.hidden && location.hash.startsWith('#manualCenter')) void refreshRun(); }, 1000);
  loadAll().catch((e) => notice(e.message, true));
})();
