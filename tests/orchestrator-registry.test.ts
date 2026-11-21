import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { AutonomousOrchestrator } from '../src/core/orchestrator';
import { StateStore } from '../src/core/store';
import { ModelRegistry } from '../src/core/model-registry';

test('Orchestrator 接入 ModelRegistry：真实在线模型被写入任务 Provider，并记录路由原因', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mdc-orch-route-'));
  try {
    const store = new StateStore(path.join(dir, 'data'));
    store.load();
    const project = store.createProject({ name: 'route', rootPath: dir, baseBranch: 'main' });
    const task = store.createTask({
      id: 'task_route', projectId: project.id, taskKey: 'work-1', inputHash: 'h',
      title: '实现模块', description: '实现 src/a.ts', role: 'worker', status: 'Pending',
      priority: 1, dependsOn: [], fileClaims: ['src/a.ts'],
      acceptance: { file: process.execPath, args: ['-e', ''], display: 'node' },
      provider: 'scripted', attempts: 0, maxAttempts: 1, repairCycles: 0,
      maxRepairCycles: 1, timeoutMs: 1000, createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });
    const registry = new ModelRegistry(store, {
      deepseek: {
        health: { id: 'deepseek', kind: 'deepseek', available: true, authenticated: true, reason: 'Key' },
        model: 'deepseek-chat', quota: 'ok',
      },
      codex: {
        health: { id: 'codex', kind: 'codex', available: true, authenticated: true, reason: 'login' },
        model: 'codex-cli', quota: 'unknown',
      },
      openai: {
        health: { id: 'openai', kind: 'openai', available: false, authenticated: false, reason: '未配置' },
        model: 'gpt-4o-mini', quota: 'unknown',
      },
    });
    const orchestrator = new AutonomousOrchestrator(store, {
      baseDir: dir, registry, plannerMode: 'rules', reviewerMode: 'deterministic',
      requireRealProvider: false, allowScriptedForTests: true,
    });
    const state = { modelRoutes: [] as Array<Record<string, unknown>> };
    (orchestrator as any).assignModelProviders([task], state, 'developer');
    assert.equal(store.getTask('task_route')?.provider, 'deepseek');
    assert.equal(state.modelRoutes[0].executor, 'deepseek');
    assert.match(String(state.modelRoutes[0].reason), /strategy=auto/);

    // 跨模型 Reviewer：DeepSeek Developer 必须优先选 Codex Reviewer（额度为 ok 时）。
    const crossRegistry = new ModelRegistry(store, {
      deepseek: {
        health: { id: 'deepseek', kind: 'deepseek', available: true, authenticated: true, reason: 'Key' },
        model: 'deepseek-chat', quota: 'ok',
      },
      codex: {
        health: { id: 'codex', kind: 'codex', available: true, authenticated: true, reason: 'login' },
        model: 'codex-cli', quota: 'ok',
      },
    });
    const codexReviewer = {
      provider: 'codex' as const, model: 'codex-cli', lastUsage: { calls: 1 },
      review: async () => ({ approved: true, issues: [] }),
    };
    const crossOrchestrator = new AutonomousOrchestrator(store, {
      baseDir: dir, registry: crossRegistry, plannerMode: 'rules', reviewerMode: 'ai',
      requireRealProvider: false, allowScriptedForTests: true,
      aiReviewers: { codex: codexReviewer },
    });
    const selected = (crossOrchestrator as any).reviewerForTask(task, 'deepseek');
    assert.equal(selected?.provider, 'codex');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
