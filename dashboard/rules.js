'use strict';
/* T004 engineering experience & rules center. Read/write real /api/rules APIs. */
(() => {
  const root = document.getElementById('rulesCenter');
  if (!root || root.hidden) return;
  const $ = (s) => root.querySelector(s);
  let snapshot = { stats: {}, errors: [], rules: [], pending: [], hits: [], reads: [], conflicts: [], approvals: [], defects: [] };
  let search = '';

  async function token() {
    try { if (window.mdcAuth?.getToken) return (await window.mdcAuth.getToken()) || ''; } catch { /* public */ }
    if (typeof window.__mdcToken === 'string') return window.__mdcToken;
    try { if (typeof authToken === 'string') return authToken; } catch { /* not defined */ }
    return '';
  }
  async function request(path, options = {}) {
    const t = await token();
    const res = await fetch(path, {
      ...options,
      cache: 'no-store',
      headers: { ...(options.headers || {}), ...(t ? { 'x-mdc-token': t, authorization: `Bearer ${t}` } : {}) },
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error || `${path} ${res.status}`);
    return body;
  }
  const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  function notice(text, error = false) {
    const el = $('#rulesNotice');
    el.hidden = false;
    el.textContent = text;
    el.style.borderColor = error ? 'rgba(248,113,113,.45)' : 'rgba(94,234,212,.28)';
    el.style.color = error ? '#fca5a5' : '#a7f3d0';
  }
  function match(text) {
    return !search || JSON.stringify(text).toLowerCase().includes(search);
  }

  function renderStats() {
    const s = snapshot.stats || {};
    const cells = [
      ['错误', s.errors || 0], ['未关闭', s.openErrors || 0], ['重复', s.occurrences || 0],
      ['ACTIVE', s.active || 0], ['待审核', s.pending || 0], ['命中', s.hits || 0], ['已阻断', s.blocked || 0], ['缺陷', s.openDefects || 0], ['强制门禁', s.blockingDefects || 0],
    ];
    $('#rulesStats').innerHTML = cells.map(([label, value]) => `<div class="rules-stat"><b>${esc(value)}</b><span>${esc(label)}</span></div>`).join('');
  }

  function renderErrors() {
    const rows = snapshot.errors.filter((e) => match(e));
    $('#rulesErrors').innerHTML = rows.length ? rows.slice(0, 30).map((e) => `
      <div class="rules-item ${e.severity === 'Critical' ? 'critical' : e.severity === 'High' ? 'warn' : ''}">
        <b>${esc(e.title)}</b>
        <span class="rules-pill">${esc(e.severity)}</span><span class="rules-pill">${esc(e.source || 'unknown')}</span>
        <span class="rules-pill">x${esc(e.occurrences)}</span><span class="rules-pill">${esc(e.status)}</span>
        <div>${esc(e.description).slice(0, 180)}</div>
        ${e.ruleId ? `<div>规则：${esc(e.ruleId)}</div>` : ''}
        ${Array.isArray(e.evidence) && e.evidence.length ? `<div>证据：${esc(e.evidence.map((x) => x.path || x.note || x.log || '').filter(Boolean).join(' · ')).slice(0, 140)}</div>` : ''}
      </div>`).join('') : '<div class="empty">暂无错误</div>';
  }

  function renderRules() {
    const rows = snapshot.rules.filter((r) => match(r));
    $('#rulesList').innerHTML = rows.length ? rows.slice(0, 40).map((r) => `
      <div class="rules-item ${r.level === 'critical' ? 'critical' : r.level === 'high' ? 'warn' : ''}">
        <b>${esc(r.name)}</b>
        <span class="rules-pill">${esc(r.state)}</span><span class="rules-pill">${esc(r.level)}</span><span class="rules-pill">v${esc(r.version)}</span>
        <div>${esc(r.content).slice(0, 180)}</div>
        <div>${esc((r.appliesTo || []).join('/'))} · ${esc(r.check?.type || 'manual')} · ${esc(r.source)}</div>
        ${r.state !== 'ACTIVE' ? `<button class="btn tiny ghost" data-approve="${esc(r.ruleId)}">用户批准</button>` : ''}
      </div>`).join('') : '<div class="empty">暂无规则</div>';
    root.querySelectorAll('[data-approve]').forEach((button) => button.addEventListener('click', async () => {
      try { await request(`/api/rules/rules/${encodeURIComponent(button.dataset.approve)}/approve`, { method: 'POST' }); await refresh(); notice('规则已批准为 ACTIVE'); }
      catch (error) { notice(error.message, true); }
    }));
  }

  function renderPending() {
    const rows = snapshot.pending.filter((r) => match(r));
    $('#rulesPending').innerHTML = rows.length ? rows.map((r) => `
      <div class="rules-item critical"><b>${esc(r.name)}</b><span class="rules-pill">${esc(r.source)}</span><span class="rules-pill">${esc(r.level)}</span>
        <div>${esc(r.content).slice(0, 180)}</div>
        <button class="btn tiny primary" data-approve="${esc(r.ruleId)}">审核通过</button>
      </div>`).join('') : '<div class="empty">暂无待审核</div>';
    root.querySelectorAll('#rulesPending [data-approve]').forEach((button) => button.addEventListener('click', async () => {
      try { await request(`/api/rules/rules/${encodeURIComponent(button.dataset.approve)}/approve`, { method: 'POST' }); await refresh(); notice('规则已审核通过'); }
      catch (error) { notice(error.message, true); }
    }));
  }

  function renderApprovals() {
    const rows = (snapshot.approvals || []).filter((a) => a.status === 'pending' && match(a));
    $('#rulesApprovals').innerHTML = rows.length ? rows.slice(0, 10).map((a) => `
      <div class="rules-item critical"><b>人工审批 · ${esc(a.risk)}</b>
        <span class="rules-pill">${esc(a.taskId)}</span>
        <div>${esc(a.reason).slice(0, 220)}</div>
        <button class="btn tiny primary" data-approval="${esc(a.approvalId)}" data-decision="approve">批准继续</button>
        <button class="btn tiny ghost" data-approval="${esc(a.approvalId)}" data-decision="deny">拒绝阻断</button>
      </div>`).join('') : '<div class="empty">暂无待审批</div>';
    root.querySelectorAll('[data-approval]').forEach((button) => button.addEventListener('click', async () => {
      try {
        await request(`/api/rules/approvals/${encodeURIComponent(button.dataset.approval)}/${button.dataset.decision}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ actor: 'user', note: button.dataset.decision === 'approve' ? '用户在规则中心批准' : '用户在规则中心拒绝' }) });
        await refresh(); notice(button.dataset.decision === 'approve' ? '已批准，任务可继续' : '已拒绝，任务将被阻断');
      } catch (error) { notice(error.message, true); }
    }));
  }

  function renderConflicts() {
    const rows = (snapshot.conflicts || []).filter((c) => c.status === 'pending' && match(c));
    $('#rulesConflicts').innerHTML = rows.length ? rows.slice(0, 10).map((c) => `
      <div class="rules-item warn"><b>规则冲突待裁决</b>
        <div>${esc(c.reason)}</div>
        <div>现有：${esc(c.existingRuleId || '-')} · 提案：${esc(c.proposedRuleId || '-')}</div>
        <button class="btn tiny primary" data-conflict="${esc(c.id)}" data-resolution="approve">批准提案</button>
        <button class="btn tiny ghost" data-conflict="${esc(c.id)}" data-resolution="reject">拒绝提案</button>
      </div>`).join('') : '<div class="empty">暂无冲突</div>';
    root.querySelectorAll('[data-conflict]').forEach((button) => button.addEventListener('click', async () => {
      try {
        await request(`/api/rules/conflicts/${encodeURIComponent(button.dataset.conflict)}/resolve`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ decision: button.dataset.resolution, actor: 'user', resolution: button.dataset.resolution === 'approve' ? '用户批准冲突提案' : '用户拒绝冲突提案' }) });
        await refresh(); notice(button.dataset.resolution === 'approve' ? '冲突已裁决：批准' : '冲突已裁决：拒绝');
      } catch (error) { notice(error.message, true); }
    }));
  }

  function renderDefects() {
    const rows = (snapshot.defects || []).filter((d) => match(d));
    $('#rulesDefects').innerHTML = rows.length ? rows.slice(0, 15).map((d) => `
      <div class="rules-item ${d.severity === 'P0' || d.severity === 'P1' ? 'critical' : d.severity === 'P2' ? 'warn' : ''}">
        <b>${esc(d.severity)} · ${esc(d.title)}</b>
        <span class="rules-pill">${esc(d.status)}</span><span class="rules-pill">${esc(d.owner)}</span>
        <div>${esc(d.description).slice(0, 180)}</div>
        ${d.status !== 'verified' ? `<button class="btn tiny ghost" data-defect="${esc(d.defectId)}" data-status="in_progress">处理中</button><button class="btn tiny ghost" data-defect="${esc(d.defectId)}" data-status="resolved">已修复</button><button class="btn tiny primary" data-defect="${esc(d.defectId)}" data-status="verified">验收通过</button>` : '<div>已验证关闭</div>'}
      </div>`).join('') : '<div class="empty">暂无缺陷</div>';
    root.querySelectorAll('[data-defect]').forEach((button) => button.addEventListener('click', async () => {
      try {
        await request(`/api/rules/defects/${encodeURIComponent(button.dataset.defect)}`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ status: button.dataset.status, resolution: button.dataset.status === 'verified' ? '用户验收通过' : undefined }) });
        await refresh(); notice(`缺陷状态：${button.dataset.status}`);
      } catch (error) { notice(error.message, true); }
    }));
  }

  function renderHits() {
    const rows = snapshot.hits.filter((h) => match(h));
    $('#rulesHits').innerHTML = rows.length ? rows.slice(0, 30).map((h) => `
      <div class="rules-item ${h.blocked ? 'critical' : ''}">
        <b>${h.blocked ? 'BLOCKED' : 'WARN'} · ${esc(h.stage)}</b>
        <span class="rules-pill">${esc(h.provider || 'unknown')}</span><span class="rules-pill">${esc(String(h.at || '').slice(11, 19))}</span>
        <div>${esc(h.reason)}</div><div>规则：${esc(h.ruleId)}</div>
      </div>`).join('') : '<div class="empty">暂无命中</div>';
  }

  function renderAll() {
    renderStats(); renderErrors(); renderRules(); renderPending(); renderApprovals(); renderConflicts(); renderDefects(); renderHits();
  }

  async function refresh() {
    try {
      snapshot = await request('/api/rules');
      renderAll();
    } catch (error) { notice(`规则中心加载失败：${error.message}`, true); }
  }

  $('#rulesSearch').addEventListener('input', (event) => { search = String(event.target.value || '').trim().toLowerCase(); renderAll(); });
  $('#rulesRefresh').addEventListener('click', refresh);
  $('#rulesErrorForm').addEventListener('submit', async (event) => {
    event.preventDefault();
    try {
      await request('/api/rules/errors', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ title: $('#rulesErrorTitle').value.trim(), description: $('#rulesErrorDesc').value.trim(), source: $('#rulesErrorSource').value, severity: $('#rulesErrorSeverity').value, category: 'manual' }) });
      event.target.reset(); await refresh(); notice('错误记录已保存');
    } catch (error) { notice(error.message, true); }
  });
  $('#rulesCreateForm').addEventListener('submit', async (event) => {
    event.preventDefault();
    try {
      await request('/api/rules/rules', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: $('#rulesCreateName').value.trim(), content: $('#rulesCreateContent').value.trim(), actor: 'user', source: 'user', level: 'high', enforced: true, requiresApproval: $('#rulesCreateApproval').checked, action: 'block', appliesTo: ['planner', 'worker', 'fixer', 'reviewer', 'integrator'], check: { type: 'manual' } }) });
      event.target.reset(); await refresh(); notice('用户硬规则已创建为 ACTIVE');
    } catch (error) { notice(error.message, true); }
  });
  $('#rulesDefectForm').addEventListener('submit', async (event) => {
    event.preventDefault();
    try {
      await request('/api/rules/defects', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ title: $('#rulesDefectTitle').value.trim(), description: $('#rulesDefectDesc').value.trim(), severity: $('#rulesDefectSeverity').value, owner: 'DeepSeek' }) });
      event.target.reset(); await refresh(); notice('工程缺陷已登记；P0/P1 将阻止新 Run');
    } catch (error) { notice(error.message, true); }
  });
  $('#rulesImportForm').addEventListener('submit', async (event) => {
    event.preventDefault();
    try {
      const parsed = JSON.parse($('#rulesImportText').value);
      const errors = Array.isArray(parsed) ? parsed : parsed.errors;
      await request('/api/rules/import', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ errors, source: 'unknown' }) });
      event.target.reset(); await refresh(); notice(`已导入 ${errors.length} 条错误记录`);
    } catch (error) { notice(`导入失败：${error.message}`, true); }
  });
  refresh();
})();
