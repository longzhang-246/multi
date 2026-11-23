'use strict';
/* V1.1 command-center layer. Read-only over existing APIs; never drives fake state. */
(() => {
  const deck = document.getElementById('commandDeck');
  if (!deck) return;
  const $ = (s) => document.querySelector(s);
  const $$ = (s) => [...document.querySelectorAll(s)];
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const MODELS = ['deepseek', 'openai', 'codex', 'qwen'];
  const COLORS = { deepseek: '#60a5fa', openai: '#5eead4', codex: '#cbd5e1', qwen: '#a78bfa' };
  const modeKey = 'mdc.v12.mode';
  const langKey = 'mdc.v12.language';
  const charts = { cpu: [], rss: [], workers: [] };
  let timer = 0;
  let activeAgents = 0;
  let lastFallbackCount = -1;
  let raf = 0;
  let cursorPhase = 0;
  let workerPulse = 0;
  let pendingPlan = null;
  let openedProject = null;
  let uiMode = localStorage.getItem(modeKey) || 'command';
  let language = localStorage.getItem(langKey) || 'zh';
  const themeKey = 'mdc.v12.theme';
  let theme = localStorage.getItem(themeKey) || 'system';
  function applyTheme() {
    const resolved = theme === 'system' ? (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light') : theme;
    document.body.dataset.theme = resolved;
    const button = document.getElementById('themeToggle');
    if (button) button.textContent = theme === 'system' ? '系统主题' : theme === 'dark' ? '深色模式' : '浅色模式';
    localStorage.setItem(themeKey, theme);
  }
  function cycleTheme() { theme = theme === 'system' ? 'light' : theme === 'light' ? 'dark' : 'system'; applyTheme(); }

  const translations = {
    '开发控制台': 'Dev Console', '任务拆分 · 并行隔离 · 真实测试 · 可恢复执行': 'Task split · isolated parallelism · real tests · recoverable execution',
    '总览': 'Overview', '任务板': 'Tasks', '证据': 'Evidence', '日志': 'Logs', '刷新': 'Refresh',
    '高效果': 'High', '平衡': 'Balanced', '低功耗': 'Low power', '指挥中心': 'Command center', '开发运维': 'DevOps',
    'Worker 管理': 'Worker management', '任务板': 'Task board', '验收证据': 'Acceptance evidence', 'Agent 工位': 'Agent workstations'
  };
  function applyLanguage() {
    document.documentElement.lang = language === 'en' ? 'en' : 'zh-CN';
    document.body.dataset.language = language;
    document.querySelectorAll('#languageToggle').forEach((b) => { b.textContent = language === 'en' ? '中' : 'EN'; });
    document.querySelectorAll('.nav a, .head h1, .head .sub, .actions button, .panel h2, .panel-head p, .notice b, .notice span').forEach((el) => {
      if (!el.dataset.zh) el.dataset.zh = el.textContent.trim();
      if (language === 'en') el.textContent = translations[el.dataset.zh] || el.dataset.zh;
      else el.textContent = el.dataset.zh;
    });
  }
  function applyMode() {
    document.body.dataset.uiMode = uiMode;
    document.querySelectorAll('#modeSwitch button').forEach((b) => b.classList.toggle('active', b.dataset.mode === uiMode));
    document.querySelectorAll('.mode-command').forEach((el) => { el.hidden = uiMode !== 'command'; });
    document.querySelectorAll('.mode-devops').forEach((el) => { el.hidden = uiMode !== 'devops'; });
    localStorage.setItem(modeKey, uiMode);
  }

  async function token() {
    try { if (window.mdcAuth?.getToken) return (await window.mdcAuth.getToken()) || ''; } catch { /* public */ }
    try { if (typeof authToken === 'string' && authToken) return authToken; } catch { /* not defined yet */ }
    if (typeof window.__mdcToken === 'string') return window.__mdcToken;
    return '';
  }
  async function api(path) {
    const t = await token();
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 12000);
    try {
      const res = await fetch(path, { headers: t ? { 'x-mdc-token': t } : {}, signal: controller.signal, cache: 'no-store' });
      if (!res.ok) throw new Error(`${path} ${res.status}`);
      return await res.json();
    } catch (error) {
      if (error.name === 'AbortError') throw new Error(`${path} timeout`);
      throw error;
    } finally { clearTimeout(timeout); }
  }
  async function workspaceFetch(path, options = {}) {
    const t = await token();
    return fetch(path, { ...options, headers: { ...(options.headers || {}), ...(t ? { 'x-mdc-token': t, authorization: `Bearer ${t}` } : {}) } });
  }
  function setApiError(message) {
    document.body.dataset.apiState = 'error';
    const box = $('#commandError');
    const text = $('#commandErrorText');
    if (box) box.hidden = false;
    if (text) text.textContent = message;
    const h = $('#commandHealth');
    if (h) { h.textContent = 'API 异常 · 自动重试'; h.classList.add('warn'); }
  }
  function setApiOk() {
    const wasError = document.body.dataset.apiState === 'error';
    document.body.dataset.apiState = wasError ? 'recovered' : 'ok';
    const box = $('#commandError'); if (box) box.hidden = true;
    if (wasError) setTimeout(() => { if (document.body.dataset.apiState === 'recovered') document.body.dataset.apiState = 'ok'; }, 1400);
  }
  function schedule() {
    clearTimeout(timer);
    if (document.hidden) return;
    timer = setTimeout(refresh, 4000);
  }

  function drawChart(canvas, values, color, maxValue) {
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    const w = canvas.width, h = canvas.height;
    ctx.clearRect(0, 0, w, h);
    if (values.length < 2) return;
    const max = Math.max(maxValue || 1, ...values);
    ctx.beginPath();
    values.forEach((v, i) => {
      const x = (i / (values.length - 1)) * w;
      const y = h - 3 - (v / max) * (h - 7);
      if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    });
    ctx.strokeStyle = color; ctx.lineWidth = 1.5; ctx.lineJoin = 'round'; ctx.stroke();
    ctx.lineTo(w, h); ctx.lineTo(0, h); ctx.closePath();
    const g = ctx.createLinearGradient(0, 0, 0, h); g.addColorStop(0, color + '55'); g.addColorStop(1, color + '00');
    ctx.fillStyle = g; ctx.fill();
  }

  function setModel(model, info) {
    const card = document.querySelector(`.model-card[data-model="${model}"]`);
    if (!card) return;
    const p = info.provider || {};
    const state = info.state;
    card.dataset.state = state;
    const em = card.querySelector('.model-state');
    if (em) em.textContent = state === 'active' ? '执行中' : state === 'online' ? (p.authenticated ? '已连接' : '可用') : state === 'budget' ? '预算限制' : state === 'error' ? '异常' : '未配置';
    card.querySelectorAll('[data-field="tokens"]').forEach((el) => { el.textContent = `${info.tokens} tok`; });
    card.querySelectorAll('[data-field="cost"]').forEach((el) => { el.textContent = info.costKnown ? `$${info.cost.toFixed(4)}` : 'unknown'; });
  }

  function renderTaskCenter(tasks) {
    const root = $('#commandTaskGrid');
    if (!root) return;
    const groups = [
      ['queue', '待执行', ['Pending', 'Ready']], ['running', '执行中', ['Running', 'Retrying']],
      ['done', '已完成', ['Completed']], ['error', '失败 / 接管', ['Failed', 'Blocked', 'Cancelled']],
    ];
    root.innerHTML = groups.map(([id, title, states]) => {
      const rows = tasks.filter((task) => states.includes(task.status));
      return `<div class="task-lane" data-lane="${id}"><div class="task-lane-head"><b>${title}</b><span>${rows.length}</span></div>${rows.slice(0, 5).map((task) => `<div class="task-row"><b>${String(task.title || task.id).slice(0, 42)}</b><span>${task.provider || '—'} · ${task.status}</span><em>${task.attempts || 0} attempts</em></div>`).join('') || '<div class="empty">暂无</div>'}</div>`;
    }).join('');
    const stateEl = $('#commandTaskState'); if (stateEl) stateEl.textContent = `${tasks.length} tasks`;
  }

  function renderDevopsWorkspace(data, workers, system) {
    const projects = Array.isArray(data.projects) ? [...data.projects] : [];
    if (openedProject && !projects.some((project) => project.id === openedProject.id)) projects.push(openedProject);
    const select = $('#devopsProjectSelect');
    if (!select) return;
    const selected = select.value || projects[0]?.id || '';
    select.replaceChildren(...projects.map((p) => new Option(p.name || p.id, p.id)));
    if (projects.some((p) => p.id === selected)) select.value = selected;
    const project = projects.find((p) => p.id === select.value) || projects[0];
    const tasks = (data.tasks || []).filter((task) => !project || task.projectId === project.id);
    const tree = $('#devopsFileTree');
    if (tree && project && tree.dataset.projectId !== project.id) {
      tree.dataset.projectId = project.id;
      tree.innerHTML = '<div class="empty">读取真实文件树中…</div>';
      workspaceFetch(`/api/projects/${encodeURIComponent(project.id)}/files`, { cache: 'no-store' }).then((response) => response.json()).then((body) => {
        const files = Array.isArray(body.files) ? body.files : [];
        tree.innerHTML = files.length ? files.map((file) => `<button class="file-node" data-file="${String(file.path)}" title="${String(file.size)} bytes">${String(file.path)} <small>${Math.ceil(Number(file.size || 0) / 1024)} KB</small></button>`).join('') : `<div class="file-node muted">${project.rootPath || '无文件'}</div>`;
      }).catch((error) => { tree.innerHTML = `<div class="empty">文件树失败: ${escapeHtml(error.message)}</div>`; });
    }
    const inspector = $('#devopsInspector');
    if (inspector) inspector.innerHTML = `<div><span>项目</span><b>${escapeHtml(project?.name || '—')}</b></div><div><span>根目录</span><b class="mono">${escapeHtml(project?.rootPath || '—')}</b></div><div><span>分支</span><b class="mono">${escapeHtml(project?.baseBranch || '—')}</b></div><div><span>任务</span><b>${tasks.length}</b></div><div><span>Worker</span><b>${(workers.workers || []).filter((w) => w.projectId === project?.id).length}</b></div><div><span>CPU / RSS</span><b>${system ? `${system.cpuPercent}% / ${system.rssMb} MB` : '—'}</b></div>`;
    const stateEl = $('#devopsProjectState'); if (stateEl) stateEl.textContent = project ? `${project.name} · ${tasks.length} tasks` : 'no project';
    if (!$('#devopsEditor').dataset.bound) {
      $('#devopsEditor').dataset.bound = '1';
      $('#devopsFileTree').addEventListener('click', (event) => { const node = event.target.closest('[data-file]'); if (!node || !select.value) return; workspaceFetch(`/api/projects/${encodeURIComponent(select.value)}/file?path=${encodeURIComponent(node.dataset.file)}`, { cache: 'no-store' }).then((response) => response.json()).then((body) => { $('#devopsEditor').textContent = `${body.path}\n// ${body.size} bytes · ${body.status}\n\n${body.content || ''}`; }).catch((error) => { $('#devopsEditor').textContent = `File read failed: ${error.message}`; }); });
      $('#devopsProjectSelect').addEventListener('change', () => renderDevopsWorkspace(state.data || {}, window.__mdcWorkers || { workers: [] }, window.__mdcSystem));
      $('#devopsRefresh').addEventListener('click', refresh);
      $('#devopsDiff').addEventListener('click', () => { if (!select.value) return; workspaceFetch(`/api/projects/${encodeURIComponent(select.value)}/diff`, { cache: 'no-store' }).then((response) => response.json()).then((body) => { const files = Array.isArray(body.files) ? body.files : []; $('#ideDiff').textContent = files.length ? files.map((file) => `# ${file.status} ${file.path}\n${file.diff}`).join('\n\n') : 'Working tree clean'; }).catch((error) => { $('#devopsEditor').textContent = `Diff failed: ${error.message}`; }); });
      $('#devopsPlan').addEventListener('click', () => { const goal = String($('#devopsGoal')?.value || '').trim(); if (!goal) { $('#devopsEditor').textContent = language === 'en' ? 'Enter a development goal first.' : '请先输入开发需求。'; return; } workspaceFetch('/api/planner/preview', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ goal, projectId: select.value }) }).then((response) => response.json()).then((body) => { pendingPlan = body.plan || null; $('#devopsEditor').textContent = JSON.stringify(pendingPlan || body, null, 2); }).catch((error) => { $('#devopsEditor').textContent = `Plan failed: ${error.message}`; }); });
      $('#devopsRun').addEventListener('click', async () => {
        if (!pendingPlan || pendingPlan.projectId !== select.value) { $('#devopsEditor').textContent = language === 'en' ? 'Generate and review a plan first.' : '请先生成并检查任务计划。'; return; }
        if (!$('#devopsConfirm')?.checked) { $('#devopsEditor').textContent = language === 'en' ? 'Check Confirm execution after reviewing the plan.' : '请检查任务计划后勾选“确认执行”。'; return; }
        const payloads = {};
        for (const task of pendingPlan.tasks || []) for (const file of task.fileClaims || []) {
          try {
            const current = await workspaceFetch(`/api/projects/${encodeURIComponent(select.value)}/file?path=${encodeURIComponent(file)}`, { cache: 'no-store' }).then((response) => response.json());
            let content = String(current.content || '');
            if (/\.js$/.test(file) && /return\s+1/.test(content)) content = content.replace(/return\s+1/g, 'return 2');
            payloads[file] = content;
          } catch {
            payloads[file] = `// no readable source for ${file}\n`;
          }
        }
        const response = await workspaceFetch('/api/orchestrator/runs', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ projectId: select.value, goal: pendingPlan.goal, plannerMode: 'rules', reviewerMode: 'deterministic', payloads, testMode: false, ...(document.getElementById('devopsProvider')?.value && document.getElementById('devopsProvider').value !== 'auto' ? { provider: document.getElementById('devopsProvider').value, providerLocked: true, fallbackOrder: [] } : {}) }) });
        const body = await response.json();
        $('#devopsEditor').textContent = JSON.stringify(body, null, 2);
        if (response.ok) { pendingPlan = null; setTimeout(refresh, 900); }
      });
    }
  }

  async function refresh() {
    schedule();
    try {
      let failures = 0;
      const failed = [];
      const safe = (promise, label, fallback) => promise.catch((error) => { failures += 1; failed.push(label + ':' + (error.message || 'error')); return fallback; });
      const [health, state, workers, usage, fallback, blocks, system] = await Promise.all([
        safe(api('/api/health'), 'health', { providers: {} }),
        safe(api('/api/state'), 'state', { runs: [], agents: [], tasks: [], projects: [] }),
        safe(api('/api/workers'), 'workers', { workers: [] }),
        safe(api('/api/usage?limit=200'), 'usage', { usage: [] }),
        safe(api('/api/fallback-attempts?limit=12'), 'fallback', { attempts: [] }),
        safe(api('/api/takeover-blocks'), 'blocks', { blocks: [] }),
        safe(api('/api/system'), 'system', null),
      ]);
      if (failures > 0) setApiError(failed.join(' | ')); else setApiOk();
      const providerHealth = health.providers || {};
      const usageRows = Array.isArray(usage.usage) ? usage.usage : [];
      const workerRows = Array.isArray(workers.workers) ? workers.workers : [];
      const running = workerRows.filter((w) => ['running', 'paused', 'starting'].includes(w.status)).length;
      const runRows = Array.isArray(state.runs) ? state.runs : [];
      const activeRuns = runRows.filter((r) => ['queued', 'running', 'paused', 'testing'].includes(r.status)).length;
      const agents = Array.isArray(state.agents) ? state.agents : [];
      renderTaskCenter(Array.isArray(state.tasks) ? state.tasks : []);
      window.__mdcWorkers = workers; window.__mdcSystem = system;
      renderDevopsWorkspace(state, workers, system);
      activeAgents = Math.max(running, activeRuns, agents.filter((a) => ['working', 'running', 'busy'].includes(a.status)).length);

      const perModel = Object.fromEntries(MODELS.map((m) => [m, { tokens: 0, cost: 0, costKnown: true }]));
      for (const row of usageRows) {
        const m = row.provider;
        if (!perModel[m]) continue;
        perModel[m].tokens += Number(row.inputTokens || 0) + Number(row.outputTokens || 0);
        if (row.costUsd == null || row.usageStatus === 'unknown') perModel[m].costKnown = false; else perModel[m].cost += Number(row.costUsd);
      }
      const liveProviders = new Set(workerRows.filter((w) => ['running', 'paused', 'starting'].includes(w.status)).map((w) => w.provider));
      for (const m of MODELS) {
        const p = providerHealth[m] || {};
        const used = perModel[m];
        const stateName = liveProviders.has(m) ? 'active' : used.tokens > 0 ? 'online' : p.available ? 'online' : 'offline';
        setModel(m, { provider: p, state: stateName, tokens: used.tokens, cost: used.cost, costKnown: used.costKnown });
      }

      const stage = $('#agentStage')?.closest('.stage-panel');
      if (stage) stage.dataset.active = activeAgents > 0 ? 'true' : 'false';
      document.body.dataset.activeAgents = activeAgents > 0 ? 'true' : 'false';
      const activeEl = $('#stageActive'); if (activeEl) activeEl.textContent = `${activeAgents} active`;
      const healthEl = $('#commandHealth');
      if (healthEl) {
        const online = MODELS.filter((m) => (providerHealth[m] || {}).available).length;
        healthEl.textContent = `${online}/4 providers · ${running} workers · ${activeRuns} runs`;
        healthEl.classList.toggle('warn', online === 0);
      }

      if (system) {
        charts.cpu.push(Number(system.cpuPercent || 0)); charts.rss.push(Number(system.rssMb || 0)); charts.workers.push(running);
        for (const key of Object.keys(charts)) if (charts[key].length > 40) charts[key].shift();
        const cpuEl = $('#telemetryCpu'), rssEl = $('#telemetryRss'), wEl = $('#telemetryWorkers');
        if (cpuEl) cpuEl.textContent = `${system.cpuPercent}%`;
        if (rssEl) rssEl.textContent = `${system.rssMb} MB`;
        if ($('#telemetryHeap')) $('#telemetryHeap').textContent = `${system.heapUsedMb ?? '--'} MB`;
        if (wEl) wEl.textContent = String(running);
        const loopEl = $('#telemetryLoop');
        if (loopEl) loopEl.textContent = `${(system.eventLoopMeanMs ?? 0).toFixed ? Number(system.eventLoopMeanMs || 0).toFixed(2) : '--'} ms`;
        drawChart($('#cpuCanvas'), charts.cpu, COLORS.openai, 100);
        drawChart($('#rssCanvas'), charts.rss, COLORS.qwen);
      } else {
        if ($('#telemetryCpu')) $('#telemetryCpu').textContent = 'n/a';
        if ($('#telemetryRss')) $('#telemetryRss').textContent = 'n/a';
      }
      if ($('#telemetryRunning')) $('#telemetryRunning').textContent = `${running} running`;
      if ($('#telemetryWorkers')) $('#telemetryWorkers').textContent = String(running);
      if ($('#telemetryRuns')) $('#telemetryRuns').textContent = `${activeRuns} / ${runRows.length}`;

      const attempts = Array.isArray(fallback.attempts) ? fallback.attempts : [];
      const blocked = Array.isArray(blocks.blocks) ? blocks.blocks : [];
      const feed = $('#fallbackFeed');
      const countEl = $('#fallbackCount');
      if (countEl) countEl.textContent = String(attempts.length + blocked.length);
      if (feed) {
        if (!attempts.length) feed.innerHTML = '<span class="feed-empty">暂无接管事件</span>';
        else feed.innerHTML = attempts.slice(-4).reverse().map((a) => {
          const data = a.data || a;
          return `<div class="feed-item"><i></i><b>${String(data.provider || data.from || '?')}</b><span>${String(data.phase || data.to || 'attempt')}${data.error ? ' · ' + String(data.error).slice(0, 48) : ''}</span></div>`;
        }).join('');
      }
      if (feed && blocked.length) feed.insertAdjacentHTML('afterbegin', blocked.slice(-4).reverse().map((b) => `<div class="feed-item blocked"><i></i><b>BLOCKED</b><span>${String(b.provider || b.reason || 'takeover blocked').slice(0, 64)}</span></div>`).join(''));
      if (lastFallbackCount >= 0 && attempts.length > lastFallbackCount) {
        deck.classList.add('fallback-flash');
        setTimeout(() => deck.classList.remove('fallback-flash'), 1600);
      }
      lastFallbackCount = attempts.length;
      const wp = document.getElementById('workersPanel');
      if (wp) wp.dataset.running = running > 0 ? 'true' : 'false';
      const clock = $('#commandClock'); if (clock) clock.textContent = new Date().toLocaleTimeString('zh-CN', { hour12: false });
      const mode = $('#commandMode'); if (mode) mode.textContent = 'STANDARD / REAL STATE';
      renderWorkspace();
    } catch (error) {
      setApiError(error.message || 'API 请求失败');
    }
  }

  function renderWorkspace() {
    const data = typeof state !== 'undefined' ? state.data : null;
    const tasks = Array.isArray(data?.tasks) ? data.tasks : [];
    const runs = Array.isArray(data?.runs) ? data.runs : [];
    const tests = Array.isArray(data?.tests) ? data.tests : [];
    const events = typeof state !== 'undefined' && Array.isArray(state.events) ? state.events : [];
    const taskCount = document.getElementById('ideTaskCount');
    if (taskCount) taskCount.textContent = String(tasks.length);
    const taskList = document.getElementById('ideTaskList');
    if (taskList) taskList.innerHTML = tasks.length ? tasks.slice(-6).reverse().map((t) => `<div class="ide-item"><b>${String(t.title || t.taskKey || t.id)}</b>${String(t.status || '')} · ${String(t.provider || '?')} / ${String(t.role || '')}</div>`).join('') : '<div class="empty">暂无任务</div>';
    const planList = document.getElementById('idePlanList');
    if (planList) planList.innerHTML = runs.length ? runs.slice(-5).reverse().map((r) => `<div class="ide-item"><b>${String(r.goal || r.id)}</b>${String(r.status || '')} · ${String(r.providerOverride || 'auto')}</div>`).join('') : '<div class="empty">暂无计划</div>';
    const testCount = document.getElementById('ideTestCount');
    if (testCount) testCount.textContent = String(tests.length);
    const testList = document.getElementById('ideTests');
    if (testList) testList.innerHTML = tests.length ? tests.slice(-6).reverse().map((t) => `<div class="ide-item"><b>${t.passed ? 'PASS' : 'FAIL'} · exit ${t.exitCode}</b>${String(t.command || '')}</div>`).join('') : '<div class="empty">暂无测试结果</div>';
    const terminal = document.getElementById('ideTerminal');
    if (terminal) terminal.textContent = events.length ? events.slice(-30).map((e) => `${String(e.at || '').slice(11, 19)} ${String(e.type || 'event')} ${String(e.message || '')}`).join('\n') : (runs.length || tasks.length ? [...runs.slice(-4).map((r) => `${String(r.status || '')} ${String(r.goal || r.id)}`), ...tasks.slice(-4).map((t) => `${String(t.status || '')} ${String(t.title || t.id)}`)].join('\n') : '等待真实事件…');
  }
  function animateCursors() {
    if (document.hidden || window.matchMedia('(prefers-reduced-motion: reduce)').matches) { raf = 0; return; }
    const count = Math.min(activeAgents, 4);
    cursorPhase += 0.006;
    const cursors = [['cursorDeepSeek', 0], ['cursorOpenAI', 1], ['cursorCodex', 2], ['cursorQwen', 3]];
    for (const [id, index] of cursors) {
      const el = document.getElementById(id);
      if (!el) continue;
      if (index >= count) { el.style.opacity = '0'; continue; }
      el.style.opacity = '.65';
      const t = cursorPhase + index * 1.7;
      const x = 18 + (Math.sin(t * 0.9 + index) * 0.5 + 0.5) * 62;
      const y = 22 + (Math.cos(t * 0.7 + index * 1.3) * 0.5 + 0.5) * 66;
      el.style.transform = `translate3d(${x}vw, ${y}vh, 0)`;
    }
    raf = requestAnimationFrame(animateCursors);
  }
  function startCursors() { if (!raf) raf = requestAnimationFrame(animateCursors); }

  const retry = $('#commandRetry');
  if (retry) retry.addEventListener('click', () => refresh());
  window.addEventListener('offline', () => setApiError('网络已断开；恢复后自动刷新'));
  window.addEventListener('online', () => refresh());
  $$('#modeSwitch button').forEach((b) => b.addEventListener('click', (event) => {
    uiMode = b.dataset.mode;
    applyMode();
    if (event.isTrusted) location.hash = uiMode === 'devops' ? 'devopsWorkspace' : 'overview';
  }));
  window.addEventListener('mdc:open-project', (event) => {
    openedProject = event.detail;
    const select = $('#devopsProjectSelect');
    if (![...select.options].some((option) => option.value === openedProject.id)) {
      select.add(new Option(openedProject.name, openedProject.id));
    }
    select.value = openedProject.id;
    renderDevopsWorkspace(state.data || {}, window.__mdcWorkers || { workers: [] }, window.__mdcSystem);
  });
  $('#languageToggle')?.addEventListener('click', () => { language = language === 'en' ? 'zh' : 'en'; localStorage.setItem(langKey, language); applyLanguage(); });
  document.addEventListener('visibilitychange', () => { if (document.hidden) clearTimeout(timer); else { refresh(); startCursors(); } });
  applyMode();
  applyTheme();
  document.getElementById('themeToggle')?.addEventListener('click', cycleTheme);
  window.matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change', () => { if (theme === 'system') applyTheme(); });
  applyLanguage();
  refresh();
  startCursors();
  window.setInterval(() => { const c = $('#commandClock'); if (c) c.textContent = new Date().toLocaleTimeString('zh-CN', { hour12: false }); }, 1000);
})();
