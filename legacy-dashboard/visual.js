'use strict';

const $ = (selector) => document.querySelector(selector);
const params = new URLSearchParams(location.search);
const sessionId = params.get('session') || '';
let authToken = '';
window.__visualSessionId = sessionId;

async function resolveAuthToken() {
  try {
    if (window.mdcAuth?.getToken) authToken = (await window.mdcAuth.getToken()) || '';
  } catch {
    authToken = '';
  }
}

function authHeaders(extra = {}) {
  return { ...extra, ...(authToken ? { 'x-mdc-token': authToken } : {}) };
}

function authFetch(path, options = {}) {
  return fetch(path, { ...options, headers: authHeaders(options.headers || {}) });
}

let session = null;
let pollTimer = null;
let term = null;
let fitAddon = null;
let suppressResize = false;
let sawLiveData = false;

function toast(message, error = false) {
  const node = $('#toast');
  node.textContent = message;
  node.className = `toast${error ? ' error' : ''}`;
  node.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => { node.hidden = true; }, 3600);
}

function initTerminal() {
  if (!window.Terminal || !window.FitAddon) {
    throw new Error('xterm.js 资源未加载');
  }
  term = new window.Terminal({
    cursorBlink: true,
    cursorStyle: 'bar',
    fontFamily: '"Cascadia Code", "Consolas", "SFMono-Regular", monospace',
    fontSize: 12,
    lineHeight: 1.25,
    scrollback: 8000,
    convertEol: false,
    theme: {
      background: '#05090d',
      foreground: '#b9c8d2',
      cursor: '#5eead4',
      selectionBackground: 'rgba(94,234,212,.25)',
      black: '#0b1118',
      red: '#fb7185',
      green: '#34d399',
      yellow: '#fbbf24',
      blue: '#60a5fa',
      magenta: '#c084fc',
      cyan: '#5eead4',
      white: '#dbe7ee',
    },
  });
  fitAddon = new window.FitAddon.FitAddon();
  term.loadAddon(fitAddon);
  term.open($('#terminal'));
  fitAddon.fit();
  term.focus();

  term.onData((data) => {
    if (!session) return;
    if (session.state === 'stopped') return;
    // xterm 的 focus in/out 不是用户命令，过滤掉，避免 cmd.exe 回显 [I。
    const payload = data.replace(/\x1b\[[IO]/g, '');
    if (!payload) return;
    postInput(payload, false);
  });
  term.onResize(({ cols, rows }) => {
    if (!session || suppressResize) return;
    authFetch(`/api/visual/sessions/${encodeURIComponent(sessionId)}/resize`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ cols, rows }),
    }).catch(() => {});
  });
  window.addEventListener('resize', () => {
    if (!fitAddon) return;
    suppressResize = true;
    fitAddon.fit();
    suppressResize = false;
  });
}

function setTerminal(text) {
  if (!term) return;
  term.reset();
  term.write(text || '');
}

function appendTerminal(text) {
  if (!term) return;
  term.write(text || '');
}

function uptime(startedAt) {
  if (!startedAt) return '—';
  const seconds = Math.max(0, Math.floor((Date.now() - new Date(startedAt).getTime()) / 1000));
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  return h ? `${h}h ${m}m` : m ? `${m}m ${s}s` : `${s}s`;
}

function renderMeta() {
  if (!session) return;
  const identity = session.identity;
  $('#agentName').textContent = identity.agentName || identity.agentId;
  $('#agentId').textContent = identity.agentId;
  $('#provider').textContent = identity.provider || '—';
  $('#model').textContent = identity.model || '—';
  $('#task').textContent = identity.taskTitle || identity.taskId || '—';
  $('#cwd').textContent = identity.cwd || '—';
  $('#cwd').title = identity.cwd || '';
  $('#avatar').textContent = (identity.agentName || identity.agentId || 'A').slice(0, 1);
  $('#sessionId').textContent = session.id;
  $('#uptime').textContent = uptime(session.startedAt);
  $('#lastAction').textContent = session.lastAction || '—';

  const context = session.contextUsage || {};
  $('#context').textContent = context.status === 'not_tracked' || context.percent === null
    ? '未统计（P2-08 接入）'
    : `${context.percent}% · ${context.usedTokens}/${context.limitTokens}`;

  const badge = $('#state');
  badge.textContent = session.state;
  badge.className = `badge ${session.state}`;
  if (session.autoInputPaused) {
    badge.textContent = 'paused · 人工接管';
    badge.className = 'badge paused';
  }
  $('#takeover').disabled = session.autoInputPaused || session.state === 'stopped';
  $('#release').disabled = !session.autoInputPaused;
  const owner = session.autoInputPaused ? '人工接管中；Agent 自动输入被拒绝' : 'ConPTY 独立终端，不占用物理输入';
  $('#lease').textContent = owner;
  $('#lease').title = owner;
  $('#banner').textContent = session.autoInputPaused
    ? '人工接管中：Agent 自动输入已暂停；终端键入以人工身份执行。'
    : '观察窗口关闭不会停止后台 Agent / PTY；可随时重新打开。';
  $('#banner').classList.toggle('paused', Boolean(session.autoInputPaused));
  $('#updated').textContent = `updated ${new Date().toLocaleTimeString()}`;
  document.title = `${identity.agentName || identity.agentId} · Visual Session`;
}

