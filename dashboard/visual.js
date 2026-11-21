'use strict';

const $ = (selector) => document.querySelector(selector);
const sessionId = new URLSearchParams(location.search).get('session') || '';
window.__visualSessionId = sessionId;
let session = null;
let terminalText = '';
let pollTimer = null;

function stripAnsi(value) {
  return String(value)
    .replace(/\u001b\][^\u0007]*(?:\u0007|\u001b\\)/g, '')
    .replace(/\u001b\[[0-9;?]*[ -/]*[@-~]/g, '')
    .replace(/\r/g, '');
}

function escapeText(value) {
  return String(value ?? '');
}

function toast(message, error = false) {
  const node = $('#toast');
  node.textContent = message;
  node.className = `toast${error ? ' error' : ''}`;
  node.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => { node.hidden = true; }, 3600);
}

function setTerminal(text) {
  terminalText = text;
  const node = $('#terminal');
  node.textContent = text;
  node.scrollTop = node.scrollHeight;
}

function appendTerminal(text) {
  const node = $('#terminal');
  const nearBottom = node.scrollHeight - node.scrollTop - node.clientHeight < 80;
  terminalText += text;
  node.textContent = terminalText;
  if (nearBottom) node.scrollTop = node.scrollHeight;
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
    ? '人工接管中：Agent 自动输入已暂停；发送命令以人工身份执行。'
    : '观察窗口关闭不会停止后台 Agent / PTY；可随时重新打开。';
  $('#banner').classList.toggle('paused', Boolean(session.autoInputPaused));
  $('#updated').textContent = `updated ${new Date().toLocaleTimeString()}`;
  document.title = `${identity.agentName || identity.agentId} · Visual Session`;
}

async function api(path, options = {}) {
  const response = await fetch(path, options);
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error || `HTTP ${response.status}`);
  return body;
}

async function refreshSession() {
  if (!sessionId) throw new Error('缺少 session 参数');
  const result = await api(`/api/visual/sessions/${encodeURIComponent(sessionId)}`);
  session = result.session;
  renderMeta();
}

async function attach() {
  const result = await api(`/api/visual/sessions/${encodeURIComponent(sessionId)}/attach`, { method: 'POST' });
  session = result.session;
  setTerminal(stripAnsi(session.history || ''));
  renderMeta();
}

function connectEvents() {
  const source = new EventSource(`/api/visual/sessions/${encodeURIComponent(sessionId)}/events`);
  source.onmessage = (message) => {
    let event;
    try { event = JSON.parse(message.data); } catch { return; }
    if (event.type === 'snapshot') {
      if (event.session) {
        session = event.session;
        renderMeta();
      }
      setTerminal(stripAnsi(event.data || ''));
    } else if (event.type === 'data') {
      appendTerminal(stripAnsi(event.data || ''));
      $('#updated').textContent = `updated ${new Date().toLocaleTimeString()}`;
    } else if (event.type === 'state' && event.event?.session) {
      session = event.event.session;
      renderMeta();
    } else if (event.type === 'action') {
      if (session && event.event?.action) {
        session.lastAction = event.event.action.type;
        renderMeta();
      }
    }
  };
}

async function sendCommand() {
  const input = $('#command');
  const text = input.value;
  if (!text.trim()) return;
  input.value = '';
  try {
    await api(`/api/visual/sessions/${encodeURIComponent(sessionId)}/input`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ data: `${text}\r`, source: 'human' }),
    });
  } catch (error) {
    toast(error.message, true);
  }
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
  $('#inputForm').addEventListener('submit', (event) => {
    event.preventDefault();
    sendCommand();
  });
  $('#takeover').addEventListener('click', takeover);
  $('#release').addEventListener('click', releaseTakeover);
  $('#stop').addEventListener('click', stopSession);
  $('#closeWindow').addEventListener('click', () => window.close());

  if (!sessionId) {
    toast('缺少 session 参数', true);
    return;
  }
  try {
    await attach();
    connectEvents();
    pollTimer = setInterval(() => {
      if (session) {
        $('#uptime').textContent = uptime(session.startedAt);
      }
    }, 1000);
  } catch (error) {
    toast(error.message, true);
  }
}

window.addEventListener('beforeunload', () => {
  if (pollTimer) clearInterval(pollTimer);
});

main();
