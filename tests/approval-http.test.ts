import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { startServer } from '../src/server';
import { tempDir } from './helpers';

test('终端策略阻断会生成待审批记录，且不执行命令', async () => {
  const dir = tempDir();
  const server = await startServer({
    port: 0,
    baseDir: dir,
    dataDir: path.join(dir, 'data'),
  });
  try {
    const created = await fetch(`${server.url}/api/visual/sessions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        agentId: 'approval_agent',
        agentName: 'Approval Agent',
        provider: 'scripted',
        cwd: dir,
      }),
    });
    assert.equal(created.status, 201);
    const { session } = (await created.json()) as { session: { id: string } };

    const blocked = await fetch(`${server.url}/api/visual/sessions/${session.id}/input`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ data: 'cd ..\r', source: 'human' }),
    });
    assert.equal(blocked.ok, false);

    const approvalResponse = await fetch(`${server.url}/api/approvals`);
    const approvalBody = (await approvalResponse.json()) as {
      approvals: Array<{ action: string; status: string; reason: string }>;
    };
    assert.equal(approvalBody.approvals.length, 1);
    assert.equal(approvalBody.approvals[0].action, 'terminal_command');
    assert.equal(approvalBody.approvals[0].status, 'pending');
    assert.match(approvalBody.approvals[0].reason, /禁止切换目录/);
  } finally {
    await server.close();
    await new Promise((resolve) => setTimeout(resolve, 600));
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
