'use strict';

/* UI-04 engineering experience center: read/write the existing T004-T006 APIs. */
(() => {
  const root = document.getElementById('engineeringCenter');
  if (!root) return;
  const shell = document.querySelector('.app');
  if (shell && root.parentElement !== shell) shell.appendChild(root);
  const $ = (selector) => root.querySelector(selector);
  const $$ = (selector) => [...root.querySelectorAll(selector)];
  const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
  const time = (value) => value ? new Date(value).toLocaleString('zh-CN', { hour12: false }) : '—';
  const sourceLabels = { deepseek: 'DeepSeek', codex: 'Codex', openai: 'OpenAI / GPT', qwen: 'Qwen', chatgpt: 'ChatGPT', system: '系统自身', user: '用户人工记录', unknown: '来源不明' };
  const statusLabels = { open: '待处理', reviewing: '分析中', rule_created: '已形成规则', resolved: '已解决', archived: '已归档', DRAFT: '草稿', ACTIVE: '生效中', PENDING_REVIEW: '待审核', DEPRECATED: '已停用', pending: '待审批', approved: '已批准', denied: '已拒绝', expired: '已过期', in_progress: '处理中', verified: '已验证', deferred: '已延期' };
  const severityLabels = { critical: 'Critical', high: 'High', medium: 'Medium', low: 'Low', P0: 'P0 紧急', P1: 'P1 严重', P2: 'P2 一般', P3: 'P3 轻微' };
  const ruleStateLabel = (state) => statusLabels[state] || state || '未知';
  const sourceLabel = (source) => sourceLabels[source] || source || '来源不明';
  const sourceClass = (source) => source === 'deepseek' ? 'deepseek' : source === 'codex' ? 'codex' : source === 'openai' ? 'openai' : source === 'qwen' ? 'qwen' : 'unknown';
  let snapshot = { stats: {}, errors: [], rules: [], approvals: [], conflicts: [], defects: [], hits: [], reads: [], pending: [] };
  let runtime = { approvals: [], tasks: [], projects: [] };
  let view = 'overview';
  let selectedError = null;
  let noticeTimer = 0;

  async function request(path, options = {}) {
    const fetchImpl = typeof authFetch === 'function' ? authFetch : fetch;
    const response = await fetchImpl(path, { ...options, cache: 'no-store' });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(body.error || `${path} ${response.status}`);
    return body;
  }
  function notice(text, error = false) {
    const element = $('#ecNotice');
    element.hidden = false;
    element.textContent = text;
    element.toggleAttribute('data-error', error);
    clearTimeout(noticeTimer);
    noticeTimer = setTimeout(() => { element.hidden = true; }, 4200);
  }
  function badge(text, kind = '') { return `<span class="ec-pill ${esc(kind)}">${esc(text)}</span>`; }
  function pillForError(error) {
    const kind = error.severity === 'Critical' ? 'critical' : error.severity === 'High' ? 'high' : '';
    return badge(error.severity || 'Medium', kind);
  }
  function empty(text) { return `<div class="ec-empty">${esc(text)}</div>`; }

  function taskTitle(taskId) {
    return runtime.tasks.find((task) => task.id === taskId)?.title || taskId || '';
  }
  function projectName(projectId) {
    return runtime.projects.find((project) => project.id === projectId)?.name || projectId || '';
  }
  function ruleById(ruleId) { return snapshot.rules.find((rule) => rule.ruleId === ruleId); }
  function attentionItems() {
    const errors = snapshot.errors.filter((error) => !['resolved', 'archived'].includes(error.status) && ['Critical', 'High'].includes(error.severity));
    const defects = snapshot.defects.filter((defect) => ['P0', 'P1'].includes(defect.severity) && !['verified', 'deferred'].includes(defect.status));
    const approvals = snapshot.approvals.filter((approval) => approval.status === 'pending');
    const taskApprovals = runtime.approvals.filter((approval) => approval.status === 'pending');
    return { errors, defects, approvals, taskApprovals, total: errors.length + defects.length + approvals.length + taskApprovals.length };
  }

  function renderStats() {
    const s = snapshot.stats || {};
    const cells = [
      ['错误记录', s.errors || 0, 'errors'], ['已解决', Math.max(0, (s.errors || 0) - (s.openErrors || 0)), 'errors'],
      ['生效规则', s.active || 0, 'rules'], ['待审批', (s.pending || 0) + runtime.approvals.filter((a) => a.status === 'pending').length, 'approvals'],
      ['未关闭缺陷', s.openDefects || 0, 'defects'], ['规则命中', s.hits || 0, 'trace'],
    ];
    $('#ecStats').innerHTML = cells.map(([label, value, target]) => `<button type="button" class="ec-stat ${label === '未关闭缺陷' && value ? 'is-alert' : ''}" data-ec-view="${target}"><b>${esc(value)}</b><span>${esc(label)}</span></button>`).join('');
    const attention = attentionItems();
    const insight = $('#ecInsight');
    if (attention.total) {
      insight.classList.add('is-urgent');
      insight.innerHTML = `<i class="ec-insight-dot"></i><div><b>发现 ${attention.total} 项需要关注</b><span>其中 ${attention.errors.length + attention.defects.length} 项是严重问题，建议优先处理。</span></div><button class="ec-btn" data-ec-view="${attention.approvals.length + attention.taskApprovals.length ? 'approvals' : 'defects'}">查看优先项</button>`;
    } else {
      insight.classList.remove('is-urgent');
      insight.innerHTML = '<i class="ec-insight-dot"></i><div><b>当前没有需要立即处理的问题</b><span>AI 会继续从每次任务中积累经验，并遵守生效规则。</span></div>';
    }
  }

  function renderRecent() {
    const errors = [...snapshot.errors].sort((a, b) => String(b.updatedAt || b.at).localeCompare(String(a.updatedAt || a.at))).slice(0, 5);
    $('#ecRecent').innerHTML = errors.length ? errors.map((error) => rowError(error, true)).join('') : empty('还没有积累工程经验。记录一次错误，系统会开始建立记忆。');
    const rules = snapshot.rules.filter((rule) => rule.state === 'ACTIVE').slice(0, 5);
    $('#ecHomeRules').innerHTML = rules.length ? rules.map((rule) => rowRule(rule, true)).join('') : empty('还没有生效规则。');
    const priority = [...attentionItems().defects.slice(0, 3).map((defect) => rowDefect(defect, true)), ...attentionItems().approvals.slice(0, 2).map((approval) => rowApproval(approval, true))];
    $('#ecPriority').innerHTML = priority.length ? priority.join('') : empty('没有等待处理的严重问题。');
  }

  function errorFiltered() {
    const search = ($('#ecErrorSearch')?.value || '').toLowerCase();
    const severity = $('#ecErrorSeverity')?.value || '';
    const status = $('#ecErrorStatus')?.value || '';
    const source = $('#ecErrorSource')?.value || '';
    const sort = $('#ecErrorSort')?.value || 'newest';
    const rows = snapshot.errors.filter((error) => (!search || JSON.stringify(error).toLowerCase().includes(search)) &&
      (!severity || error.severity === severity) && (!status || error.status === status) && (!source || error.source === source));
    if (sort === 'severity') rows.sort((a, b) => ['Critical', 'High', 'Medium', 'Low'].indexOf(a.severity) - ['Critical', 'High', 'Medium', 'Low'].indexOf(b.severity));
    else if (sort === 'occurrences') rows.sort((a, b) => (b.occurrences || 1) - (a.occurrences || 1));
    else rows.sort((a, b) => String(b.at).localeCompare(String(a.at)));
    return rows;
  }
  function rowError(error, compact = false) {
    return `<button type="button" class="ec-row ${error.severity === 'Critical' ? 'bad' : error.severity === 'High' ? 'warn' : ''}" data-ec-error="${esc(error.errorId)}">
      <div class="ec-row-top"><b>${esc(error.title)}</b>${pillForError(error)}${badge(sourceLabel(error.source))}${badge(statusLabels[error.status] || error.status)}</div>
      <p>${esc(error.description)}</p>
      <div class="ec-meta"><span>${esc(time(error.at))}</span>${error.occurrences > 1 ? `<span>反复 ${esc(error.occurrences)} 次</span>` : ''}${error.category ? `<span>${esc(error.category)}</span>` : ''}${!compact && error.ruleId ? `<span>关联规则</span>` : ''}</div>
    </button>`;
  }
  function renderErrors() {
    const rows = errorFiltered();
    $('#ecErrors').innerHTML = rows.length ? rows.map((error) => rowError(error)).join('') : empty('没有符合筛选条件的错误记录。');
  }

  function ruleFiltered() {
    const search = ($('#ecRuleSearch')?.value || '').toLowerCase();
    const state = $('#ecRuleState')?.value || '';
    return snapshot.rules.filter((rule) => (!search || JSON.stringify(rule).toLowerCase().includes(search)) && (!state || rule.state === state));
  }
  function rowRule(rule, compact = false) {
    const kind = rule.requiresApproval ? 'Manual' : rule.check?.type === 'manual' ? 'Manual' : 'Hard';
    const action = rule.state === 'PENDING_REVIEW' ? `<div class="ec-quick"><button data-ec-rule-approve="${esc(rule.ruleId)}">批准</button><button data-ec-rule-reject="${esc(rule.ruleId)}">拒绝</button></div>` : '';
    return `<div role="button" tabindex="0" class="ec-row ${rule.state === 'ACTIVE' ? 'good' : rule.state === 'PENDING_REVIEW' ? 'warn' : ''}" data-ec-rule="${esc(rule.ruleId)}">
      <div class="ec-rule-row"><div class="ec-row-main"><div class="ec-row-top"><b>${esc(rule.name)}</b>${badge(ruleStateLabel(rule.state), rule.state === 'ACTIVE' ? 'ok' : rule.state === 'PENDING_REVIEW' ? 'high' : '')}${badge(kind)}${badge(rule.level || 'medium', rule.level === 'critical' ? 'critical' : rule.level === 'high' ? 'high' : '')}</div>
      <p>${esc(rule.content)}</p><div class="ec-meta"><span>${esc(sourceLabel(rule.source))}</span><span>v${esc(rule.version)}</span>${!compact ? `<span>${esc((rule.appliesTo || []).join(' / '))}</span>` : ''}</div></div>${action}</div>
    </div>`;
  }
  function renderRules() {
    const rows = ruleFiltered();
    $('#ecRules').innerHTML = rows.length ? rows.map((rule) => rowRule(rule)).join('') : empty('没有符合筛选条件的规则。');
    const conflicts = snapshot.conflicts.filter((conflict) => conflict.status === 'pending');
    $('#ecConflicts').innerHTML = conflicts.length ? `<div class="ec-card" style="margin-top:12px"><header><h3>需要裁决的规则冲突</h3></header>${conflicts.map((conflict) => `<div class="ec-row warn"><div class="ec-row-top"><b>规则冲突</b>${badge('待裁决', 'high')}</div><p>${esc(conflict.reason)}</p><div class="ec-quick"><button data-ec-conflict="${esc(conflict.id)}" data-decision="approve">批准提案</button><button data-ec-conflict="${esc(conflict.id)}" data-decision="reject">拒绝提案</button></div></div>`).join('')}</div>` : '';
  }

  function approvalRows() {
    return [
      ...snapshot.approvals.map((approval) => ({ kind: 'rule', id: approval.approvalId, status: approval.status, risk: approval.risk, reason: approval.reason, at: approval.requestedAt, taskId: approval.taskId, raw: approval })),
      ...runtime.approvals.map((approval) => ({ kind: 'task', id: approval.id, status: approval.status, risk: approval.risk, reason: approval.reason || approval.action, at: approval.requestedAt, taskId: approval.taskId, raw: approval })),
    ].sort((a, b) => String(b.at).localeCompare(String(a.at)));
  }
  function rowApproval(approval, compact = false) {
    const pending = approval.status === 'pending';
    return `<div class="ec-row ${pending ? 'warn' : ''}" data-ec-approval="${esc(approval.id)}" data-kind="${esc(approval.kind)}">
      <div class="ec-row-top"><b>${approval.kind === 'rule' ? '规则审批' : '任务人工审批'} · ${esc(approval.risk || 'medium')}</b>${badge(statusLabels[approval.status] || approval.status, pending ? 'high' : 'ok')}</div>
      <p>${esc(approval.reason || '需要人工判断')}</p>
      <div class="ec-meta">${approval.taskId ? `<span>${esc(taskTitle(approval.taskId))}</span>` : ''}<span>${esc(time(approval.at))}</span></div>
      ${pending && !compact ? `<div class="ec-quick"><button data-ec-approve="${esc(approval.kind)}:${esc(approval.id)}">批准</button><button data-ec-deny="${esc(approval.kind)}:${esc(approval.id)}">拒绝</button></div>` : ''}
    </div>`;
  }
  function renderApprovals() {
    const rows = approvalRows();
    const pending = rows.filter((row) => row.status === 'pending');
    const history = rows.filter((row) => row.status !== 'pending');
    $('#ecApprovals').innerHTML = `<div class="ec-card"><header><h3>等待你的决定</h3>${badge(`${pending.length} 项`, pending.length ? 'high' : 'ok')}</header><div class="ec-list">${pending.length ? pending.map((row) => rowApproval(row)).join('') : empty('当前没有等待人工审批的事项。')}</div></div>
      <div class="ec-card" style="margin-top:12px"><header><h3>审批历史</h3></header><div class="ec-list">${history.length ? history.slice(0, 12).map((row) => rowApproval(row)).join('') : empty('还没有审批记录。')}</div></div>`;
  }

  function defectFiltered() {
    const severity = $('#ecDefectSeverity')?.value || '';
    const status = $('#ecDefectStatus')?.value || '';
    return snapshot.defects.filter((defect) => (!severity || defect.severity === severity) && (!status || defect.status === status));
  }
  function rowDefect(defect, compact = false) {
    const critical = defect.severity === 'P0' || defect.severity === 'P1';
    const pending = !['verified', 'deferred'].includes(defect.status);
    return `<div class="ec-row ${critical && pending ? 'bad' : critical ? 'warn' : ''}" data-ec-defect="${esc(defect.defectId)}">
      <div class="ec-row-top"><b>${esc(defect.title)}</b>${badge(severityLabels[defect.severity] || defect.severity, critical ? 'critical' : '')}${badge(statusLabels[defect.status] || defect.status, defect.status === 'verified' ? 'ok' : '')}${critical && pending ? badge('门禁中', 'high') : ''}</div>
      <p>${esc(defect.description)}</p>
      <div class="ec-meta"><span>负责人 ${esc(defect.owner || '未指定')}</span>${defect.projectId ? `<span>${esc(projectName(defect.projectId))}</span>` : ''}${!compact ? `<span>${esc(time(defect.updatedAt))}</span>` : ''}</div>
      ${critical && pending && !compact ? '<div class="ec-quick"><button data-ec-defect-status="in_progress:' + esc(defect.defectId) + '">开始处理</button><button data-ec-defect-status="resolved:' + esc(defect.defectId) + '">标记修复</button><button data-ec-defect-status="verified:' + esc(defect.defectId) + '">验收通过</button></div>' : ''}
    </div>`;
  }
  function renderDefects() {
    const blocking = snapshot.defects.filter((defect) => ['P0', 'P1'].includes(defect.severity) && !['verified', 'deferred'].includes(defect.status));
    $('#ecDefectGate').className = 'ec-gate' + (blocking.length ? '' : ' ok');
    $('#ecDefectGate').textContent = blocking.length ? `${blocking.length} 项 P0/P1 缺陷尚未验证，新的开发任务会被门禁阻止。` : '没有未验证的 P0/P1 缺陷，新任务可以正常启动。';
    const rows = defectFiltered();
    $('#ecDefects').innerHTML = rows.length ? rows.map((defect) => rowDefect(defect)).join('') : empty('没有符合筛选条件的工程缺陷。');
  }

  function renderTrace() {
    const hits = snapshot.hits || [];
    const reads = snapshot.reads || [];
    $('#ecTraceSummary').innerHTML = `<div class="ec-card"><div class="ec-row-top"><b>规则执行情况</b>${badge(`${reads.length} 次读取`, 'ok')}${badge(`${hits.length} 次命中`, hits.length ? 'high' : 'ok')}${badge(`${hits.filter((hit) => hit.blocked).length} 次阻断`, hits.some((hit) => hit.blocked) ? 'critical' : 'ok')}</div><p style="margin:8px 0 0;color:var(--muted);font-size:11px">AI 开发前读取规则，执行中检查；命中强制规则会阻止任务。</p></div>`;
    const hitRows = hits.map((hit) => `<div class="ec-trace-item"><b>${hit.blocked ? '已阻断' : '已提醒'} · ${esc(hit.reason)}</b><span>${esc(hit.stage)} · ${esc(sourceLabel(hit.provider))} · ${esc(time(hit.at))}</span><br>规则 ${esc(ruleById(hit.ruleId)?.name || hit.ruleId)}${hit.taskId ? ` · 任务 ${esc(taskTitle(hit.taskId))}` : ''}</div>`).join('');
    const readRows = reads.map((read) => `<div class="ec-trace-item"><b>${esc(ruleById(read.ruleId)?.name || read.ruleId)}</b><span>${esc(read.stage)} · v${esc(read.version)} · ${esc(time(read.at))}</span>${read.taskId ? `<br>任务 ${esc(taskTitle(read.taskId))}` : ''}</div>`).join('');
    $('#ecTrace').innerHTML = `<div class="ec-trace-list"><h3>规则命中</h3>${hitRows || empty('暂无规则命中记录。')}</div><div class="ec-trace-list"><h3>规则读取</h3>${readRows || empty('暂无规则读取记录。')}</div>`;
  }

  function renderAll() {
    renderStats();
    renderRecent();
    renderErrors();
    renderRules();
    renderApprovals();
    renderDefects();
    renderTrace();
  }

  function showView(next) {
    if (!['overview', 'errors', 'rules', 'approvals', 'defects', 'trace'].includes(next)) next = 'overview';
    view = next;
    $$('#ecTabs button').forEach((button) => button.classList.toggle('active', button.dataset.ecView === next));
    $$('[data-ec-panel]').forEach((panel) => { panel.hidden = panel.dataset.ecPanel !== next; });
    closeDrawer();
  }

  function openDrawer(title, subtitle, body, actions = '') {
    const drawer = $('#ecDrawer');
    drawer.innerHTML = `<button type="button" class="ec-drawer-close" data-ec-drawer-close aria-label="关闭">×</button><h3>${esc(title)}</h3><p class="ec-drawer-sub">${esc(subtitle)}</p>${actions}${body}`;
    drawer.classList.add('open');
    drawer.setAttribute('aria-hidden', 'false');
    $('#ecDrawerBackdrop').hidden = false;
  }
  function closeDrawer() {
    $('#ecDrawer').classList.remove('open');
    $('#ecDrawer').setAttribute('aria-hidden', 'true');
    $('#ecDrawerBackdrop').hidden = true;
  }
  function detailLink(label, target, id) { return `<button type="button" class="ec-btn" data-ec-link="${esc(target)}" data-id="${esc(id || '')}">${esc(label)}</button>`; }
  function advanced(rows) { return `<details><summary>技术详情</summary><pre>${esc(JSON.stringify(rows, null, 2))}</pre></details>`; }

  function openError(id) {
    const error = snapshot.errors.find((item) => item.errorId === id);
    if (!error) return;
    const actions = `<div class="ec-drawer-actions">${error.ruleId ? detailLink('查看关联规则', 'rules') : ''}${error.taskId ? detailLink('定位开发任务', 'workspace', error.projectId) : ''}</div>`;
    openDrawer(error.title, `${sourceLabel(error.source)} · ${error.severity} · ${statusLabels[error.status] || error.status}`, `
      <h4>发生了什么</h4><p>${esc(error.description)}</p>
      <h4>根本原因</h4><p>${esc(error.rootCause || '尚未分析')}</p>
      <h4>影响范围</h4><p>${esc(error.impact || '尚未评估')}</p>
      <h4>解决方法</h4><p>${esc(error.solution || '尚未形成解决方案')}</p>
      <h4>时间与关联</h4><p>${esc(time(error.at))}${error.occurrences > 1 ? ` · 反复发生 ${error.occurrences} 次` : ''}${error.projectId ? ` · ${esc(projectName(error.projectId))}` : ''}</p>
      ${error.taskId ? `<p>关联任务：${esc(taskTitle(error.taskId))}</p>` : ''}
      ${error.evidence?.length ? `<h4>证据</h4><pre>${esc(error.evidence.map((item) => item.path || item.note || item.log || JSON.stringify(item)).join('\n'))}</pre>` : ''}
      ${advanced(error)}`, actions);
  }
  function openRule(id) {
    const rule = ruleById(id);
    if (!rule) return;
    const actions = `<div class="ec-drawer-actions">${rule.state === 'PENDING_REVIEW' ? `<button class="ec-btn ec-btn-primary" data-ec-rule-approve="${esc(rule.ruleId)}">批准</button><button class="ec-btn" data-ec-rule-reject="${esc(rule.ruleId)}">拒绝</button>` : ''}${rule.state === 'DRAFT' ? `<button class="ec-btn ec-btn-primary" data-ec-rule-review="${esc(rule.ruleId)}">提交审批</button>` : ''}</div>`;
    openDrawer(rule.name, `${sourceLabel(rule.source)} · ${ruleStateLabel(rule.state)} · v${rule.version}`, `
      <h4>规则内容</h4><p>${esc(rule.content)}</p><h4>适用范围</h4><p>${esc((rule.appliesTo || []).join(' / '))}</p>
      <h4>检查方式</h4><p>${esc(rule.check?.type || 'manual')} · ${rule.requiresApproval ? '需要人工审批门' : rule.enforced ? '强制执行' : '仅提示'}</p>
      <h4>版本记录</h4><p>当前 v${rule.version} · 更新于 ${time(rule.updatedAt)}</p>
      ${rule.relatedErrors?.length ? `<h4>关联错误</h4><p>${esc(rule.relatedErrors.join(' / '))}</p>` : ''}
      ${advanced(rule)}`, actions);
  }
  function openApproval(id, kind) {
    const approval = kind === 'task' ? runtime.approvals.find((item) => item.id === id) : snapshot.approvals.find((item) => item.approvalId === id);
    if (!approval) return;
    const pending = approval.status === 'pending';
    openDrawer(kind === 'rule' ? '规则人工审批' : '任务人工审批', `${approval.risk || 'medium'} · ${statusLabels[approval.status] || approval.status}`, `
      <h4>审批原因</h4><p>${esc(approval.reason || approval.action || '需要人工判断')}</p>
      <h4>关联信息</h4><p>${approval.taskId ? `任务：${esc(taskTitle(approval.taskId))}` : '规则级审批'} · ${esc(time(approval.requestedAt))}</p>
      ${approval.note ? `<h4>决定备注</h4><p>${esc(approval.note)}</p>` : ''}${advanced(approval)}`,
      pending ? `<div class="ec-drawer-actions"><button class="ec-btn ec-btn-primary" data-ec-approve="${esc(kind)}:${esc(id)}">批准</button><button class="ec-btn" data-ec-deny="${esc(kind)}:${esc(id)}">拒绝</button></div>` : '');
  }
  function openDefect(id) {
    const defect = snapshot.defects.find((item) => item.defectId === id);
    if (!defect) return;
    const critical = defect.severity === 'P0' || defect.severity === 'P1';
    const actions = `<div class="ec-drawer-actions">${defect.status !== 'verified' ? `<button class="ec-btn" data-ec-defect-status="in_progress:${esc(defect.defectId)}">开始处理</button><button class="ec-btn" data-ec-defect-status="resolved:${esc(defect.defectId)}">标记修复</button><button class="ec-btn ec-btn-primary" data-ec-defect-status="verified:${esc(defect.defectId)}">验收通过</button>` : ''}${defect.taskId ? detailLink('定位关联任务', 'workspace', defect.projectId) : ''}</div>`;
    openDrawer(defect.title, `${severityLabels[defect.severity] || defect.severity} · ${statusLabels[defect.status] || defect.status}`, `
      <h4>问题描述</h4><p>${esc(defect.description)}</p><h4>根本原因</h4><p>${esc(defect.rootCause || '待分析')}</p>
      <h4>修复方案</h4><p>${esc(defect.resolution || '尚未提供')}</p><h4>责任人与所属</h4><p>${esc(defect.owner || '未指定')}${defect.projectId ? ` · ${esc(projectName(defect.projectId))}` : ''}${defect.taskId ? ` · ${esc(taskTitle(defect.taskId))}` : ''}</p>
      ${critical && defect.status !== 'verified' ? `<p class="ec-gate">P0/P1 缺陷在验证前会阻止新任务；验收通过必须基于真实修复。</p>` : ''}
      ${defect.evidence?.length ? `<h4>验证证据</h4><pre>${esc(defect.evidence.map((item) => item.path || item.note || item.log || JSON.stringify(item)).join('\n'))}</pre>` : ''}
      ${advanced(defect)}`, actions);
  }

  async function refresh() {
    $('#ecRefresh').disabled = true;
    try {
      const [rules, state] = await Promise.all([
        request('/api/rules'),
        request('/api/state').catch(() => ({ approvals: [], tasks: [], projects: [] })),
      ]);
      snapshot = { ...snapshot, ...rules };
      runtime = { approvals: state.approvals || [], tasks: state.tasks || [], projects: state.projects || [] };
      renderAll();
    } catch (error) {
      notice(`工程经验中心加载失败：${error.message}`, true);
    } finally { $('#ecRefresh').disabled = false; }
  }

  async function decideRule(id, decision) {
    await request(`/api/rules/rules/${encodeURIComponent(id)}/${decision}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ actor: 'user' }) });
    notice(decision === 'approve' ? '规则已批准并生效' : '规则已拒绝并停用');
    closeDrawer(); await refresh();
  }
  async function decideRuleApproval(id, decision) {
    await request(`/api/rules/approvals/${encodeURIComponent(id)}/${decision}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ actor: 'user', note: decision === 'approve' ? '用户批准' : '用户拒绝' }) });
    notice(decision === 'approve' ? '审批已通过' : '审批已拒绝');
    closeDrawer(); await refresh();
  }
  async function decideTaskApproval(id, decision) {
    await request(`/api/approvals/${encodeURIComponent(id)}/decision`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ approved: decision === 'approve', by: 'engineering-center', reason: decision === 'approve' ? 'engineering center approve' : 'engineering center deny' }) });
    notice(decision === 'approve' ? '任务已批准' : '任务已拒绝');
    closeDrawer(); await refresh();
  }
  async function setDefectStatus(id, status) {
    const defect = snapshot.defects.find((item) => item.defectId === id);
    const resolution = status === 'verified' ? (defect?.resolution || '已修复并通过工程经验中心验收') : undefined;
    await request(`/api/rules/defects/${encodeURIComponent(id)}`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ status, resolution }) });
    notice(`缺陷状态已更新为 ${statusLabels[status] || status}`);
    closeDrawer(); await refresh();
  }
  async function resolveConflict(id, decision) {
    await request(`/api/rules/conflicts/${encodeURIComponent(id)}/resolve`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ decision, actor: 'user', resolution: decision === 'approve' ? '用户批准冲突提案' : '用户拒绝冲突提案' }) });
    notice(decision === 'approve' ? '冲突提案已批准' : '冲突提案已拒绝');
    await refresh();
  }

  function openDialog(id) { const dialog = document.getElementById(id); if (dialog && !dialog.open) dialog.showModal(); }
  function closeDialog(id) { const dialog = document.getElementById(id); if (dialog?.open) dialog.close(); }

  root.addEventListener('click', async (event) => {
    const target = event.target.closest('button') || event.target.closest('[data-ec-defect],[data-ec-approval]');
    if (!target) return;
    if (target.dataset.ecView) { showView(target.dataset.ecView); return; }
    if (target.dataset.ecAction === 'add-error') { openDialog('ecErrorDialog'); return; }
    if (target.dataset.ecAction === 'add-rule') { openDialog('ecRuleDialog'); return; }
    if (target.dataset.ecAction === 'import-errors') { openDialog('ecImportDialog'); return; }
    if (target.dataset.ecAction === 'add-defect') { openDialog('ecDefectDialog'); return; }
    if (target.dataset.ecDrawerClose !== undefined) { closeDrawer(); return; }
    if (target.dataset.ecError) { openError(target.dataset.ecError); return; }
    if (target.dataset.ecRule) { openRule(target.dataset.ecRule); return; }
    if (target.dataset.ecApproval) { openApproval(target.dataset.ecApproval, target.dataset.kind); return; }
    if (target.dataset.ecDefect) { openDefect(target.dataset.ecDefect); return; }
    if (target.dataset.ecRuleApprove) { try { await decideRule(target.dataset.ecRuleApprove, 'approve'); } catch (error) { notice(error.message, true); } return; }
    if (target.dataset.ecRuleReject) { try { await decideRule(target.dataset.ecRuleReject, 'reject'); } catch (error) { notice(error.message, true); } return; }
    if (target.dataset.ecRuleReview) { try { await request(`/api/rules/rules/${encodeURIComponent(target.dataset.ecRuleReview)}/review`, { method: 'POST' }); notice('规则已提交审批'); closeDrawer(); await refresh(); } catch (error) { notice(error.message, true); } return; }
    if (target.dataset.ecApprove || target.dataset.ecDeny) {
      const [kind, id] = (target.dataset.ecApprove || target.dataset.ecDeny).split(':');
      const decision = target.dataset.ecApprove ? 'approve' : 'deny';
      try { if (kind === 'rule') await decideRuleApproval(id, decision); else await decideTaskApproval(id, decision); } catch (error) { notice(error.message, true); }
      return;
    }
    if (target.dataset.ecConflict) { try { await resolveConflict(target.dataset.ecConflict, target.dataset.decision); } catch (error) { notice(error.message, true); } return; }
    if (target.dataset.ecDefectStatus) { const [status, id] = target.dataset.ecDefectStatus.split(':'); try { await setDefectStatus(id, status); } catch (error) { notice(error.message, true); } return; }
    if (target.dataset.ecLink === 'workspace') {
      closeDrawer();
      const project = runtime.projects.find((item) => item.id === target.dataset.id);
      if (project) window.dispatchEvent(new CustomEvent('mdc:open-project', { detail: project }));
      location.hash = 'devopsWorkspace';
      return;
    }
    if (target.dataset.ecLink) { showView(target.dataset.ecLink); return; }
    if (target.dataset.ecClose) { closeDialog(target.dataset.ecClose); }
  });
  $('#ecDrawerBackdrop').addEventListener('click', closeDrawer);
  $('#ecRefresh').addEventListener('click', refresh);
  $('#ecErrorSearch').addEventListener('input', renderErrors);
  $('#ecErrorSeverity').addEventListener('change', renderErrors);
  $('#ecErrorStatus').addEventListener('change', renderErrors);
  $('#ecErrorSource').addEventListener('change', renderErrors);
  $('#ecErrorSort').addEventListener('change', renderErrors);
  $('#ecRuleSearch').addEventListener('input', renderRules);
  $('#ecRuleState').addEventListener('change', renderRules);
  $('#ecDefectSeverity').addEventListener('change', renderDefects);
  $('#ecDefectStatus').addEventListener('change', renderDefects);

  $('#ecErrorForm').addEventListener('submit', async (event) => {
    event.preventDefault();
    try {
      await request('/api/rules/errors', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ title: $('#ecErrorTitle').value.trim(), description: $('#ecErrorDesc').value.trim(), source: $('#ecErrorSourceInput').value, severity: $('#ecErrorSeverityInput').value, category: 'manual', rootCause: $('#ecErrorCause').value.trim(), impact: '记录于工程经验中心', solution: $('#ecErrorSolution').value.trim() }) });
      closeDialog('ecErrorDialog'); event.target.reset(); await refresh(); notice('工程经验已保存');
    } catch (error) { notice(error.message, true); }
  });
  $('#ecRuleForm').addEventListener('submit', async (event) => {
    event.preventDefault();
    try {
      const ai = $('#ecRuleAiProposal').checked;
      const body = { name: $('#ecRuleName').value.trim(), content: $('#ecRuleContent').value.trim(), source: ai ? 'deepseek' : 'user', actor: ai ? 'deepseek' : 'user', level: $('#ecRuleLevel').value, enforced: true, requiresApproval: $('#ecRuleApproval').checked, action: 'block', appliesTo: ['planner', 'worker', 'fixer', 'reviewer', 'integrator'], check: { type: 'manual' } };
      const created = await request('/api/rules/rules', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
      if (ai && created.rule) await request(`/api/rules/rules/${encodeURIComponent(created.rule.ruleId)}/review`, { method: 'POST' });
      closeDialog('ecRuleDialog'); event.target.reset(); await refresh(); notice(ai ? 'AI 规则提案已提交审核' : '用户硬规则已生效');
    } catch (error) { notice(error.message, true); }
  });
  $('#ecImportForm').addEventListener('submit', async (event) => {
    event.preventDefault();
    try {
      const text = $('#ecImportText').value.trim();
      const parsed = JSON.parse(text);
      const errors = Array.isArray(parsed) ? parsed : parsed.errors;
      if (!Array.isArray(errors) || !errors.length) throw new Error('请粘贴 errors 数组');
      await request('/api/rules/import', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ errors, source: 'unknown' }) });
      closeDialog('ecImportDialog'); event.target.reset(); await refresh(); notice(`已导入 ${errors.length} 条历史经验`);
    } catch (error) { notice(error.message, true); }
  });
  $('#ecDefectForm').addEventListener('submit', async (event) => {
    event.preventDefault();
    try {
      await request('/api/rules/defects', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ title: $('#ecDefectTitle').value.trim(), description: $('#ecDefectDesc').value.trim(), severity: $('#ecDefectSeverityInput').value, owner: $('#ecDefectOwner').value.trim() || 'DeepSeek' }) });
      closeDialog('ecDefectDialog'); event.target.reset(); await refresh(); notice('工程缺陷已登记；P0/P1 会触发开发门禁');
    } catch (error) { notice(error.message, true); }
  });

  function applyRoute() {
    const on = location.hash.startsWith('#engineeringCenter');
    document.body.toggleAttribute('data-engineering-page', on);
    if (on) {
      const requested = location.hash.slice(1).split('?')[1];
      if (['errors', 'rules', 'approvals', 'defects', 'trace'].includes(requested)) showView(requested);
    }
  }
  window.addEventListener('hashchange', applyRoute);
  applyRoute();
  showView('overview');
  refresh();
})();
