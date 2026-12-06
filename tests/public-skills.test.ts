import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { SettingsCenter } from '../src/core/settings-center';

test('public skills include Apple Design by default and are injected when enabled', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'multi-public-skills-'));
  try {
    const center = new SettingsCenter(dir);
    const apple = center.settings().publicSkills.find((skill) => skill.id === 'skill_apple_design');
    assert.ok(apple);
    assert.equal(apple.enabled, true);
    assert.match(apple.content, /setPointerCapture/);
    assert.match(apple.content, /prefers-reduced-motion/);
    assert.match(center.publicSkillsPrompt(), /公共技能/);
    assert.match(center.publicSkillsPrompt(), /Apple Design/);

    const custom = {
      id: 'skill_custom', name: '自定义规则', category: '通用', description: 'test',
      content: '先读文件再修改。', enabled: true,
      createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
    };
    center.updateSettings({ publicSkills: [{ ...apple, enabled: false }, custom] });
    assert.equal(center.publicSkillsPrompt().includes('Apple Design'), false);
    assert.match(center.publicSkillsPrompt(), /自定义规则/);
    const reopened = new SettingsCenter(dir);
    assert.equal(reopened.settings().publicSkills.find((skill) => skill.id === 'skill_apple_design')?.enabled, false);
    assert.equal(reopened.settings().publicSkills.find((skill) => skill.id === 'skill_custom')?.content, '先读文件再修改。');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
