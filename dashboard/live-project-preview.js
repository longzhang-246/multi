(() => {
  'use strict';

  const toggle = document.querySelector('#livePreviewToggle');
  const dialog = document.createElement('dialog');
  dialog.id = 'liveProjectPreview';
  dialog.setAttribute('aria-labelledby', 'livePreviewTitle');
  dialog.innerHTML = `<div class="live-preview-shell">
    <header class="live-preview-head">
      <div><h2 id="livePreviewTitle">实时预览</h2><p data-source></p></div>
      <span class="live-preview-status" data-status role="status"><i></i><span></span></span>
      <button type="button" data-refresh>刷新</button>
      <button type="button" data-close aria-label="关闭实时预览">×</button>
    </header>
    <div class="live-preview-toolbar">
      <label>文件 <select data-files aria-label="预览文件"></select></label>
      <span data-time></span>
    </div>
    <div class="live-preview-stage">
      <iframe data-frame title="当前项目成品" sandbox="allow-scripts" referrerpolicy="no-referrer" hidden></iframe>
      <div class="live-preview-empty" data-empty><span aria-hidden="true">◇</span><p></p></div>
    </div>
    <footer class="live-preview-history">
      <div><b>制作过程</b><button type="button" data-latest>回到实时</button></div>
      <div data-versions class="live-preview-versions" aria-label="保存的阶段版本"></div>
    </footer>
  </div>`;
  document.body.append(dialog);

  const field = name => dialog.querySelector('[data-' + name + ']');
  const frame = field('frame');
  const files = field('files');
  let connection;
  let timer;
  let generation = 0;
  let snapshotKey = '';
  let currentSnapshot;
  let currentProjectId;
  let selectedVersion = '';
  let historyKey = '';

  function status(message, mode = '') {
    const badge = field('status');
    badge.dataset.mode = mode;
    badge.querySelector('span').textContent = message;
  }

  function empty(message) {
    frame.hidden = true;
    frame.removeAttribute('src');
    field('empty').hidden = false;
    field('empty').querySelector('p').textContent = message;
  }

  function showFile() {
    if (!currentSnapshot?.baseUrl || !files.value) return;
    const version = selectedVersion ? '@version/' + encodeURIComponent(selectedVersion) + '/' : '';
    frame.src = currentSnapshot.baseUrl + version + files.value.split('/').map(encodeURIComponent).join('/') + '?v=' + Date.now();
    frame.hidden = false;
    field('empty').hidden = true;
  }

  function renderHistory(versions) {
    const key = JSON.stringify(versions.map(version => version.id)) + selectedVersion;
    if (key === historyKey) return;
    historyKey = key;
    field('latest').disabled = !selectedVersion;
    const tape = field('versions');
    tape.replaceChildren();
    if (!versions.length) {
      tape.textContent = '有中间稿保存后，阶段版本会出现在这里。';
      return;
    }
    versions.forEach((version, index) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.setAttribute('aria-pressed', String(selectedVersion === version.id));
      const label = document.createElement('strong');
      label.textContent = '阶段 ' + (index + 1) + ' · ' + new Date(version.capturedAt).toLocaleTimeString('zh-CN');
      const detail = document.createElement('small');
      detail.textContent = version.changed.map(file => file.split('/').pop()).join('、') || version.entrypoint;
      button.title = [version.taskTitle, version.changed.join('、')].filter(Boolean).join(' / ');
      button.append(label, detail);
      button.addEventListener('click', () => {
        selectedVersion = version.id;
        files.replaceChildren(...version.files.map(file => new Option(file, file)));
        files.value = version.entrypoint;
        files.disabled = !files.value;
        status('回看阶段 ' + (index + 1), 'waiting');
        showFile();
        renderHistory(versions);
      });
      tape.append(button);
    });
    if (!selectedVersion) tape.scrollLeft = tape.scrollWidth;
  }

  async function refresh(force = false) {
    clearTimeout(timer);
    const ticket = ++generation;
    const project = connection?.currentProject();
    try {
      if (!project?.projectId) {
        status('待选择项目');
        empty('请选择一个项目群聊。');
        return;
      }
      const changedProject = project.projectId !== currentProjectId;
      if (changedProject) {
        currentProjectId = project.projectId;
        snapshotKey = '';
        selectedVersion = '';
        historyKey = '';
        currentSnapshot = undefined;
        files.replaceChildren();
        field('source').textContent = project.name;
        status('正在连接');
        empty('正在检查项目工作区…');
      }
      const session = currentSnapshot?.sessionId;
      const snapshot = await connection.api('/api/projects/' + encodeURIComponent(project.projectId) + '/preview?live=1' +
        (session ? '&session=' + encodeURIComponent(session) : ''));
      if (ticket !== generation || !dialog.open) return;
      field('source').textContent = project.name + (snapshot.workspaceId
        ? ' / 任务工作区' + (snapshot.taskTitle ? ' · ' + snapshot.taskTitle : '')
        : ' / 项目目录');
      const artifacts = snapshot.artifacts.filter(item => item.kind === 'html' || item.kind === 'image' ||
        item.kind === 'data' || /\.(?:pdf|txt|md)$/i.test(item.path));
      const key = JSON.stringify([snapshot.sessionId, snapshot.workspaceId, snapshot.entrypoint,
        snapshot.artifacts.map(item => [item.path, item.size, item.modifiedAt])]);
      const previousSession = currentSnapshot?.sessionId;
      currentSnapshot = snapshot;
      const versions = snapshot.versions || [];
      if (selectedVersion && !versions.some(version => version.id === selectedVersion)) {
        selectedVersion = '';
        snapshotKey = '';
      }
      renderHistory(versions);
      if (selectedVersion) {
        if (previousSession !== snapshot.sessionId) showFile();
        return;
      }
      files.disabled = !artifacts.length;
      if (!artifacts.length) {
        snapshotKey = key;
        files.replaceChildren();
        status('等待成品', 'waiting');
        empty('任务生成网页、图片或可预览文件后，会在这里自动出现。');
        return;
      }
      status('实时连接', 'live');
      if (force || key !== snapshotKey) {
        const previous = files.value;
        files.replaceChildren(...artifacts.map(item => new Option(item.path, item.path)));
        files.value = artifacts.some(item => item.path === previous) ? previous : (snapshot.entrypoint || artifacts[0].path);
        snapshotKey = key;
        showFile();
        field('time').textContent = '更新于 ' + new Date().toLocaleTimeString('zh-CN');
      }
    } catch (error) {
      if (ticket !== generation || !dialog.open) return;
      status('连接中断', 'error');
      if (frame.hidden) empty(error.message);
    } finally {
      if (ticket === generation && dialog.open) timer = setTimeout(refresh, 2500);
    }
  }

  toggle.addEventListener('click', () => {
    if (!connection) return;
    dialog.showModal();
    void refresh(true);
  });
  field('close').addEventListener('click', () => dialog.close());
  field('refresh').addEventListener('click', () => void refresh(true));
  files.addEventListener('change', showFile);
  field('latest').addEventListener('click', () => {
    selectedVersion = '';
    void refresh(true);
  });
  dialog.addEventListener('close', () => {
    generation++;
    clearTimeout(timer);
    currentProjectId = undefined;
    selectedVersion = '';
    historyKey = '';
    field('versions').replaceChildren();
    currentSnapshot = undefined;
    field('time').textContent = '';
    frame.removeAttribute('src');
    frame.hidden = true;
  });
  window.liveProjectPreview = { connect(input) { connection = input; } };
})();
