import test from 'node:test';
import assert from 'node:assert/strict';
import { ROLE_CATALOG, ROLE_IDS } from '../src/core/role-catalog';
import { ROLE_DEFINITIONS } from '../src/core/ai-exam';
import { ROLE_PERMISSION_CAPS } from '../src/core/agent-permissions';
import { ROLE_PERMISSIONS } from '../src/core/multi3/agents';

test('role catalog covers command, architecture, development, test, UI, review and clerk jobs', () => {
  const labels = new Set(ROLE_CATALOG.map((role) => role.label));
  for (const label of ['总指挥', '架构师', '主力开发工程师', '测试工程师', 'UI 设计师', '独立审查员', '文员']) {
    assert.ok(labels.has(label), 'missing role label: ' + label);
  }
  for (const role of ROLE_CATALOG) {
    assert.ok(ROLE_PERMISSION_CAPS[role.id], 'missing permission cap: ' + role.id);
    assert.ok(ROLE_PERMISSIONS[role.id], 'missing Multi3 permission mapping: ' + role.id);
    for (const permission of ROLE_PERMISSION_CAPS[role.id]) {
      assert.ok(ROLE_PERMISSION_CAPS[role.executionRole].includes(permission), 'role cap widened: ' + role.id + ':' + permission);
    }
  }
  const examIds = new Set(ROLE_DEFINITIONS.map((role) => role.roleId));
  for (const id of ['commander', 'architect', 'lead_developer', 'tester', 'reviewer', 'ui_designer', 'clerk']) {
    assert.ok(examIds.has(id as any), 'missing exam role: ' + id);
  }
  assert.equal(ROLE_PERMISSION_CAPS.ui_designer.includes('terminal'), false);
  assert.equal(ROLE_PERMISSION_CAPS.clerk.includes('file.write'), false);
  assert.ok(ROLE_IDS.includes('ui_designer'));
});
