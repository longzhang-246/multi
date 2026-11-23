import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { startServer } from '../src/server';
import { tempDir } from './helpers';

test('工程规则中心 API：18条规则、错误录入、AI DRAFT、用户批准、导入、统计', async () => {
  const dir = tempDir();
  const server = await startServer({ port: 0, baseDir: dir, dataDir: path.join(dir, 'data') });
  try {
    const snapshot = await (await fetch(`${server.url}/api/rules`)).json() as any;
    assert.equal(snapshot.rules.length, 18);
    assert.equal(snapshot.stats.active, 18);
    assert.ok(snapshot.stats.errors === 0);

    const created = await (await fetch(`${server.url}/api/rules/errors`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ title: 'API 错误', description: '手工录入', source: 'unknown', severity: 'High' }),
    })).json() as any;
    assert.ok(created.error.errorId);
    assert.equal(created.error.source, 'unknown');

    const draft = await (await fetch(`${server.url}/api/rules/rules`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'AI 提案规则', content: '必须保留证据', source: 'deepseek', actor: 'deepseek', level: 'high' }),
    })).json() as any;
    assert.equal(draft.rule.state, 'DRAFT');

    const approved = await (await fetch(`${server.url}/api/rules/rules/${draft.rule.ruleId}/approve`, { method: 'POST' })).json() as any;
    assert.equal(approved.rule.state, 'ACTIVE');

    const imported = await (await fetch(`${server.url}/api/rules/import`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ source: 'unknown', errors: [{ title: '历史报告错误', description: '报告导入', source: 'unknown' }] }),
    })).json() as any;
    assert.equal(imported.imported, 1);

    const after = await (await fetch(`${server.url}/api/rules`)).json() as any;
    assert.equal(after.errors.length, 2);
    assert.equal(after.stats.active, 19);
  } finally {
    await server.close();
  }
});
