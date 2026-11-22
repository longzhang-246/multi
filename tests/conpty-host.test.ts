import './os-heavy-guard';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import net from 'node:net';
import path from 'node:path';
import readline from 'node:readline';

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

test('suspended ConPTY host：先 Job 监管后运行，杀 host 清理 shell', async () => {
  const host = spawn(
    path.join(process.cwd(), 'tools', 'ConPtyHost.exe'),
    ['--shell', process.env.ComSpec || 'cmd.exe', '--cwd', process.cwd(), '--cols', '100', '--rows', '30'],
    { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true },
  );
  let stderr = '';
  host.stderr.on('data', (chunk) => { stderr += chunk.toString('utf8'); });
  const rl = readline.createInterface({ input: host.stdout });
  const handshake = await new Promise<string>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`handshake timeout: ${stderr}`)), 10000);
    rl.once('line', (line) => {
      clearTimeout(timer);
      resolve(line);
    });
    host.once('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`host exited ${code}: ${stderr}`));
    });
  });
  const match = handshake.match(/^READY\s+(\d+)\s+(\d+)$/);
  assert.ok(match, handshake);
  const port = Number(match[1]);
  const shellPid = Number(match[2]);
  assert.equal(alive(shellPid), true);

  const socket = net.connect({ host: '127.0.0.1', port });
  await new Promise<void>((resolve, reject) => {
    socket.once('connect', resolve);
    socket.once('error', reject);
  });
  let output = '';
  socket.on('data', (chunk) => { output += chunk.toString('utf8'); });
  socket.on('error', () => {});
  const writeFrame = (type: number, payload: Buffer) => {
    const frame = Buffer.alloc(5 + payload.length);
    frame[0] = type;
    frame.writeUInt32BE(payload.length, 1);
    payload.copy(frame, 5);
    socket.write(frame);
  };
  writeFrame(1, Buffer.from('whoami /groups\r\necho HOST_OK\r\n'));
  await new Promise((resolve) => setTimeout(resolve, 1000));
  assert.match(output, /HOST_OK/);
  assert.match(output, /Medium Mandatory Level|中等强制级别/i);
  assert.doesNotMatch(output, /High Mandatory Level|高强制级别/i);

  host.kill();
  await new Promise((resolve) => setTimeout(resolve, 800));
  assert.equal(alive(shellPid), false);
  socket.destroy();
});
