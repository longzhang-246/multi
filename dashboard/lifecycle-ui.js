(() => {
  'use strict';

  const SECTIONS = [
    ['architecture', '系统架构', '技术选型、模块边界、数据流、部署方式'],
    ['data', '数据设计', '数据模型、约束、迁移、持久化'],
    ['interfaces', '接口契约', '输入输出、错误码、版本与兼容性'],
    ['exceptions', '异常处理', '超时、失败、重试、恢复与告警'],
    ['security', '安全设计', '权限、数据、密钥与审计'],
    ['ui_design', 'UI 设计', '页面、按钮、状态、布局'],
    ['prototype', '交互原型', '可操作预览，明确模拟与真实功能'],
    ['business_flow', '业务流程', '正常及异常路径'],
    ['test_plan', '测试方案', '用例、环境、预期结果与命令'],
    ['acceptance_map', '验收映射', '需求 ID → 任务 → 测试 → 验收证据'],
  ];

  let dialog;
  let baselineId = '';
  let projectId = '';

  async function token() {
    try { return (await window.mdcAuth?.getToken?.()) || ''; } catch { return ''; }
  }

  async function request(path, options = {}) {
    const headers = { ...(options.headers || {}) };
    const value = await token();
    if (value) headers['x-mdc-token'] = value;
    if (options.body && !headers['content-type']) headers['content-type'] = 'application/json';
    const response = await fetch(path, { ...options, headers, cache: 'no-store' });
    const text = await response.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch { data = { raw: text }; }
    if (!response.ok) throw new Error(data?.error || `HTTP ${response.status}`);
    return data;
  }

  function groupGoal(group) {
    return String(
      group?.activePlan?.goal
      || group?.pendingPlan?.goal
      || group?.taskGoal
      || [...(group?.messages || [])].reverse().find((message) => message.kind === 'user')?.text
      || '',
    ).trim();
  }

  function sectionValue(snapshot, key) {
    const latest = (snapshot?.designSubmissions || []).at(-1);
    return String(latest?.sections?.[key] || '').trim();
  }

  async function open() {
    const group = window.__chatBridge?.groups?.find((item) => item.id === window.__chatBridge?.activeId);
    if (!group?.projectId) {
      window.__chatBridge?.toast?.('请先选择一个项目群');
      return;
    }
    projectId = group.projectId;
    const goal = groupGoal(group);
    const snapshot = await request(`/api/lifecycle/${encodeURIComponent(projectId)}`);
    const latest = (snapshot.baselines || []).at(-1);
    baselineId = latest?.baselineId || '';
    dialog.querySelector('#lifecycleGoal').value = goal;
    dialog.querySelector('#lifecycleVersion').textContent = latest
      ? `当前基线 v${latest.version} · ${latest.baselineId}`
      : '尚未冻结基线；提交时会按当前目标建立预检基线';
    for (const [key] of SECTIONS) {
      const field = dialog.querySelector(`[data-section="${key}"]`);
      if (field) field.value = sectionValue(snapshot, key);
    }
    dialog.querySelector('#lifecycleStatus').textContent = '';
    dialog.showModal();
  }

  async function submit() {
    const goal = dialog.querySelector('#lifecycleGoal').value.trim();
    if (!goal) {
      dialog.querySelector('#lifecycleStatus').textContent = '缺少项目目标，不能建立设计基线';
      return;
    }
    const sections = {};
    for (const [key] of SECTIONS) {
      const value = dialog.querySelector(`[data-section="${key}"]`)?.value.trim();
      if (value) sections[key] = value;
    }
    if (!Object.keys(sections).length) {
      dialog.querySelector('#lifecycleStatus').textContent = '至少填写一项设计资料';
      return;
    }
    const button = dialog.querySelector('#lifecycleSubmit');
    button.disabled = true;
    button.textContent = '提交中…';
    try {
      const result = await request(`/api/lifecycle/${encodeURIComponent(projectId)}/design`, {
        method: 'POST',
        body: JSON.stringify({ goal, baselineId, sections }),
      });
      dialog.querySelector('#lifecycleStatus').textContent = `已提交 · ${result.submission.baselineId}`;
      window.__chatBridge?.toast?.('设计资料已提交，启动任务时将按同一基线校验');
      setTimeout(() => dialog.close(), 900);
    } catch (error) {
      dialog.querySelector('#lifecycleStatus').textContent = error.message || String(error);
    } finally {
      button.disabled = false;
      button.textContent = '提交设计资料';
    }
  }

  function createDialog() {
    dialog = document.createElement('dialog');
    dialog.id = 'lifecycleDialog';
    dialog.innerHTML = `
      <div class="dialog" style="width:min(760px,calc(100vw - 28px));max-height:90vh;overflow:auto">
        <div class="dialog-head"><div><h2>设计资料 · 工程准入</h2><p id="lifecycleVersion">读取基线中…</p></div><button type="button" class="x" data-close aria-label="关闭">×</button></div>
        <div style="padding:14px 18px 18px;display:grid;gap:10px">
          <label style="display:grid;gap:5px;font-size:11px;color:#4b5d70">项目目标<input id="lifecycleGoal" style="height:34px;border:1px solid #cbd7e6;border-radius:8px;padding:0 9px"></label>
          ${SECTIONS.map(([key, label, hint]) => `<label style="display:grid;gap:5px;font-size:11px;color:#4b5d70">${label}<small style="color:#8a9bad;font-weight:400">${hint}</small><textarea data-section="${key}" rows="3" style="border:1px solid #cbd7e6;border-radius:8px;padding:8px;font:inherit;font-size:12px;resize:vertical"></textarea></label>`).join('')}
          <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap"><button class="btn primary" type="button" id="lifecycleSubmit">提交设计资料</button><span id="lifecycleStatus" role="status" style="font-size:11px;color:#6b7f95"></span></div>
          <p style="margin:0;color:#8a9bad;font-size:10px;line-height:1.7">设计资料绑定冻结需求基线；L3 以上缺少架构、数据、接口、异常、安全、测试、验收映射时，Run 会被设计门禁阻断。</p>
        </div>
      </div>`;
    document.body.appendChild(dialog);
    dialog.querySelector('[data-close]').addEventListener('click', () => dialog.close());
    dialog.querySelector('#lifecycleSubmit').addEventListener('click', () => void submit());

    const changeButton = document.createElement('button');
    changeButton.type = 'button';
    changeButton.className = 'btn';
    changeButton.textContent = '需求变更 / 审批';
    changeButton.style.cssText = 'margin-left:8px';
    changeButton.addEventListener('click', async () => {
      const status = dialog.querySelector('#lifecycleStatus');
      try {
        const snapshot = await request(`/api/lifecycle/${encodeURIComponent(projectId)}`);
        const pending = (snapshot.changeRequests || []).find((item) => item.status === 'PENDING');
        if (pending && confirm(`批准变更：${pending.requestedGoal}？\n取消则拒绝该变更。`)) {
          const result = await request(`/api/lifecycle/${encodeURIComponent(projectId)}/change-requests/${encodeURIComponent(pending.requestId)}/approve`, { method: 'POST', body: '{}' });
          status.textContent = `变更已批准，新基线 v${result.baseline?.version || '?'}`;
          return;
        }
        if (pending) {
          await request(`/api/lifecycle/${encodeURIComponent(projectId)}/change-requests/${encodeURIComponent(pending.requestId)}/reject`, { method: 'POST', body: '{}' });
          status.textContent = '变更已拒绝，原基线不变';
          return;
        }
        const goal = prompt('变更后的需求（必须与当前冻结需求不同）');
        if (!goal || !goal.trim()) return;
        const reason = prompt('变更原因与影响范围') || '';
        await request(`/api/lifecycle/${encodeURIComponent(projectId)}/change-requests`, { method: 'POST', body: JSON.stringify({ goal: goal.trim(), reason, baselineId }) });
        status.textContent = '变更申请已登记，等待 BOSS 审批';
      } catch (error) {
        status.textContent = error.message || String(error);
      }
    });
    dialog.querySelector('#lifecycleSubmit').parentElement.appendChild(changeButton);

    const confirmButton = document.createElement('button');
    confirmButton.type = 'button';
    confirmButton.id = 'lifecycleConfirm';
    confirmButton.className = 'btn';
    confirmButton.textContent = '确认需求基线';
    confirmButton.style.cssText = 'margin-left:8px';
    confirmButton.addEventListener('click', async () => {
      const status = dialog.querySelector('#lifecycleStatus');
      if (!baselineId) { status.textContent = '尚无冻结基线，先提交设计或启动一次预检'; return; }
      try {
        const result = await request(`/api/lifecycle/${encodeURIComponent(projectId)}/baselines/${encodeURIComponent(baselineId)}/confirm`, { method: 'POST', body: '{}' });
        status.textContent = `基线已由 ${result.baseline.confirmedBy} 确认`;
      } catch (error) { status.textContent = error.message || String(error); }
    });
    dialog.querySelector('#lifecycleSubmit').parentElement.appendChild(confirmButton);
  }

  function createButton() {
    const actions = document.querySelector('.head-actions');
    if (!actions || document.querySelector('#lifecycleBtn')) return;
    const button = document.createElement('button');
    button.className = 'icon-btn';
    button.id = 'lifecycleBtn';
    button.type = 'button';
    button.title = '提交项目设计资料，满足 L3 设计完整性门禁';
    button.textContent = '设计';
    button.style.cssText = 'width:auto;padding:0 8px;font-size:10px;color:#2f6f8f;font-weight:750';
    const brain = document.querySelector('#brainSwitch');
    actions.insertBefore(button, brain || null);
    button.addEventListener('click', () => void open().catch((error) => window.__chatBridge?.toast?.(error.message || String(error))));
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => { createButton(); createDialog(); }, { once: true });
  } else {
    createButton();
    createDialog();
  }
})();
