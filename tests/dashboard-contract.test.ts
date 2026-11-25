import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

test('Dashboard contract：成本/Usage/月度预算面板与加载函数存在', () => {
  const html = fs.readFileSync(path.join(process.cwd(), 'legacy-dashboard', 'index.html'), 'utf8');
  const js = fs.readFileSync(path.join(process.cwd(), 'legacy-dashboard', 'app.js'), 'utf8');
  for (const id of ['costModels', 'costHistory', 'monthlyBudgetBody', 'usageDetail', 'modelRoutes', 'priceHistory']) {
    assert.match(html, new RegExp(`id="${id}"`));
  }
  for (const fn of ['renderCostModels', 'loadCostHistory', 'loadUsageDetails', 'renderMonthlyBudget', 'loadModelRoutes']) {
    assert.match(js, new RegExp(`function ${fn}|async function ${fn}`));
  }
  assert.match(js, /loadCostHistory\(\)/);
  assert.match(js, /loadUsageDetails\(\)/);
  assert.match(js, /Monthly budget not configured/);
});

test('V1.2 DevOps workspace requires explicit goal and execution confirmation', () => {
  const html = fs.readFileSync(path.join(process.cwd(), 'legacy-dashboard', 'index.html'), 'utf8');
  const js = fs.readFileSync(path.join(process.cwd(), 'legacy-dashboard', 'command.js'), 'utf8');
  assert.match(html, /id="devopsGoal"/);
  assert.match(html, /id="devopsConfirm"/);
  assert.match(js, /devopsConfirm/);
  assert.match(js, /Enter a development goal first|请先输入开发需求/);
});
