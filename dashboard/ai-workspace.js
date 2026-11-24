'use strict';

(() => {
  const $ = (id) => document.getElementById(id);
  const panel = $('aiWorkspace');
  const projectSelect = $('wsProject');
  const runSelect = $('wsRun');
  const scopeSelect = $('wsFileScope');
  const text = escapeHtml;
  const roles = [
    ['planner', '需求与计划'], ['worker', '开发'], ['reviewer', '审查'],
    ['fixer', '修复'], ['rereview', '复审'], ['integrator', '集成与交付'],
  ];
  const labels = {
    waiting: '等待', running: '进行中', completed: '已完成', failed: '未通过',
    interrupted: '已中断', paused: '已暂停', cancelled: '已取消', unused: '暂无记录',
    queued: '排队中', timed_out: '已超时', blocked: '受阻',
  };
  const terminal = new Set(['completed', 'failed', 'cancelled', 'timed_out', 'blocked', 'interrupted']);
  const projectCache = new Map();
  let snapshot;
  let projectId = '';
  let runId = '';
  let selectedFile = '';
  let assetState;
  let previewVersion = 0;
  let selectionVersion = 0;
  let refreshTimer;
  let runRequest = 0;
  let assetRequest = 0;
  let controlBusy = false;
  let lastAssetKey = '';

  const badge = (state) => `<span class="ws-status" data-state="${text(state)}">${labels[state] || '暂无记录'}</span>`;
  const localTime = (at) => at ? new Date(at).toLocaleString('zh-CN') : '暂无时间';
  const action = (type, title, id = '') => `<button type="button" data-ws="${type}" data-id="${text(id)}">${title}</button>`;
  const workspaceVisible = () => document.body.dataset.uiMode === 'devops' &&
    !document.body.dataset.management && !['#rulesCenter', '#evidence'].includes(location.hash);

  async function request(route, options = {}) {
    const response = await authFetch('/api/' + route, { signal: AbortSignal.timeout(10000), cache: 'no-store', ...options });
    const body = await response.json();
    if (!response.ok) throw new Error(body.error || `请求失败（${response.status}）`);
    return body;
  }

  function message(value, error = false) {
    $('wsMessage').textContent = value;
    $('wsMessage').toggleAttribute('data-error', error);
  }

  function options(element, items, placeholder, value) {
    element.replaceChildren(new Option(placeholder, ''), ...items.map((item) => {
      const option = new Option(item.title, item.id);
      option.dataset.i18nRaw = '';
      return option;
    }));
    element.value = value || '';
  }

  function stageStatus(event) {
    return { started: 'running', completed: 'completed', failed: 'failed' }[event?.status] || 'unused';
  }

  function stageEvent(run, ...stages) {
    return run.events.filter((event) => stages.includes(event.stage)).at(-1);
  }

  function taskState(task, data) {
    const latest = data.attempts.filter((attempt) => attempt.taskId === task.id).at(-1);
    const worker = latest && data.workers.find((item) => item.runId === latest.id);
    if (data.approvals.some((approval) => approval.taskId === task.id && approval.status === 'pending')) return 'waiting';
    if (worker && ['abnormal_exit', 'crashed'].includes(worker.status)) return 'interrupted';
    if (worker?.status === 'paused') return 'paused';
    switch (task.status) {
      case 'Completed': return 'completed';
      case 'Failed': return 'failed';
      case 'Blocked': return 'blocked';
      case 'Cancelled': return 'cancelled';
      case 'Running':
        if (data.run.status === 'interrupted') return 'interrupted';
        if (worker?.status === 'running' || (!worker && ['running', 'testing', 'reviewing'].includes(latest?.status)) ||
            (task.role === 'integrator' && data.run.status === 'running')) return 'running';
        return 'waiting';
      default: return 'waiting';
    }
  }

  function renderCanvas(data) {
    const { run, tasks, reviews } = data;
    const names = new Map(data.agents.map((agent) => [agent.id, agent.name]));
    const taskNames = new Map(tasks.map((task) => [task.id, task.title]));
    const nodes = new Map(roles.map(([key]) => [key, []]));
    const transfers = [];
    const transfer = (at, label) => transfers.push({ at, label });
    const planner = stageEvent(run, 'planner');
    if (planner) {
      const agent = names.get(planner.data?.agentId);
      const plannerState = stageStatus(planner);
      nodes.get('planner').push({ name: agent || 'Planner', title: '生成开发计划', state: plannerState === 'running' && terminal.has(run.status) ? 'interrupted' : plannerState });
    }
    for (const task of tasks) {
      const latest = data.attempts.filter((attempt) => attempt.taskId === task.id).at(-1);
      const current = data.agents.find((agent) => agent.currentTaskId === task.id);
      const name = names.get(latest?.agentId) || current?.name || (task.role === 'worker' ? 'Developer' : task.role === 'fixer' ? 'Fixer' : 'Integrator');
      const state = taskState(task, data);
      nodes.get(task.role)?.push({ name, title: task.title, state, files: task.fileClaims, id: task.id });
      if (task.parentTaskId && taskNames.has(task.parentTaskId)) transfer(task.createdAt, `${taskNames.get(task.parentTaskId)} → ${task.title}`);
      if (task.role === 'integrator') {
        const parents = task.dependsOn.map((id) => taskNames.get(id)).filter(Boolean);
        if (parents.length) transfer(task.createdAt, `${parents.join('、')} → ${task.title}`);
      }
      if (task.role === 'worker' && !task.parentTaskId && planner?.status === 'completed') transfer(task.createdAt, `开发计划 → ${task.title}`);
    }
    for (const review of reviews) {
      const task = tasks.find((item) => item.id === review.taskId);
      const name = names.get(review.reviewerAgentId) || review.reviewerProvider || 'Reviewer';
      const key = task?.role === 'fixer' || review.final ? 'rereview' : 'reviewer';
      nodes.get(key).push({ name, title: task?.title, state: review.approved ? 'completed' : 'failed' });
      transfer(review.createdAt, `${task?.title || '任务'} → ${name} · ${review.approved ? '审查通过' : '审查未通过'}`);
    }
    $('wsAgents').innerHTML = roles.map(([key, name]) => `<article class="ws-agent" data-role="${key}"><h4>${name}</h4><ul>
      ${nodes.get(key).map((node) => `<li><strong>${text(node.name)}</strong>${text(node.title)}<br>${badge(node.state)}
        ${node.files?.length ? action('task-files', '定位文件', node.id) : ''}</li>`).join('') || '<li>暂无执行记录</li>'}</ul></article>`).join('');
    transfers.sort((a, b) => a.at.localeCompare(b.at));
    $('wsTransfers').innerHTML = transfers.length
      ? `<p class="ws-latest">最近流转 · ${text(transfers.at(-1).label)}</p><details><summary>查看流转记录（${transfers.length}）</summary><ul>${transfers.map((entry) => `<li>${text(localTime(entry.at))} · ${text(entry.label)}</li>`).join('')}</ul></details>` : '';
  }

  function renderProgress(data) {
    const { run, tasks, tests, reviews } = data;
    const developer = tasks.filter((task) => task.role === 'worker');
    const fixer = tasks.filter((task) => task.role === 'fixer');
    const latestReview = reviews.at(-1);
    const lastTest = tests.at(-1);
    const lastFixer = fixer.at(-1);
    const planning = stageStatus(stageEvent(run, 'planner'));
    const testInProgress = data.attempts.some((attempt) => attempt.status === 'testing');
    const developEvent = stageEvent(run, 'develop');
    const development = developer.length && data.attempts.some((item) => developer.some((task) => task.id === item.taskId))
      ? (developEvent?.status === 'completed' ? 'completed' : stageStatus(developEvent))
      : developer.length ? 'waiting' : 'unused';
    const phases = [
      ['需求分析', planning], ['计划制定', planning], ['代码开发', development],
      ['代码审查', latestReview ? (latestReview.approved ? 'completed' : 'failed') : stageStatus(stageEvent(run, 'review', 'final_review'))],
      ['自动修复', lastFixer ? taskState(lastFixer, data) : 'unused'],
      ['测试验证', testInProgress ? 'running' : lastTest ? (lastTest.passed ? 'completed' : 'failed') : 'unused'],
      ['集成与交付', stageStatus(stageEvent(run, 'integrate'))],
    ];
    $('wsStages').innerHTML = phases.map(([name, state]) => `<li data-state="${text(state)}"><b>${name}</b><p>${badge(state)}</p></li>`).join('');
    const stageNames = { planner: '计划制定', develop: '代码开发', review: '代码审查', final_review: '复审', integrate: '集成与交付' };
    const stageNext = { planner: '计划就绪后分配开发任务。', develop: '开发完成后检查程序。', review: '根据审查结果确认是否需要修复。', final_review: '复审通过后进入集成。', integrate: '等待集成测试与提交记录。' };
    const recentStage = run.events.filter((event) => Object.hasOwn(stageNames, event.stage)).at(-1);
    const next = data.approvals.some((approval) => approval.status === 'pending') ? '等待人工审批，请前往开发任务查看原因。'
      : run.status === 'paused' ? '当前编排已暂停，可继续执行。'
        : run.status === 'interrupted' ? '编排已中断，恢复视现有安全检查而定。'
          : run.status === 'completed' ? '查看已交付的版本和文件改动。'
            : terminal.has(run.status) ? (run.error || run.blockedReason || '开发已停止，请查看测试和错误记录。')
              : lastFixer && taskState(lastFixer, data) === 'running' ? 'Fixer 正在修复；修复后重新测试与审查。'
                : stageNext[recentStage?.stage] || '等待系统调度。';
    const fixState = lastFixer && taskState(lastFixer, data);
    const currentStage = (fixState === 'running' || fixState === 'failed') ? '自动修复' : stageNames[recentStage?.stage];
    $('wsNext').textContent = (currentStage ? `当前阶段 · ${currentStage}。 ` : '') + next;
    const integration = run.reportSummary?.integration;
    $('wsDelivery').textContent = integration?.passed && integration.commit
      ? '交付已确认 · ' + integration.commit
      : terminal.has(run.status) ? '暂无通过验收的交付版本' : '等待交付验收';
  }

  function renderTechnical(data) {
    const technical = $('wsTechnical');
    const previousLog = $('wsWorkerLog')?.textContent;
    const eventsOpen = technical.querySelector('details')?.open;
    const taskLabels = new Map(data.tasks.map((task) => [task.id, task.title]));
    const tests = data.tests.map((test) => `<li>${text(taskLabels.get(test.taskId))} · ${test.passed ? '通过' : '未通过'} · 退出码 ${text(test.exitCode ?? '未知')} · ${text(test.command)}</li>`).join('');
    const usage = data.usage.map((row) => `<li>${text(row.provider)} / ${text(row.model || '未知')} · Token ${row.totalTokens ?? '未知'} · Cost ${row.costUsd == null ? '未知' : '$' + row.costUsd}</li>`).join('');
    const attempts = data.attempts.map((attempt) => {
      const worker = data.workers.find((row) => row.runId === attempt.id);
      return `<li>${text(taskLabels.get(attempt.taskId))} · ${text(attempt.provider)} / ${text(attempt.model || '未知')} · ${text(attempt.status)}
        <br>RunId ${text(attempt.id)} · TaskId ${text(attempt.taskId)} · WorkerId ${text(worker?.workerId || '暂无记录')}
        ${worker ? action('logs', '查看 Worker 日志', worker.workerId) : ''}
        ${attempt.errorMessage ? `<p>${text(attempt.errorMessage)}</p>` : ''}</li>`;
    }).join('');
    const reviews = data.reviews.flatMap((review) => review.issues || []).map((issue) => `<li>${text(issue)}</li>`).join('');
    const events = data.events.map((event) => `${event.at} ${event.type} ${event.taskId || ''} ${JSON.stringify(event.data)}`).join('\n');
    technical.innerHTML = `<p>编排 RunId ${text(data.run.id)}</p>
      <h4>执行与模型</h4><ul>${attempts || '<li>暂无执行记录</li>'}</ul>
      <h4>Token / Cost</h4><ul>${usage || '<li>暂无用量记录</li>'}</ul>
      <h4>测试结果</h4><ul>${tests || '<li>暂无测试结果</li>'}</ul>
      <h4>审查问题</h4><ul>${reviews || '<li>暂无问题记录</li>'}</ul>
      <h4>Worker 输出与测试日志</h4><pre id="wsWorkerLog" class="ws-log">选择执行记录中的 Worker。</pre>
      <details><summary>执行事件</summary><pre class="ws-log">${text(events || '暂无事件')}</pre></details>`;
    if (previousLog) $('wsWorkerLog').textContent = previousLog;
    if (eventsOpen) technical.querySelector('details').open = true;
  }

  function renderRun(data) {
    $('wsRunTitle').textContent = data.run.goal;
    if (runSelect.selectedOptions[0]?.value === data.run.id) {
      runSelect.selectedOptions[0].textContent = data.run.goal + ' · ' + (labels[data.run.status] || data.run.status);
    }
    const control = data.run.status === 'running' ? action('pause', '暂停编排') : data.run.status === 'paused'
      ? action('resume', '继续编排') : data.run.status === 'interrupted' ? action('recover', '检查恢复条件') : '';
    $('wsRunControl').innerHTML = badge(data.run.status) + control;
    if (controlBusy) $('wsRunControl').querySelectorAll('button').forEach((button) => { button.disabled = true; });
    const transferOpen = $('wsTransfers').querySelector('details')?.open;
    renderCanvas(data);
    if (transferOpen && $('wsTransfers').querySelector('details')) $('wsTransfers').querySelector('details').open = true;
    renderProgress(data);
    const scopes = data.tasks.filter((task) => task.role !== 'integrator').map(({ id, title }) => ({ id, title }));
    if (JSON.stringify(scopes) !== scopeSelect.dataset.options) {
      scopeSelect.dataset.options = JSON.stringify(scopes);
      options(scopeSelect, scopes, '项目当前版本', scopeSelect.value);
    }
    renderTechnical(data);
  }

  function resetRun() {
    snapshot = undefined;
    $('wsRunTitle').textContent = '选择开发记录查看协作过程';
    $('wsNext').textContent = '可以先浏览项目文件，或回首页创建任务。';
    $('wsDelivery').textContent = '当前项目文件与 Git 状态';
    for (const id of ['wsRunControl', 'wsAgents', 'wsTransfers', 'wsStages', 'wsTechnical']) $(id).replaceChildren();
    options(scopeSelect, [], '项目当前版本', '');
    scopeSelect.dataset.options = '';
  }

  async function loadRun() {
    if (!runId) { resetRun(); return; }
    const ticket = ++runRequest;
    const data = await request('orchestrator/runs/' + encodeURIComponent(runId) + '/workspace');
    if (ticket !== runRequest || data.run.id !== runId) return;
    if (JSON.stringify(snapshot) !== JSON.stringify(data)) {
      snapshot = data;
      renderRun(data);
    }
    const key = JSON.stringify([runId, data.run.status, data.run.currentStage, data.tests.length]);
    if (key !== lastAssetKey) { lastAssetKey = key; void loadAssets(); }
  }

  async function changeProject(id) {
    projectId = id;
    runId = '';
    runRequest += 1;
    const ticket = ++selectionVersion;
    resetRun();
    resetAssets();
    options(runSelect, [], '暂无开发记录', '');
    if (!projectId) { message('暂无项目，请先在「我的项目」新建。'); return; }
    message('正在读取开发记录…');
    try {
      const { runs } = await request('orchestrator/runs?projectId=' + encodeURIComponent(id));
      if (ticket !== selectionVersion) return;
      runId = runs[0]?.id || '';
      options(runSelect, runs.map((run) => ({ id: run.id, title: run.goal + ' · ' + (labels[run.status] || run.status) })), '选择开发记录', runId);
      if (runId) await loadRun(); else await loadAssets();
      if (ticket === selectionVersion) message(runs.length ? '' : '此项目暂无开发记录。');
    } catch (error) { if (ticket === selectionVersion) message('读取工作区失败：' + error.message, true); }
  }

  async function loadProjects(preferred) {
    const ticket = ++selectionVersion;
    let page = 1;
    for (;;) {
      const data = await request('projects?size=50&page=' + page);
      if (ticket !== selectionVersion) return;
      data.items.forEach((project) => projectCache.set(project.id, project));
      if (page >= data.pages) break;
      page += 1;
    }
    const preferredId = preferred || projectId || projectCache.keys().next().value;
    options(projectSelect, [...projectCache.values()].map(({ id, name }) => ({ id, title: name })), '选择项目', preferredId);
    if (preferredId !== projectId || !projectId) await changeProject(preferredId || '');
  }

  function resetAssets() {
    assetRequest += 1;
    selectedFile = '';
    assetState = undefined;
    previewVersion += 1;
    $('wsFileTitle').textContent = '文件预览';
    $('wsCode').textContent = '从文件树选择文件';
    ['wsFiles', 'wsDiff', 'wsCommits', 'wsGitSummary'].forEach((id) => $(id).replaceChildren());
  }

  function fileRoute(kind, file) {
    const query = new URLSearchParams();
    if (scopeSelect.value) query.set('taskId', scopeSelect.value);
    if (file) query.set('path', file);
    return 'projects/' + encodeURIComponent(projectId) + '/' + kind + '?' + query;
  }

  async function loadAssets() {
    if (!projectId) return;
    const ticket = ++assetRequest;
    const fileRouteKey = fileRoute('files');
    const [files, diff] = await Promise.allSettled([request(fileRouteKey), request(fileRoute('diff'))]);
    if (ticket !== assetRequest || fileRouteKey !== fileRoute('files')) return;
    if (files.status === 'rejected' || diff.status === 'rejected') {
      const failure = files.reason || diff.reason;
      $('wsFiles').textContent = '无法读取文件：' + failure.message;
      $('wsGitSummary').textContent = '当前范围的 Git 记录不可用。';
      return;
    }
    assetState = { files: files.value.files, diff: diff.value };
    if (selectedFile && !assetState.files.some((item) => item.path === selectedFile) &&
        !assetState.diff.files.some((item) => item.path === selectedFile)) {
      selectedFile = '';
      previewVersion += 1;
      $('wsFileTitle').textContent = '文件预览';
      $('wsCode').textContent = '从文件树选择文件';
    }
    renderFiles();
    renderDiff();
  }

  function renderFiles() {
    if (!assetState) return;
    const tree = { directories: new Map(), files: [] };
    const changes = new Map(assetState.diff.files.map((file) => [file.path, file.status]));
    const paths = new Set([...assetState.files.map((item) => item.path), ...changes.keys()]);
    const query = $('wsFileSearch').value.trim().toLocaleLowerCase();
    for (const file of [...paths].sort()) {
      if (!file.toLocaleLowerCase().includes(query)) continue;
      const parts = file.split('/');
      const name = parts.pop();
      let directory = tree;
      for (const part of parts) {
        if (!directory.directories.has(part)) directory.directories.set(part, { directories: new Map(), files: [] });
        directory = directory.directories.get(part);
      }
      directory.files.push({ name, file, status: changes.get(file) });
    }
    const renderTree = (node) => [...node.directories].map(([name, child]) => `<details open><summary>${text(name)}</summary>${renderTree(child)}</details>`).join('') +
      node.files.map(({ name, file, status }) => `<button data-ws="file" data-id="${text(file)}" aria-current="${String(file === selectedFile)}">
        ${text(name)} ${status ? `<span class="ws-file-tag">${fileStatus(status)}</span>` : ''}</button>`).join('');
    $('wsFiles').innerHTML = renderTree(tree) || '<p>没有匹配的文件</p>';
  }

  function fileStatus(status) { return ({ A: '新增', M: '修改', D: '删除', T: '类型变化' })[status] || text(status); }

  function renderDiff() {
    const { diff } = assetState;
    const counts = { A: 0, M: 0, D: 0 };
    diff.files.forEach((file) => { if (Object.hasOwn(counts, file.status)) counts[file.status] += 1; });
    $('wsGitSummary').textContent = `${diff.branch || '无分支记录'} · ${diff.total} 个改动 · 新增 ${counts.A} · 修改 ${counts.M} · 删除 ${counts.D}` +
      (diff.total > diff.files.length ? ` · 当前显示前 ${diff.files.length} 个` : '');
    $('wsDiff').innerHTML = diff.files.map((file) => `<details><summary>${fileStatus(file.status)} · ${text(file.path)}</summary>
      <pre class="ws-diff-text">${(file.diff || '暂无文本差异').split('\n').map((line) => {
        const style = line.startsWith('@@') ? 'hunk' : /^\+(?!\+\+)/.test(line) ? 'add' : /^-(?!--)/.test(line) ? 'del' : '';
        return `<span class="ws-diff-${style}">${text(line) || ' '}</span>`;
      }).join('')}</pre></details>`).join('') || '<p>当前范围没有改动</p>';
    $('wsCommits').innerHTML = diff.commits.map((commit) => `<li><b>${text(commit.title)}</b><p>${text(commit.id)} · ${text(localTime(commit.at))}</p></li>`).join('') || '<li>暂无提交记录</li>';
  }

  function syntax(source, file) {
    if (!/\.(?:[cm]?[jt]sx?|json)$/i.test(file)) return text(source);
    const tokens = /(\/\/[^\n]*|\/\*[\s\S]*?\*\/)|("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`)|(\b(?:const|let|var|function|return|class|export|import|from|async|await|if|else|new|true|false|null|module|require)\b)|(\b\d+(?:\.\d+)?\b)/g;
    let output = '';
    let start = 0;
    for (const match of source.matchAll(tokens)) {
      output += text(source.slice(start, match.index));
      output += `<span class="ws-syntax-${match[1] ? 'comment' : match[2] ? 'string' : match[3] ? 'keyword' : 'number'}">${text(match[0])}</span>`;
      start = match.index + match[0].length;
    }
    return output + text(source.slice(start));
  }

  async function preview(file) {
    const ticket = ++previewVersion;
    selectedFile = file;
    renderFiles();
    $('wsFileTitle').textContent = file;
    if (assetState?.diff.files.some((item) => item.path === file && item.status === 'D')) {
      $('wsCode').textContent = '文件已删除，可展开代码改动查看删除内容。';
      return;
    }
    $('wsCode').textContent = '正在读取文件…';
    try {
      const data = await request(fileRoute('file', file));
      if (ticket === previewVersion) $('wsCode').innerHTML = syntax(data.content, file);
    } catch (error) { if (ticket === previewVersion) $('wsCode').textContent = '无法预览文件：' + error.message; }
  }

  async function navigate() {
    const visible = workspaceVisible();
    document.body.toggleAttribute('data-workspace-view', visible);
    if (!visible) { clearTimeout(refreshTimer); return; }
    try { if (!projectId) await loadProjects(); }
    catch (error) { message('无法读取项目：' + error.message, true); }
    schedule();
  }

  function schedule() {
    clearTimeout(refreshTimer);
    if (!workspaceVisible()) return;
    refreshTimer = setTimeout(async () => {
      if (!workspaceVisible()) return;
      try {
        if (runId && (!snapshot || !terminal.has(snapshot.run.status))) await loadRun();
      } catch (error) { message('状态更新失败：' + error.message, true); }
      schedule();
    }, 1000);
  }

  projectSelect.addEventListener('change', () => { void changeProject(projectSelect.value); });
  runSelect.addEventListener('change', async () => {
    runId = runSelect.value;
    runRequest += 1;
    resetRun();
    resetAssets();
    try { await loadRun(); if (!runId) await loadAssets(); }
    catch (error) { message('读取开发记录失败：' + error.message, true); }
  });
  scopeSelect.addEventListener('change', () => { resetAssets(); void loadAssets(); });
  $('wsFileSearch').addEventListener('input', renderFiles);
  $('wsFilesRefresh').addEventListener('click', () => { void loadAssets(); if (selectedFile) void preview(selectedFile); });
  $('wsRefresh').addEventListener('click', async () => {
    try {
      const previous = runId;
      await loadProjects();
      if (projectId) {
        const { runs } = await request('orchestrator/runs?projectId=' + encodeURIComponent(projectId));
        runId = runs.some((run) => run.id === previous) ? previous : runs[0]?.id || '';
        options(runSelect, runs.map((run) => ({ id: run.id, title: run.goal + ' · ' + (labels[run.status] || run.status) })), '选择开发记录', runId);
        await loadRun();
        await loadAssets();
        if (snapshot) renderTechnical(snapshot);
      }
      if (projectId) message('');
    } catch (error) { message('刷新失败：' + error.message, true); }
  });
  $('wsAdvanced').addEventListener('toggle', () => { if ($('wsAdvanced').open && snapshot) renderTechnical(snapshot); });
  panel.addEventListener('click', async (event) => {
    const button = event.target.closest('[data-ws]');
    if (!button) return;
    const { ws: operation, id } = button.dataset;
    if (operation === 'file') return void preview(id);
    if (operation === 'task-files') {
      scopeSelect.value = id;
      resetAssets();
      await loadAssets();
      const file = snapshot?.tasks.find((task) => task.id === id)?.fileClaims[0];
      if (scopeSelect.value === id && file) await preview(file);
      $('wsFileTitle').scrollIntoView({ block: 'nearest' });
      return;
    }
    if (operation === 'logs') {
      try {
        const logs = await request('workers/' + encodeURIComponent(id) + '/logs?limit=100');
        if (button.isConnected) $('wsWorkerLog').textContent = logs.lines.join('\n') || '暂无日志';
      } catch (error) { $('wsWorkerLog').textContent = '无法读取日志：' + error.message; }
      return;
    }
    if (controlBusy || !runId) return;
    controlBusy = true;
    button.disabled = true;
    const selectedRun = runId;
    try {
      const endpoint = 'orchestrator/runs/' + encodeURIComponent(selectedRun) + '/';
      if (operation === 'recover') {
        const { assessment } = await request(endpoint + 'recovery');
        if (!assessment.canResume) { message('当前无法安全恢复：' + assessment.reasons.join('；'), true); return; }
        if (!window.confirm('恢复检查通过，继续未完成的任务？')) return;
        await request(endpoint + 'recover', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"confirm":true}' });
      } else if (operation === 'pause' || operation === 'resume') await request(endpoint + operation, { method: 'POST' });
      if (selectedRun === runId) { message(''); await loadRun(); }
    } catch (error) { message('操作失败：' + error.message, true); }
    finally { controlBusy = false; if (button.isConnected) button.disabled = false; if (snapshot) renderRun(snapshot); }
  });
  window.addEventListener('mdc:open-project', (event) => {
    const { id, name } = event.detail;
    projectCache.set(id, { id, name });
    options(projectSelect, [...projectCache.values()].map(({ id, name }) => ({ id, title: name })), '选择项目', id);
    void changeProject(id);
  });
  window.addEventListener('hashchange', () => { void navigate(); });
  new MutationObserver(() => { void navigate(); }).observe(document.body, { attributes: true, attributeFilter: ['data-ui-mode', 'data-management'] });
  void resolveAuthToken().then(navigate);
})();
