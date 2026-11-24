import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { probeProviderModel } from '../src/core/provider-probe';
import { startServer } from '../src/server';

function listen(server: http.Server): Promise<number> {
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => {
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('no local address');
    resolve(address.port);
  }));
}

async function close(server: http.Server): Promise<void> {
  await new Promise<void>((resolve) => server.close(() => resolve()));
}

test('real model probe uses the saved endpoint/model/key and requires a completion choice', async () => {
  const key = 'fixture-provider-probe-key-never-print';
  let captured: { url?: string; authorization?: string; model?: string } = {};
  const providerServer = http.createServer(async (req, res) => {
    captured.url = req.url;
    captured.authorization = String(req.headers.authorization || '');
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(Buffer.from(chunk));
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    captured.model = body.model;
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({
      choices: [{ message: { role: 'assistant', content: 'OK' }, finish_reason: 'stop' }],
      usage: { prompt_tokens: 8, completion_tokens: 1, total_tokens: 9 },
    }));
  });
  const port = await listen(providerServer);
  try {
    const result = await probeProviderModel({
      kind: 'deepseek',
      apiKey: key,
      model: 'deepseek-flash',
      baseUrl: `http://127.0.0.1:${port}/v1`,
    });
    assert.equal(result.ok, true);
    assert.equal(result.httpStatus, 200);
    assert.equal(captured.url, '/v1/chat/completions');
    assert.equal(captured.authorization, `Bearer ${key}`);
    assert.equal(captured.model, 'deepseek-flash');
    assert.equal(result.usage?.totalTokens, 9);
    assert.ok(!JSON.stringify(result).includes(key));
  } finally {
    await close(providerServer);
  }
});

test('real model probe returns HTTP 401 and a redacted error, never a key', async () => {
  const key = 'fixture-provider-probe-key-must-be-redacted';
  const providerServer = http.createServer((_req, res) => {
    res.writeHead(401, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ error: { message: `invalid credential ${key}` } }));
  });
  const port = await listen(providerServer);
  try {
    const result = await probeProviderModel({
      kind: 'openai', apiKey: key, model: 'gpt-6.2-sol', baseUrl: `http://127.0.0.1:${port}/v1`,
    });
    assert.equal(result.ok, false);
    assert.equal(result.httpStatus, 401);
    assert.match(result.reason || '', /HTTP 401/);
    assert.doesNotMatch(result.reason || '', new RegExp(key));
  } finally {
    await close(providerServer);
  }
});

test('provider test route persists HTTP 401 as auth_failed and never returns the key', { skip: process.platform !== 'win32' }, async () => {
  const baseDir = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-provider-probe-401-'));
  const outputConfig = path.join(baseDir, 'config');
  fs.mkdirSync(outputConfig, { recursive: true });
  fs.writeFileSync(path.join(outputConfig, 'cost-policy.json'), JSON.stringify({
    enabled: true, daily: { costUsd: 5 }, providers: {}, models: {}, warningPercent: [80],
    routing: { mode: 'auto', allowFallback: false, unknownPricePenalty: 5 },
    prices: [{ provider: 'openai', model: 'gpt-6.2-sol', inputPerMillionUsd: 2, outputPerMillionUsd: 10, source: 'fixture', effectiveAt: '2026-01-01T00:00:00Z' }],
  }), 'utf8');
  const key = 'fixture-provider-route-key-401-secret';
  const providerServer = http.createServer((_req, res) => {
    res.writeHead(401, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ error: { message: `invalid credential ${key}` } }));
  });
  const providerPort = await listen(providerServer);
  const token = 'fixture-provider-route-token-401-characters';
  const app = await startServer({ port: 0, baseDir, authToken: token, scriptedOnly: { payloads: {} } });
  try {
    const headers = { authorization: 'Bearer ' + token, 'content-type': 'application/json' };
    const patch = await fetch(`${app.url}/api/settings/providers/provider-openai`, {
      method: 'PATCH', headers,
      body: JSON.stringify({ baseUrl: `http://127.0.0.1:${providerPort}/v1`, apiKey: key }),
    });
    assert.equal(patch.status, 200);
    const response = await fetch(`${app.url}/api/settings/providers/provider-openai/test`, { method: 'POST', headers });
    assert.equal(response.status, 200);
    const payload = await response.json() as { result: {
      ok: boolean; paidCall: boolean; httpStatus: number; error?: string;
      connection: { state: string; verification: string; modelCallVerified: boolean };
    } };
    assert.equal(payload.result.ok, false);
    assert.equal(payload.result.paidCall, true);
    assert.equal(payload.result.httpStatus, 401);
    assert.match(payload.result.error || '', /HTTP 401/);
    assert.equal(payload.result.connection.state, 'auth_failed');
    assert.equal(payload.result.connection.verification, 'model_call');
    assert.equal(payload.result.connection.modelCallVerified, false);
    assert.ok(!JSON.stringify(payload).includes(key));
  } finally {
    app.server.closeAllConnections();
    await app.close();
    await close(providerServer);
    fs.rmSync(baseDir, { recursive: true, force: true });
  }
});

