import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { startServer } from '../src/server';
import { tempDir } from './helpers';

test('V1.1 UI contract：四模型矩阵、动态层、性能三档与真实 /api/system', async () => {
  const html = fs.readFileSync(path.join(process.cwd(), 'dashboard', 'index.html'), 'utf8');
  const js = fs.readFileSync(path.join(process.cwd(), 'dashboard', 'command.js'), 'utf8');
  for (const model of ['deepseek', 'openai', 'codex', 'qwen']) assert.match(html, new RegExp(`data-model="${model}"`));
  assert.match(html, /data-performance="high"/);
  assert.match(html, /data-performance="balanced"/);
  assert.match(html, /data-performance="low"/);
  assert.match(html, /command\.css/);
  assert.match(html, /command\.js/);
  assert.match(js, /prefers-reduced-motion/);
  assert.match(js, /visibilitychange/);
  const dir = tempDir();
  const server = await startServer({ port: 0, baseDir: dir, dataDir: path.join(dir, 'data') });
  try {
    const res = await fetch(`${server.url}/api/system`);
    assert.equal(res.status, 200);
    const body = await res.json() as any;
    assert.equal(typeof body.cpuPercent, 'number');
    assert.ok(body.rssMb > 0);
    assert.equal(typeof body.eventLoopMeanMs, 'number');
    assert.equal(body.platform, process.platform);
  } finally {
    await server.close().catch(() => undefined);
    try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); } catch { /* windows */ }
  }
});
