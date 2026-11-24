import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { startServer } from '../src/server';

function listen(server: http.Server): Promise<number> {
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => {
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('no address');
    resolve(address.port);
  }));
}

test('project chat invokes the lead agent with the saved provider and persists the reply', { skip: process.platform !== 'win32' }, async () => {
  const baseDir = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-v2-chat-live-'));
  const configDir = path.join(baseDir, 'config');
  fs.mkdirSync(configDir, { recursive: true });
  fs.writeFileSync(path.join(configDir, 'cost-policy.json'), JSON.stringify({
    enabled: true, daily: { costUsd: 5 }, providers: {}, models: {}, warningPercent: [80],
    routing: { mode: 'auto', allowFallback: false, unknownPricePenalty: 5 },
    prices: [{ provider: 'deepseek', model: 'deepseek-flash', inputPerMillionUsd: 0.15, outputPerMillionUsd: 0.6, source: 'fixture', effectiveAt: '2026-01-01T00:00:00Z' }],
  }), 'utf8');
  const key = 'fixture-project-chat-key-secret';
  let capturedAuth = '';
  let capturedModel = '';
  const providerServer = http.createServer(async (req, res) => {
    capturedAuth = String(req.headers.authorization || '');
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(Buffer.from(chunk));
    capturedModel = JSON.parse(Buffer.concat(chunks).toString('utf8')).model;
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content: 'The project is on track.' }, finish_reason: 'stop' }],
      usage: { prompt_tokens: 12, completion_tokens: 6, total_tokens: 18 } }));
  });
  const providerPort = await listen(providerServer);
  const token = 'fixture-project-chat-token-32-characters';
  const app = await startServer({ port: 0, baseDir, authToken: token });
  try {
    const auth = { authorization: 'Bearer ' + token, 'content-type': 'application/json' };
    const patch = await fetch(`${app.url}/api/settings/providers/provider-deepseek`, {
      method: 'PATCH', headers: auth, body: JSON.stringify({ baseUrl: `http://127.0.0.1:${providerPort}/v1`, apiKey: key }),
    });
    assert.equal(patch.status, 200);
    const created = await fetch(`${app.url}/api/projects`, {
      method: 'POST', headers: auth, body: JSON.stringify({ name: 'Chat Project' }),
    });
    assert.equal(created.status, 201);
    const project = (await created.json() as any).project;
    const conversations = await fetch(`${app.url}/api/projects/${project.id}/conversations`, { headers: auth });
    const conversation = (await conversations.json() as any).conversations[0];
    const sent = await fetch(`${app.url}/api/projects/${project.id}/conversations/${conversation.id}/messages`, {
      method: 'POST', headers: auth,
      body: JSON.stringify({ content: 'What is the current status?', respond: true }),
    });
    assert.equal(sent.status, 201);
    const payload = await sent.json() as any;
    assert.equal(payload.reply.messageType, 'agent_message');
    assert.match(payload.reply.content, /project is on track/);
    assert.equal(capturedAuth, `Bearer ${key}`);
    assert.equal(capturedModel, 'deepseek-flash');
    assert.ok(!JSON.stringify(payload).includes(key));
    const messages = await fetch(`${app.url}/api/projects/${project.id}/conversations/${conversation.id}/messages`, { headers: auth });
    const body = await messages.json() as any;
    assert.equal(body.messages.length, 2);
    assert.equal(body.messages[1].senderAgentId, 'agent-planner');
  } finally {
    app.server.closeAllConnections();
    await app.close();
    await new Promise<void>((resolve) => providerServer.close(() => resolve()));
    fs.rmSync(baseDir, { recursive: true, force: true });
  }
});
