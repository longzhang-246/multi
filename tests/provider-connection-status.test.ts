import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { SettingsCenter } from '../src/core/settings-center';
import { providerConnection } from '../src/core/provider-connection-status';
import { OpenAiGptProvider } from '../src/core/supervisor/gpt-supervisor';
import { ProviderHealth } from '../src/core/types';
import { startServer } from '../src/server';

test('configuration, list access and CLI login represent different evidence', () => {
  assert.equal(providerConnection('deepseek', { savedKey: false, environmentConfigured: false }).state, 'unconfigured');
  for (const kind of ['deepseek', 'qwen'] as const) {
    const health: ProviderHealth = { id: kind, kind, available: true, authenticated: true };
    assert.deepEqual(providerConnection(kind, { savedKey: false, environmentConfigured: true, health }), {
      state: 'unverified', source: 'environment', verification: 'none', modelCallVerified: false,
    });
  }
  const openai: ProviderHealth = { id: 'openai', kind: 'openai', available: true, authenticated: true };
  assert.deepEqual(providerConnection('openai', { savedKey: true, environmentConfigured: true, health: openai }), {
    state: 'unverified', source: 'environment_and_windows', verification: 'model_list', modelCallVerified: false,
  });
  const cli: ProviderHealth = { id: 'codex', kind: 'codex', available: true, authenticated: true };
  assert.deepEqual(providerConnection('codex', { savedKey: false, environmentConfigured: false, health: cli }), {
    state: 'connected', source: 'cli', verification: 'cli_login', modelCallVerified: false,
  });
  assert.equal(providerConnection('codex', { savedKey: false, environmentConfigured: false,
    health: { ...cli, authenticated: false } }).state, 'unconfigured');
  assert.notEqual(providerConnection('codex', { savedKey: false, environmentConfigured: false, health: cli, isolated: true }).state, 'connected');
});

test('mocked OpenAI list authentication failure stays distinct from successful generations and saved credentials', async () => {
  const key = 'mock-key-do-not-disclose';
  for (const status of [401, 503]) {
    const adapter = new OpenAiGptProvider({ apiKey: key, fetchImpl: async (url, options) => {
      assert.match(url, /\/models$/);
      assert.equal(options?.method, 'GET');
      return { ok: false, status, text: async () => key };
    } });
    const observed = await adapter.checkConnection();
    assert.doesNotMatch(observed.reason, /mock-key/);
    const outcome = providerConnection('openai', { savedKey: true, environmentConfigured: true,
      health: { id: 'openai', kind: 'openai', ...observed } });
    assert.equal(outcome.state, status === 401 ? 'auth_failed' : 'connection_failed');
    assert.equal(outcome.source, 'environment_and_windows');
    assert.equal(outcome.modelCallVerified, false);
  }
});

test('Windows DPAPI persists an opaque key and proves readability with a fresh settings instance', { skip: process.platform !== 'win32' }, () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-dpapi-check-'));
  try {
    const key = 'fixture-unique-no-real-credential-A8vJ';
    const initial = new SettingsCenter(directory);
    const provider = initial.createProvider({ name: 'DPAPI fixture', kind: 'deepseek' }, key);
    const content = fs.readFileSync(initial.file, 'utf8');
    assert.ok(JSON.parse(content).providers.find((row: { id: string }) => row.id === provider.id).apiKeyCipher);
    assert.ok(!content.includes(key));
    assert.ok(!JSON.stringify(provider).includes('apiKeyCipher'));
    const restarted = new SettingsCenter(directory);
    assert.equal(restarted.testProvider(provider.id).storage, 'readable');
    const damaged = JSON.parse(content);
    damaged.providers.find((row: { id: string }) => row.id === provider.id).apiKeyCipher = 'invalid';
    fs.writeFileSync(initial.file, JSON.stringify(damaged));
    assert.equal(new SettingsCenter(directory).testProvider(provider.id).storage, 'unreadable');
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test('local session HTTP 401 prevents settings save; authorized isolated status is not online', async () => {
  const baseDir = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-provider-http-check-'));
  const token = 'fixture-local-session-token-32-characters';
  const server = await startServer({ port: 0, baseDir, authToken: token, scriptedOnly: { payloads: {} } });
  try {
    const url = server.url + '/api/settings';
    const failed = await fetch(url + '/providers/provider-deepseek', {
      method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'Unauthorized edit' }),
    });
    assert.equal(failed.status, 401);
    if (process.platform === 'win32') {
      const headers = { authorization: 'Bearer ' + token, 'content-type': 'application/json' };
      const key = 'local-authenticated-fixture-not-a-real-key';
      const saved = await fetch(url + '/providers/provider-deepseek', { method: 'PATCH', headers, body: JSON.stringify({ apiKey: key }) });
      assert.equal(saved.status, 200);
      assert.ok(!(await saved.text()).includes(key));
      const check = await fetch(url + '/providers/provider-deepseek/test', { method: 'POST', headers });
      assert.equal(check.status, 200);
      const result = await check.json() as { result: { storage: string; paidCall: boolean; connection: { state: string } } };
      assert.equal(result.result.storage, 'readable');
      assert.equal(result.result.connection.state, 'unverified');
      assert.equal(result.result.paidCall, false);
    }
    const response = await fetch(url, { headers: { authorization: 'Bearer ' + token } });
    assert.equal(response.status, 200);
    const body = await response.json() as { providers: Array<{ name: string; kind: string; connection: { state: string } }>;
      providerConnections: Record<string, { state: string }> };
    assert.ok(body.providers.every((provider) => provider.name !== 'Unauthorized edit'));
    assert.equal(body.providerConnections.codex.state, 'unverified');
    for (const provider of body.providers.filter((item) => item.kind !== 'scripted')) {
      assert.equal(provider.connection.state, body.providerConnections[provider.kind].state);
      assert.notEqual(provider.connection.state, 'connected');
    }
  } finally {
    server.server.closeAllConnections();
    await server.close();
    fs.rmSync(baseDir, { recursive: true, force: true });
  }
});
