/* Member detail drawer for the AI team center. */
(() => {
  'use strict';
  const dialog = document.querySelector('#teamDrawer');
  if (!dialog) return;
  const body = dialog.querySelector('#teamDrawerBody');
  const title = dialog.querySelector('#teamDrawerTitle');
  const sub = dialog.querySelector('#teamDrawerSub');
  const esc = window.mdcEscape || ((value) => String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])));
  const time = window.mdcTime || (() => '—');

  function radar(dimensions) {
    const values = Object.values(dimensions || {}).map((value) => Math.max(0, Math.min(100, Number(value) || 0)));
    if (values.length < 3) return '<div class="ui-empty">暂无足够考试维度。</div>';
    const center = 50; const radius = 38; const step = (Math.PI * 2) / values.length;
    const points = values.map((value, index) => { const angle = -Math.PI / 2 + index * step; const r = radius * (value / 100); return [center + Math.cos(angle) * r, center + Math.sin(angle) * r]; });
    const axes = values.map((_, index) => { const angle = -Math.PI / 2 + index * step; return `<line x1="50" y1="50" x2="${center + Math.cos(angle) * radius}" y2="${center + Math.sin(angle) * radius}"/>`; }).join('');
    return `<div class="team-radar" style="margin:0"><svg viewBox="0 0 100 100" aria-label="能力雷达图"><circle cx="50" cy="50" r="38"/><circle cx="50" cy="50" r="25"/>${axes}<polygon points="${points.map((p) => p.join(',')).join(' ')}"/></svg><small>真实考试维度</small></div>`;
  }

  async function open(agentId) {
    dialog.showModal();
    body.innerHTML = '<div class="ui-loading">读取成员配置与考试记录…</div>';
    try {
      const [settings, exams] = await Promise.all([window.mdcApi('/api/settings'), window.mdcApi('/api/exams').catch(() => ({ units: [] }))]);
      const agent = (settings.agents || []).find((item) => item.id === agentId);
      if (!agent) throw new Error('成员不存在或已被删除');
      const provider = (settings.providers || []).find((item) => item.id === agent.providerId);
      const units = (exams.units || []).filter((unit) => unit.providerId === agent.providerId);
      const latest = units.slice().sort((a, b) => String(b.completedAt || '').localeCompare(String(a.completedAt || '')))[0];
      title.textContent = agent.name;
      sub.textContent = [agent.role, provider?.name, agent.modelId].filter(Boolean).join(' · ');
      body.innerHTML = `
        <div class="ui-row" style="margin-bottom:14px">${latest ? window.mdcStatusBadge(latest.status) : '<span class="ui-badge">尚未考试</span>'}<span class="ui-badge">${esc(agent.lifecycle || '成员')}</span></div>
        <section class="ui-drawer-section"><h3>能力雷达</h3>${radar(latest?.dimensions)}</section>
        <section class="ui-drawer-section"><h3>配置</h3><dl class="ui-kv"><dt>Provider</dt><dd>${esc(provider?.name || '未绑定')}</dd><dt>模型</dt><dd>${esc(agent.modelId || '—')}</dd><dt>岗位</dt><dd>${esc(agent.role || '—')}</dd><dt>预算</dt><dd>${agent.budgetUsd === undefined ? '未设置' : '$' + esc(agent.budgetUsd)}</dd><dt>权限</dt><dd>${esc((agent.permissions || agent.capabilities || []).join(' / ') || '未配置')}</dd></dl></section>
        <section class="ui-drawer-section"><h3>考试记录（${units.length}）</h3>${units.length ? `<div class="ui-table-wrap"><table class="ui-table"><thead><tr><th>模型</th><th>状态</th><th>分数</th><th>时间</th></tr></thead><tbody>${units.map((unit) => `<tr><td>${esc(unit.modelId || '—')}</td><td>${window.mdcStatusBadge(unit.status)}</td><td>${unit.score ?? '—'}</td><td>${esc(time(unit.completedAt))}</td></tr>`).join('')}</tbody></table></div>` : '<div class="ui-empty">该 Provider 还没有考试记录。</div>'}</section>
        <section class="ui-drawer-section"><h3>能力限制</h3><div class="ui-empty">能力限制与岗位任命以考试中心和设置为准；本页不修改权限。</div></section>`;
    } catch (error) {
      body.innerHTML = `<div class="ui-error">读取失败：${esc(error.message)}</div>`;
    }
  }

  document.addEventListener('click', (event) => {
    const card = event.target.closest?.('[data-agent]');
    if (!card) return;
    open(card.dataset.agent);
  });
  dialog.querySelector('#teamDrawerClose')?.addEventListener('click', () => dialog.close());
  dialog.addEventListener('click', (event) => { if (event.target === dialog) dialog.close(); });
})();