test('provider test route performs a real request, persists verified state, and uses the saved key', { skip: process.platform !== 'win32' }, async () => {
  const baseDir = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-provider-probe-http-'));
  const outputConfig = path.join(baseDir, 'config');
  fs.mkdirSync(outputConfig, { recursive: true });
  fs.writeFileSync(path.join(outputConfig, 'cost-policy.json'), JSON.stringify({
    enabled: true,
    daily: { costUsd: 5 },
    providers: {},
    models: {},
    warningPercent: [80],
    routing: { mode: 'auto', allowFallback: false, unknownPricePenalty: 5 },
    prices: [{
      provider: 'deepseek', model: 'deepseek-flash', inputPerMillionUsd: 0.15, outputPerMillionUsd: 0.6,
      source: 'fixture', effectiveAt: '2026-01-01T00:00:00Z',
    }],
  }), 'utf8');
  const key = 'fixture-provider-route-key-never-print';
  let capturedAuth = '';
  let capturedModel = '';
  const providerServer = http.createServer(async (req, res) => {
    capturedAuth = String(req.headers.authorization || '');
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(Buffer.from(chunk));
    capturedModel = JSON.parse(Buffer.concat(chunks).toString('utf8')).model;
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ choices: [{ message: { content: 'OK' }, finish_reason: 'stop' }] }));
  });
  const providerPort = await listen(providerServer);
  const token = 'fixture-provider-route-token-32-characters';
  const app = await startServer({ port: 0, baseDir, authToken: token, scriptedOnly: { payloads: {} } });
  try {
    const headers = { authorization: 'Bearer ' + token, 'content-type': 'application/json' };
    const patch = await fetch(`${app.url}/api/settings/providers/provider-deepseek`, {
      method: 'PATCH', headers,
      body: JSON.stringify({ baseUrl: `http://127.0.0.1:${providerPort}/v1`, apiKey: key }),
    });
    assert.equal(patch.status, 200);
    assert.ok(!(await patch.text()).includes(key));

    const response = await fetch(`${app.url}/api/settings/providers/provider-deepseek/test`, { method: 'POST', headers });
    assert.equal(response.status, 200);
    const payload = await response.json() as { result: {
      ok: boolean; paidCall: boolean; httpStatus: number; error?: string;
      connection: { state: string; verification: string; modelCallVerified: boolean };
    } };
    assert.equal(payload.result.ok, true);
    assert.equal(payload.result.paidCall, true);
    assert.equal(payload.result.httpStatus, 200);
    assert.equal(payload.result.connection.state, 'connected');
    assert.equal(payload.result.connection.verification, 'model_call');
    assert.equal(payload.result.connection.modelCallVerified, true);
    assert.equal(capturedAuth, `Bearer ${key}`);
    assert.equal(capturedModel, 'deepseek-flash');
    assert.ok(!JSON.stringify(payload).includes(key));

    const settings = await fetch(`${app.url}/api/settings`, { headers: { authorization: 'Bearer ' + token } });
    const body = await settings.json() as { providers: Array<{ id: string; connection: { state: string } }> };
    assert.equal(body.providers.find((provider) => provider.id === 'provider-deepseek')?.connection.state, 'connected');
  } finally {
    app.server.closeAllConnections();
    await app.close();
    await close(providerServer);
    fs.rmSync(baseDir, { recursive: true, force: true });
  }
});
