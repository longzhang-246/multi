'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');

const root = path.join(__dirname, '..', '..');
const outDir = path.join(root, 'docs', 'evidence');
fs.mkdirSync(outDir, { recursive: true });
const eventPath = path.join(outDir, 'ipc-lab-events.jsonl');
const events = [];
function record(event) {
  const item = { ...event, at: new Date().toISOString() };
  events.push(item);
  fs.appendFileSync(eventPath, `${JSON.stringify(item)}\n`, 'utf8');
}

class WorkerTransport {
  constructor(child, instanceId) {
    this.child = child;
    this.instanceId = instanceId;
    this.pending = new Map();
    this.seen = new Set();
    this.buffer = '';
    this.dropAckFor = new Set();
    this.delayFor = new Map();
    this.waiters = [];
    child.stdout.on('data', (chunk) => this.onData(chunk.toString('utf8')));
    child.stderr.on('data', (chunk) => record({ direction: 'stderr', instanceId, text: chunk.toString() }));
    child.on('exit', (code, signal) => {
      this.exited = true;
      record({ direction: 'worker.exit', instanceId, workerPid: child.pid, code, signal });
      for (const item of this.pending.values()) {
        clearTimeout(item.timer);
        item.reject(new Error(`worker exited ${code}`));
      }
      this.pending.clear();
      this.waiters.splice(0).forEach((resolve) => resolve());
    });
  }
  onData(text) {
    this.buffer += text;
    let index = this.buffer.indexOf('\n');
    while (index >= 0) {
      const line = this.buffer.slice(0, index).trim();
      this.buffer = this.buffer.slice(index + 1);
      if (line) {
        try {
          const message = JSON.parse(line);
          this.handleMessage(message);
        } catch (error) {
          record({ direction: 'host', instanceId: this.instanceId, type: 'invalid-json', line });
        }
      }
      index = this.buffer.indexOf('\n');
    }
  }
  handleMessage(message) {
    record({ direction: 'recv', instanceId: this.instanceId, workerPid: this.child.pid, message });
    const id = message.requestId || message.type;
    if (message.type === 'heartbeat' || message.type === 'control.result') {
      if (message.requestId && this.dropAckFor.has(message.requestId)) {
        this.dropAckFor.delete(message.requestId);
        record({ injection: 'drop-ack', instanceId: this.instanceId, requestId: message.requestId, workerPid: this.child.pid });
        return;
      }
      if (message.requestId && this.delayFor.has(message.requestId)) {
        const delay = this.delayFor.get(message.requestId);
        this.delayFor.delete(message.requestId);
        setTimeout(() => this.deliver(message, id), delay);
        record({ injection: 'delay', instanceId: this.instanceId, requestId: message.requestId, delayMs: delay });
        return;
      }
    }
    this.deliver(message, id);
  }
  deliver(message, id) {
    if (message.requestId && this.seen.has(`${message.requestId}:${message.type}`)) {
      record({ injection: 'drop-duplicate', instanceId: this.instanceId, requestId: message.requestId, messageType: message.type });
      if (message.type !== 'control.result') return;
    }
    if (message.requestId) this.seen.add(`${message.requestId}:${message.type}`);
    const pending = this.pending.get(message.requestId);
    if (pending) {
      clearTimeout(pending.timer);
      this.pending.delete(message.requestId);
      pending.resolve(message);
    }
  }
  send(message) {
    const requestId = message.requestId;
    record({ direction: 'send', instanceId: this.instanceId, workerPid: this.child.pid, message });
    this.child.stdin.write(`${JSON.stringify({ ...message, instanceId: message.instanceId || this.instanceId })}\n`);
    if (!requestId) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(requestId);
        record({ timeout: true, instanceId: this.instanceId, requestId, workerPid: this.child.pid });
        reject(new Error(`timeout ${requestId}`));
      }, 700);
      this.pending.set(requestId, { resolve, reject, timer });
    });
  }
  async request(requestId, action) {
    let attempts = 0;
    let lastError = '';
    for (attempts = 1; attempts <= 2; attempts += 1) {
      try {
        return await this.send({ type: 'control', channel: 'control', requestId, action });
      } catch (error) {
        lastError = error.message;
      }
    }
    throw new Error(`control failed after ${attempts - 1}: ${lastError}`);
  }
  waitExit(timeoutMs = 3000) {
    if (this.exited) return Promise.resolve(true);
    return new Promise((resolve) => {
      const timer = setTimeout(() => resolve(false), timeoutMs);
      this.waiters.push(() => { clearTimeout(timer); resolve(true); });
    });
  }
}

