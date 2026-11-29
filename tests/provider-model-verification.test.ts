import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { probeProviderModel } from '../src/core/provider-probe';
import { CostPolicy, defaultCostPolicyConfig } from '../src/core/cost-policy';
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
      provider: 'deepseek', model: 'deepseek-flash', baseUrl: `http://127.0.0.1:${providerPort}/v1`, inputPerMillionUsd: 0.15, outputPerMillionUsd: 0.6,
      source: 'fixture', effectiveAt: '2026-01-01T00:00:00Z',
    }],
  }), 'utf8');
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

test('Qwen Max pricing selects official rates by endpoint and rejects unpriced relays', () => {
  const policy = new CostPolicy(defaultCostPolicyConfig());
  const beijing = 'https://dashscope.aliyuncs.com/compatible-mode/v1';
  const singapore = 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1/chat/completions';
  assert.equal(policy.price('qwen', 'qwen-max', beijing)?.currency, 'USD');
  assert.equal(policy.price('qwen', 'qwen-max', beijing)?.unit, 'per_million_tokens');
  assert.equal(policy.price('qwen', 'qwen-max', beijing)?.cachedInputPerMillionUsd, 0.072);
  assert.equal(policy.estimateCost('qwen', 'qwen-max', 1_000_000, 1_000_000, 0, singapore), 8);
  assert.equal(policy.price('qwen', 'qwen-max', 'https://relay.example/v1'), undefined);
  assert.equal(policy.price('openai', 'qwen-max', beijing), undefined);
});