async function api(path, options = {}) {
  const response = await authFetch(path, options);
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error || `HTTP ${response.status}`);
  return body;
}

async function postInput(data, sensitive) {
  try {
    await api(`/api/visual/sessions/${encodeURIComponent(sessionId)}/input`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ data, source: 'human', sensitive }),
    });
  } catch (error) {
    toast(error.message, true);
  }
}

async function attach() {
  const result = await api(`/api/visual/sessions/${encodeURIComponent(sessionId)}/attach`, { method: 'POST' });
  session = result.session;
  setTerminal(session.history || '');
  renderMeta();
  setTimeout(() => {
    if (fitAddon) {
      suppressResize = true;
      fitAddon.fit();
      suppressResize = false;
    }
    term?.focus();
  }, 80);
}

function connectEvents() {
  const controller = new AbortController();
  (async () => {
    try {
      const response = await authFetch(`/api/visual/sessions/${encodeURIComponent(sessionId)}/events`, {
        headers: { accept: 'text/event-stream' },
        signal: controller.signal,
      });
      if (!response.ok || !response.body) throw new Error(`SSE HTTP ${response.status}`);
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      while (!controller.signal.aborted) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const blocks = buffer.split('\n\n');
        buffer = blocks.pop() || '';
        for (const block of blocks) {
          for (const line of block.split('\n')) {
            if (!line.startsWith('data: ')) continue;
            let event;
            try { event = JSON.parse(line.slice(6)); } catch { continue; }
            if (event.type === 'snapshot') {
              if (event.session) { session = event.session; renderMeta(); }
              if (!sawLiveData) setTerminal(event.data || '');
            } else if (event.type === 'data') {
              sawLiveData = true;
              appendTerminal(event.data || '');
              $('#updated').textContent = `updated ${new Date().toLocaleTimeString()}`;
            } else if (event.type === 'state' && event.event?.session) {
              session = event.event.session;
              renderMeta();
            } else if (event.type === 'action' && session && event.event?.action) {
              session.lastAction = event.event.action.type;
              renderMeta();
            }
          }
        }
      }
    } catch {
      if (!controller.signal.aborted) setTimeout(connectEvents, 1500);
    }
  })();
}

async function takeover() {
  try {
    const result = await api(`/api/visual/sessions/${encodeURIComponent(sessionId)}/takeover`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}',
    });
    if (session) {
      session.autoInputPaused = true;
      session.state = 'paused';
      renderMeta();
    }
    toast(result.lease ? `人工接管已生效，输入租约 ${result.lease.id}` : '人工接管已生效：Agent 自动输入已暂停');
  } catch (error) {
    toast(error.message, true);
  }
}

async function releaseTakeover() {
  try {
    await api(`/api/visual/sessions/${encodeURIComponent(sessionId)}/release`, { method: 'POST' });
    if (session) {
      session.autoInputPaused = false;
      session.state = 'running';
      renderMeta();
    }
    toast('已释放人工接管，Agent 可以继续输入');
  } catch (error) {
    toast(error.message, true);
  }
}

async function stopSession() {
  if (!confirm('停止该 Agent 的 ConPTY 会话？这会终止终端进程，但不会自动取消已关联的代码任务。')) return;
  try {
    await api(`/api/visual/sessions/${encodeURIComponent(sessionId)}/stop`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ reason: 'user-stopped-from-window' }),
    });
    toast('会话已停止');
    setTimeout(() => window.close(), 250);
  } catch (error) {
    toast(error.message, true);
  }
}

async function main() {
  $('#takeover').addEventListener('click', takeover);
  $('#release').addEventListener('click', releaseTakeover);
  $('#stop').addEventListener('click', stopSession);
  $('#closeWindow').addEventListener('click', () => window.close());

  if (!sessionId) {
    toast('缺少 session 参数', true);
    return;
  }
  try {
    await resolveAuthToken();
    initTerminal();
    await attach();
    connectEvents();
    pollTimer = setInterval(() => {
      if (session) $('#uptime').textContent = uptime(session.startedAt);
    }, 1000);
  } catch (error) {
    toast(error.message, true);
  }
}

window.addEventListener('beforeunload', () => {
  if (pollTimer) clearInterval(pollTimer);
});

main();
