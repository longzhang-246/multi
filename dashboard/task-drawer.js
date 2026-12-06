/* Task detail drawer for the redesigned task center. */
(() => {
  'use strict';
  const dialog = document.querySelector('#taskDrawer');
  if (!dialog) return;
  const body = dialog.querySelector('#taskDrawerBody');
  const title = dialog.querySelector('#taskDrawerTitle');
  const sub = dialog.querySelector('#taskDrawerSub');
  const esc = window.mdcEscape || ((value) => String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])));
  const time = window.mdcTime || (() => '—');

  async function open(taskId) {
    dialog.showModal();
    body.innerHTML = '<div class="ui-loading">读取任务详情…</div>';
    try {
      const payload = await window.mdcApi('/api/tasks/' + encodeURIComponent(taskId));
      const task = payload.task || payload;
      const tests = payload.tests || payload.testResults || task.tests || [];
      const reviews = payload.reviews || task.reviews || [];
      const evidence = payload.evidence || task.reviewEvidence || task.evidence || null;
      title.textContent = task.title || task.id;
      sub.textContent = [task.role, task.provider, task.model].filter(Boolean).join(' · ');
      body.innerHTML = `
        <div class="ui-row" style="margin-bottom:14px">${window.mdcStatusBadge?.(task.status) || ''}<span class="ui-badge">${esc(task.id)}</span>${task.testRequired ? '<span class="ui-badge warn">需要验收测试</span>' : ''}</div>
        <section class="ui-drawer-section"><h3>执行信息</h3><dl class="ui-kv"><dt>角色</dt><dd>${esc(task.role || '—')}</dd><dt>Provider</dt><dd>${esc(task.provider || '—')}</dd><dt>模型</dt><dd>${esc(task.model || '—')}</dd><dt>尝试次数</dt><dd>${esc(task.attempts ?? '—')} / ${esc(task.maxAttempts ?? '—')}</dd><dt>更新时间</dt><dd>${esc(time(task.updatedAt || task.createdAt))}</dd><dt>失败 / 阻塞</dt><dd>${esc(task.error || task.blockedReason || task.reason || '无')}</dd></dl></section>
        <section class="ui-drawer-section"><h3>交付声明</h3><div class="ui-mono">${esc((task.fileClaims || []).join('\n') || '没有文件声明')}</div><div style="font-size:11px;color:var(--ui-muted);margin-top:8px">${esc(task.acceptance || '没有验收命令')}</div></section>
        <section class="ui-drawer-section"><h3>测试记录（${tests.length}）</h3>${tests.length ? `<div class="ui-table-wrap"><table class="ui-table"><thead><tr><th>命令</th><th>退出码</th><th>结果</th></tr></thead><tbody>${tests.map((test) => `<tr><td class="ui-mono">${esc(test.command || test.name || '—')}</td><td>${esc(test.exitCode ?? '—')}</td><td>${test.passed ? '<span class="ui-badge good">PASS</span>' : '<span class="ui-badge bad">FAIL</span>'}</td></tr>`).join('')}</tbody></table></div>` : '<div class="ui-empty">没有测试记录；不伪造 PASS。</div>'}</section>
        <section class="ui-drawer-section"><h3>审查记录（${reviews.length}）</h3>${reviews.length ? `<div class="ui-log">${esc(JSON.stringify(reviews, null, 2))}</div>` : '<div class="ui-empty">没有审查记录。</div>'}</section>
        <section class="ui-drawer-section"><h3>结构化证据</h3>${evidence ? `<div class="ui-log">${esc(JSON.stringify(evidence, null, 2))}</div>` : '<div class="ui-empty">没有证据；不能显示通过。</div>'}</section>`;
    } catch (error) {
      body.innerHTML = `<div class="ui-error">读取失败：${esc(error.message)}</div>`;
    }
  }

  document.addEventListener('click', (event) => {
    const row = event.target.closest?.('tr[data-task]');
    if (!row) return;
    open(row.dataset.task);
  });
  dialog.querySelector('#taskDrawerClose')?.addEventListener('click', () => dialog.close());
  dialog.addEventListener('click', (event) => { if (event.target === dialog) dialog.close(); });
})();
