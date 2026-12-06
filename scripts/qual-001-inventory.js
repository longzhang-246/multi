#!/usr/bin/env node
'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { SettingsCenter } = require('../dist/src/core/settings-center.js');

const root = path.resolve(__dirname, '..');
const outPath = path.join(root, 'docs', 'evidence', 'qual-001-ai-inventory.json');
const settingsPath = path.join(process.env.APPDATA, 'Multi-AI Studio', 'studio', 'data', 'settings.json');
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'qual-001-inventory-'));
fs.copyFileSync(settingsPath, path.join(temp, 'settings.json'));
const settings = new SettingsCenter(temp);
const data = settings.settings();

const executionMode = (kind, name) => /cli/i.test(String(name || '')) || ['codex', 'workbuddy'].includes(String(kind).toLowerCase()) ? 'cli' : 'api';
const providers = data.providers.map((provider) => ({
  providerId: provider.id,
  kind: provider.kind,
  name: provider.name,
  enabled: Boolean(provider.enabled),
  hasKey: Boolean(provider.hasKey),
  executionMode: executionMode(provider.kind, provider.name),
  baseUrl: provider.baseUrl || null,
  models: provider.models.map((model) => ({
    modelRecordId: model.id,
    modelId: model.modelId,
    enabled: Boolean(model.enabled),
    default: Boolean(model.default),
    roles: model.roles || [],
    contextLimit: model.contextLimit || null,
    strengths: model.strengths || [],
  })),
}));

const agents = data.agents.map((agent) => {
  const provider = providers.find((item) => item.providerId === agent.providerId);
  const model = provider?.models.find((item) => item.modelRecordId === agent.modelId || item.modelId === agent.modelId);
  return {
    agentId: agent.id,
    name: agent.name,
    role: agent.role,
    providerId: agent.providerId,
    providerKind: provider?.kind || null,
    executionMode: provider?.executionMode || null,
    modelRecordId: agent.modelId,
    modelId: model?.modelId || null,
    lifecycle: agent.lifecycle,
    capabilities: agent.capabilities || [],
    permissions: agent.permissions || [],
    autoJoin: Boolean(agent.autoJoin),
    version: agent.version,
    testPassed: Boolean(agent.test?.passed),
    testAt: agent.test?.testedAt || null,
  };
});

const units = [];
for (const provider of providers) {
  for (const model of provider.models) {
    const matching = agents.filter((agent) => agent.providerId === provider.providerId && (agent.modelRecordId === model.modelRecordId || agent.modelId === model.modelId));
    units.push({
      examUnitId: `${provider.providerId}::${model.modelRecordId}::${provider.executionMode}`,
      providerId: provider.providerId,
      providerKind: provider.kind,
      executionMode: provider.executionMode,
      modelRecordId: model.modelRecordId,
      modelId: model.modelId,
      modelEnabled: model.enabled,
      providerEnabled: provider.enabled,
      agentIds: matching.map((agent) => agent.agentId),
      agentNames: matching.map((agent) => agent.name),
      anyAgentEnabled: matching.some((agent) => agent.lifecycle === 'ENABLED'),
    });
  }
}

const missingProviderRefs = agents.filter((agent) => !providers.some((provider) => provider.providerId === agent.providerId));
const missingModelRefs = agents.filter((agent) => !units.some((unit) => unit.providerId === agent.providerId && (unit.modelRecordId === agent.modelRecordId || unit.modelId === agent.modelId)));
const summary = {
  providerCount: providers.length,
  enabledProviderCount: providers.filter((provider) => provider.enabled).length,
  providerKinds: [...new Set(providers.map((provider) => provider.kind))],
  modelUnitCount: units.length,
  enabledModelUnitCount: units.filter((unit) => unit.providerEnabled && unit.modelEnabled).length,
  disabledModelUnitCount: units.filter((unit) => !unit.providerEnabled || !unit.modelEnabled).length,
  agentCount: agents.length,
  enabledAgentCount: agents.filter((agent) => agent.lifecycle === 'ENABLED').length,
  disabledAgentCount: agents.filter((agent) => agent.lifecycle !== 'ENABLED').length,
  executionModes: [...new Set(providers.map((provider) => provider.executionMode))],
  missingProviderRefs: missingProviderRefs.map((agent) => agent.agentId),
  missingModelRefs: missingModelRefs.map((agent) => agent.agentId),
  agentRoles: agents.reduce((result, agent) => { result[agent.role] = (result[agent.role] || 0) + 1; return result; }, {}),
};
const inventory = {
  schemaVersion: 1,
  generatedAt: new Date().toISOString(),
  source: 'SettingsCenter.settings()',
  summary,
  providers,
  agents,
  teams: data.teams.map((team) => ({ teamId: team.id, name: team.name, members: team.members })),
  examUnits: units,
};
fs.mkdirSync(path.dirname(outPath), { recursive: true });
fs.writeFileSync(outPath, JSON.stringify(inventory, null, 2));
fs.rmSync(temp, { recursive: true, force: true });
console.log(JSON.stringify({ outPath, summary }, null, 2));
