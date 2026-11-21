'use strict';

const readline = require('node:readline');
const instanceId = process.env.IPC_INSTANCE_ID || `instance-${process.pid}`;
let sequence = 0;
let heartbeatTimer = null;
const operations = new Map();
let operationCount = 0;

function send(message) {
  sequence += 1;
  process.stdout.write(`${JSON.stringify({
    schemaVersion: 1, workerPid: process.pid, instanceId, sequence,
    timestamp: new Date().toISOString(), ...message,
  })}\n`);
}
function heartbeat() {
  send({ type: 'heartbeat', channel: 'heartbeat', taskId: 'lab-task', phase: 'Idle' });
}
function handle(command) {
  if (command.type === 'init') {
    send({ type: 'ready', channel: 'control', requestId: command.requestId, workerPid: process.pid, instanceId });
    heartbeatTimer = setInterval(heartbeat, 100);
    heartbeatTimer.unref();
    return;
  }
  if (command.type === 'shutdown') {
    if (heartbeatTimer) clearInterval(heartbeatTimer);
    send({ type: 'bye', channel: 'control', requestId: command.requestId });
    setTimeout(() => process.exit(0), 10);
    return;
  }
  if (command.type === 'control') {
    const requestId = command.requestId;
    if (command.instanceId && command.instanceId !== instanceId) {
      send({ type: 'control.result', channel: 'control', requestId, ok: false, error: 'stale-instance', executed: false, operationCount });
      return;
    }
    const cached = operations.get(requestId);
    if (cached) {
      send({ type: 'control.result', channel: 'control', requestId, ok: true, cached: true, executed: false, operationCount });
      return;
    }
    operationCount += 1;
    const result = { ok: true, cached: false, executed: true, operationCount, action: command.action };
    operations.set(requestId, result);
    send({ type: 'control.result', channel: 'control', requestId, ...result });
    return;
  }
  if (command.type === 'crash') process.exit(7);
}
const input = readline.createInterface({ input: process.stdin });
input.on('line', (line) => {
  if (!line.trim()) return;
  try { handle(JSON.parse(line)); } catch (error) { send({ type: 'error', error: String(error) }); }
});
input.on('close', () => { if (heartbeatTimer) clearInterval(heartbeatTimer); process.exit(0); });
send({ type: 'boot', channel: 'control', workerPid: process.pid, instanceId });