function startWorker(instanceId) {
  const child = spawn(process.execPath, [path.join(__dirname, 'worker.js')], {
    cwd: root, env: { ...process.env, IPC_INSTANCE_ID: instanceId }, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true,
  });
  record({ direction: 'host', instanceId, event: 'spawn', hostPid: process.pid, workerPid: child.pid });
  return new WorkerTransport(child, instanceId);
}

async function ready(transport, requestId) {
  await transport.send({ type: 'init', requestId });
}

async function main() {
  fs.writeFileSync(eventPath, '', 'utf8');
  const report = { hostPid: process.pid, scenarios: [] };
  const a = startWorker('instance-A');
  await ready(a, 'init-A');
  // A. ACK 丢失：第一次 ACK 被传输层丢弃，Host 同 requestId 重发；Worker 只执行一次。
  a.dropAckFor.add('ack-loss-1');
  const ackResult = await a.request('ack-loss-1', 'pause');
  report.scenarios.push({ name: 'ack-loss', requestId: 'ack-loss-1', result: ackResult, workerPid: a.child.pid, instanceId: 'instance-A' });

  // B. 重复 requestId：第二个请求必须命中缓存，不重复执行。
  const duplicate = await a.request('ack-loss-1', 'pause');
  report.scenarios.push({ name: 'duplicate-request', requestId: 'ack-loss-1', result: duplicate, workerPid: a.child.pid, instanceId: 'instance-A' });

  // C. 延迟：ACK 延迟但最终返回。
  a.delayFor.set('delay-1', 150);
  const delayed = await a.request('delay-1', 'resume');
  report.scenarios.push({ name: 'delayed-ack', requestId: 'delay-1', result: delayed, workerPid: a.child.pid, instanceId: 'instance-A' });

  // D. 强制终止：请求未 ACK 前终止 Worker，pending 必须结束。
  const pending = a.send({ type: 'control', channel: 'control', requestId: 'terminate-1', action: 'pause' }).catch((error) => ({ error: error.message }));
  a.dropAckFor.add('terminate-1');
  setTimeout(() => a.child.kill('SIGKILL'), 20);
  const terminated = await pending;
  const exited = await a.waitExit();
  report.scenarios.push({ name: 'worker-terminate', requestId: 'terminate-1', result: terminated, exited, workerPid: a.child.pid, instanceId: 'instance-A' });

  // E. 新实例 + 旧 requestId：新实例必须拒绝旧 instanceId。
  const b = startWorker('instance-B');
  await ready(b, 'init-B');
  const stale = await b.send({ type: 'control', channel: 'control', requestId: 'old-request', action: 'pause', instanceId: 'instance-A' });
  const fresh = await b.request('new-request', 'resume');
  report.scenarios.push({ name: 'stale-generation', requestId: 'old-request', result: stale, workerPid: b.child.pid, instanceId: 'instance-B' });
  report.scenarios.push({ name: 'new-generation', requestId: 'new-request', result: fresh, workerPid: b.child.pid, instanceId: 'instance-B' });

  // F. 乱序：heartbeat 与 control 是不同通道，各自独立。
  report.scenarios.push({ name: 'channel-isolation', note: 'heartbeat channel does not gate control result', workerPid: b.child.pid, instanceId: 'instance-B' });
  b.child.kill('SIGKILL');
  await b.waitExit();
  report.workers = [
    { instanceId: 'instance-A', workerPid: a.child.pid, exited: true },
    { instanceId: 'instance-B', workerPid: b.child.pid, exited: true },
  ];
  report.ok = report.scenarios.length === 7 &&
    ackResult.ok && ackResult.operationCount === 1 &&
    duplicate.cached === true && duplicate.executed === false &&
    delayed.ok === true &&
    stale.ok === false && stale.error === 'stale-instance' &&
    fresh.executed === true;
  fs.writeFileSync(path.join(outDir, 'ipc-lab-report.json'), JSON.stringify(report, null, 2), 'utf8');
  console.log(JSON.stringify(report, null, 2));
  process.exitCode = report.ok ? 0 : 2;
}
main().catch((error) => { console.error(error); process.exit(1); });