test('settings prices survive restart; an unknown price and budget limits block before fetch', { skip: process.platform !== 'win32' }, async () => {
  const baseDir = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-price-regression-'));
  let requests = 0;
  let mode = 'success';
  const providerServer = http.createServer(async (req, res) => {
    requests += 1;
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(Buffer.from(chunk));
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    assert.equal(body.max_tokens, 32);
    assert.deepEqual(body.messages, [{ role: 'user', content: 'Reply with the single word OK.' }]);
    assert.equal(body.model, 'qwen-max');
    res.writeHead(mode === 'success' ? 200 : 500, { 'content-type': 'application/json' });
    res.end(JSON.stringify(mode === 'success' ? {
      choices: [{ message: { content: 'OK' } }],
      usage: { prompt_tokens: 15, completion_tokens: 2, prompt_tokens_details: { cached_tokens: 5 } },
    } : { error: { message: 'upstream request 4012; provider error' } }));
  });
  const port = await listen(providerServer);
  const token = 'test-model-price-regression-admin-token';
  const configDir = path.join(baseDir, 'config');
  const headers = { authorization: 'Bearer ' + token, 'content-type': 'application/json' };
  let app = await startServer({ port: 0, baseDir, authToken: token, scriptedOnly: { payloads: {} } });
  const providerPath = '/api/settings/providers/provider-qwen';
  const pricePath = providerPath + '/models/qwen-default/price';
  const fetchRoute = (route: string, method = 'GET', body?: unknown) =>
    fetch(app.url + route, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const verify = async () => {
    const response = await fetchRoute(providerPath + '/test', 'POST');
    assert.equal(response.status, 200);
    return (await response.json() as any).result;
  };
  try {
    assert.equal((await verify()).connection.state, 'unconfigured');
    assert.equal((await fetchRoute(providerPath, 'PATCH', { baseUrl: `http://127.0.0.1:${port}/v1`, apiKey: 'fixture-qwen-key' })).status, 200);
    let settings = await (await fetchRoute('/api/settings')).json() as any;
    assert.equal(settings.providers.find((p: any) => p.id === 'provider-qwen').connection.state, 'unverified');
    const blocked = await verify();
    assert.equal(blocked.connection.state, 'price_blocked');
    assert.equal(blocked.connection.verification, 'none');
    assert.equal(blocked.paidCall, false);
    assert.equal(requests, 0);
    assert.equal(app.store.state.usage.length, 0);

    const price = { currency: 'CNY', inputPerMillion: 2, outputPerMillion: 8,
      cachedInputPerMillion: 1, usdPerCurrencyUnit: 0.125,
      source: 'https://example.invalid/fixture', effectiveAt: '2026-01-01' };
    assert.equal((await fetchRoute(pricePath, 'PUT', { ...price, outputPerMillion: 0 })).status, 400);
    assert.equal((await fetchRoute(pricePath, 'PUT', price)).status, 200);
    fs.writeFileSync(path.join(configDir, 'budget.json'), JSON.stringify({ dailyCostUsd: 0.000001 }));
    assert.equal((await verify()).connection.state, 'budget_blocked');
    assert.equal(requests, 0);
    fs.writeFileSync(path.join(configDir, 'budget.json'), JSON.stringify({ dailyCostUsd: 0.001 }));

    app.server.closeAllConnections();
    await app.close();
    app = await startServer({ port: 0, baseDir, authToken: token, scriptedOnly: { payloads: {} } });
    settings = await (await fetchRoute('/api/settings')).json() as any;
    const storedPrice = settings.models.find((m: any) => m.providerId === 'provider-qwen').price;
    assert.equal(storedPrice.currency, 'CNY');
    assert.equal(storedPrice.cachedInputPerMillion, 1);
    assert.equal(typeof storedPrice.updatedAt, 'string');
    const verified = await verify();
    assert.equal(verified.connection.state, 'connected');
    assert.equal(verified.usage.cachedInputTokens, 5);
    assert.equal(verified.usage.costUsd, 0.000005125);
    assert.equal(requests, 1);
    settings = await (await fetchRoute('/api/settings')).json() as any;
    assert.equal(settings.budget.spentTodayUsd, verified.usage.costUsd);
    mode = 'failed';
    const failed = await verify();
    assert.equal(failed.connection.state, 'connection_failed');
    assert.equal(failed.usage.usageStatus, 'unknown');
    assert.equal(failed.usage.costUsd, undefined);
    assert.equal(requests, 2);
  } finally {
    app.server.closeAllConnections();
    await app.close();
    await close(providerServer);
    fs.rmSync(baseDir, { recursive: true, force: true });
  }
});

test('Claude, Doubao and custom probes use their expected API protocol and explicit token limits', async () => {
  for (const kind of ['claude', 'doubao', 'custom'] as const) {
    const result = await probeProviderModel({
      kind, model: 'fixture-model', apiKey: 'fixture-key', baseUrl: 'https://example.invalid/v1',
      fetchImpl: async (endpoint, init) => {
        assert.equal(endpoint, 'https://example.invalid/v1/' + (kind === 'claude' ? 'messages' : 'chat/completions'));
        const headers = init?.headers as Record<string, string>;
        assert.equal(kind === 'claude' ? headers['x-api-key'] : headers.authorization,
          kind === 'claude' ? 'fixture-key' : 'Bearer fixture-key');
        const body = JSON.parse(init?.body as string);
        assert.equal(body.max_tokens, 32);
        return {
          ok: true, status: 200,
          text: async () => JSON.stringify(kind === 'claude' ? {
            content: [{ type: 'text', text: 'OK' }], usage: { input_tokens: 4, output_tokens: 1, cache_read_input_tokens: 2 },
          } : {
            choices: [{ message: { content: 'OK' } }], usage: { prompt_tokens: 6, completion_tokens: 1 },
          }),
        };
      },
    });
    assert.equal(result.ok, true);
    assert.equal(result.usage?.inputTokens, 6);
    assert.equal(result.usage?.outputTokens, 1);
    assert.equal(result.usage?.cachedInputTokens, kind === 'claude' ? 2 : undefined);
  }
});

test('official DeepSeek Flash pricing is available in an empty installation and never prices a relay', () => {
  const policy = new CostPolicy(defaultCostPolicyConfig());
  const price = policy.price('deepseek', 'deepseek-flash', 'https://api.deepseek.com/v1/chat/completions');
  assert.equal(price?.inputPerMillionUsd, 0.15);
  assert.equal(price?.outputPerMillionUsd, 0.6);
  assert.equal(price?.cachedInputPerMillionUsd, 0.003);
  assert.equal(price?.inputPerMillionUsdPeak, 0.3);
  assert.equal(price?.outputPerMillionUsdPeak, 1.2);
  assert.equal(price?.source, 'https://api-docs.deepseek.com/quick_start/pricing/');
  assert.equal(policy.price('deepseek', 'deepseek-flash', 'https://relay.invalid/v1'), undefined);
  assert.equal(policy.price('deepseek', 'unknown-flash', 'https://api.deepseek.com'), undefined);
});
