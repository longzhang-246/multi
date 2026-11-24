import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { StateStore } from '../src/core/store';
import { SettingsCenter } from '../src/core/settings-center';
import { createProjectFromInput } from '../src/management';

function tempDir(prefix = 'studio-v2-team-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test('settings v1 is migrated to schema v2 with a default team and remains idempotent', () => {
  const dir = tempDir();
  try {
    const center = new SettingsCenter(dir);
    center.updateSettings({ theme: 'system' });
    const legacy = JSON.parse(fs.readFileSync(center.file, 'utf8')) as any;
    legacy.schemaVersion = 1;
    delete legacy.teams;
    delete legacy.defaultTeamId;
    fs.writeFileSync(center.file, JSON.stringify(legacy));
    const migrated = new SettingsCenter(dir);
    const settings = migrated.settings() as any;
    assert.equal(settings.schemaVersion, 2);
    assert.ok(Array.isArray(settings.teams) && settings.teams.length >= 1);
    assert.equal(settings.defaultTeamId, 'team-default');
    assert.ok(settings.teams[0].members.length >= 1);
    const again = new SettingsCenter(dir);
    assert.equal(again.settings().defaultTeamId, settings.defaultTeamId);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('team CRUD keeps a lead, validates members, and refuses deleting the default team', () => {
  const dir = tempDir();
  try {
    const center = new SettingsCenter(dir);
    const agents = center.listAgents();
    const team = center.createTeam({
      name: '项目专用团队',
      members: [
        { agentId: agents[0].id, projectRole: 'planner', isLead: false, enabled: true, priority: 10 },
        { agentId: agents[1].id, projectRole: 'worker', isLead: false, enabled: true, priority: 9 },
      ],
    });
    assert.equal(team.members.length, 2);
    assert.equal(team.members.filter((member) => member.isLead).length, 1);
    assert.throws(() => center.createTeam({ name: '坏团队', members: [{ agentId: 'missing', projectRole: 'worker', isLead: true, enabled: true, priority: 1 }] }), /不存在/);
    assert.throws(() => center.deleteTeam(center.getDefaultTeam().id), /默认/);
    const updated = center.updateTeam(team.id, { members: [{ agentId: agents[2].id, projectRole: 'reviewer', isLead: true, enabled: true, priority: 1 }] });
    assert.equal(updated.members[0].agentId, agents[2].id);
    assert.equal(updated.members[0].isLead, true);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('project creation binds a team/lead and protects non-Git or missing source directories', () => {
  const dir = tempDir();
  const repo = path.join(dir, 'repo');
  const nonGit = path.join(dir, 'plain');
  fs.mkdirSync(repo, { recursive: true });
  fs.mkdirSync(nonGit, { recursive: true });
  try {
    execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: repo });
    execFileSync('git', ['-C', repo, 'config', 'user.name', 'V2 Test']);
    execFileSync('git', ['-C', repo, 'config', 'user.email', 'v2@test']);
    fs.writeFileSync(path.join(repo, 'README.md'), '# fixture\n');
    execFileSync('git', ['-C', repo, 'add', '-A']);
    execFileSync('git', ['-C', repo, 'commit', '-q', '-m', 'init']);
    const store = new StateStore(path.join(dir, 'data'));
    store.load();
    const center = new SettingsCenter(path.join(dir, 'data'));
    const agents = center.listAgents();
    const team = center.createTeam({ name: 'V2 Project Team', members: [
      { agentId: agents[0].id, projectRole: 'planner', isLead: true, enabled: true, priority: 1 },
      { agentId: agents[1].id, projectRole: 'worker', isLead: false, enabled: true, priority: 2 },
    ] });
    const project = createProjectFromInput(store, path.join(dir, 'data'), {
      name: 'Existing repo project', description: 'uses existing git', rootPath: repo,
      teamId: team.id, leadAgentId: agents[0].id, projectType: 'software',
    });
    assert.equal(path.resolve(project.rootPath), path.resolve(repo));
    assert.equal(project.teamId, team.id);
    assert.equal(project.leadAgentId, agents[0].id);
    assert.throws(() => createProjectFromInput(store, path.join(dir, 'data'), { name: 'plain', rootPath: nonGit }), /不是 Git 仓库/);
    assert.throws(() => createProjectFromInput(store, path.join(dir, 'data'), { name: 'missing', rootPath: path.join(dir, 'missing') }), /不存在/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
