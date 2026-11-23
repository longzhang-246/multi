'use strict';

const { app, BrowserWindow } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { setTimeout: delay } = require('node:timers/promises');

const config = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
const reopen = process.argv[3] === 'reopen';
const { name, url, evidence, profile } = config;
assert.match(url, /^http:\/\/127\.0\.0\.1:\d+$/);
fs.mkdirSync(profile, { recursive: true });
app.setPath('userData', profile);
app.setPath('sessionData', profile);
const file = (suffix) => path.join(evidence, name + '-' + suffix);
const report = { electron: process.versions.electron, pid: process.pid, profile, guards: config.guards, requests: [], flows: [] };

async function wait(check, label) {
  for (let attempt = 0; attempt < 200; attempt += 1) {
    const value = await check();
    if (value) return value;
    await delay(100);
  }
  throw new Error('Timed out: ' + label);
}

app.whenReady().then(async () => {
  let win;
  try {
    win = new BrowserWindow({ width: 1440, height: 900, webPreferences: { sandbox: true } });
    win.removeMenu();
    const wc = win.webContents;
    await win.loadURL(url);
    wc.debugger.attach('1.3');
    const command = (method, params) => wc.debugger.sendCommand(method, params);
    const js = (code) => wc.executeJavaScript(code);
    const read = async (route) => {
      const response = await fetch(url + '/api/' + route);
      assert.equal(response.status, 200, route);
      return response.json();
    };
    await command('Network.enable');
    const requests = new Map();
    wc.debugger.on('message', (_event, method, data) => {
      if (method === 'Network.requestWillBeSent' && data.request.method === 'POST') {
        const request = { path: new URL(data.request.url).pathname };
        report.requests.push(request);
        requests.set(data.requestId, request);
      }
      if (method === 'Network.responseReceived' && requests.has(data.requestId)) {
        requests.get(data.requestId).status = data.response.status;
      }
    });
    const click = async (selector, count = 1) => {
      const position = await js(`(() => {
        const element = document.querySelector(${JSON.stringify(selector)});
        if (!element) throw new Error('Missing click target');
        element.scrollIntoView({ block: 'center' });
        const rect = element.getBoundingClientRect();
        return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
      })()`);
      for (let index = 1; index <= count; index += 1) {
        for (const type of ['mousePressed', 'mouseReleased']) {
          await command('Input.dispatchMouseEvent', { ...position, type, button: 'left', clickCount: index });
        }
      }
    };
    const visibleText = (selector, value) => js(`document.querySelector(${JSON.stringify(selector)})?.textContent.includes(${JSON.stringify(value)})`);
    const see = (selector, value) => wait(() => visibleText(selector, value), value);
    const screenshot = async (suffix) => {
      await js('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
      await delay(350);
      assert.equal(await js('document.querySelector("#management").hidden'), false);
      fs.writeFileSync(file(suffix + '.png'), (await wc.capturePage()).toPNG());
    };
    const detail = (id) => read('tasks/' + id);
    const timeline = () => js('[...document.querySelectorAll(".management-timeline li")].map(li => ({ text: li.innerText, progress: li.dataset.progress }))');
    const refresh = () => click('[data-action="reload"]');
    const reopenTask = async (id) => {
      await win.loadURL(url + '/#development-tasks?id=' + id);
    };
    const snapshot = (result) => ({
      task: result.task, orchestration: result.orchestration, approvals: result.ruleApprovals,
      runs: result.runs, repairs: result.repairs, reviews: result.reviews, tests: result.tests,
      repairTests: result.repairTests, events: result.events,
    });

    if (reopen) {
      const previous = JSON.parse(fs.readFileSync(file('exercise.json'), 'utf8'));
      assert.notEqual(previous.pid, process.pid);
      for (const flow of previous.flows) {
        await reopenTask(flow.taskId);
        await see('.management-approval', flow.decision === 'approve' ? '已批准' : '已拒绝');
        const stored = await detail(flow.taskId);
        assert.equal(stored.ruleApprovals[0].status, flow.final.approvals[0].status);
        assert.deepEqual(stored.runs.map((run) => run.id), flow.final.runs.map((run) => run.id));
        await screenshot(flow.decision + '-after-restart');
        report.flows.push({ taskId: flow.taskId, status: stored.task.status, approval: stored.ruleApprovals[0] });
      }
    } else for (const [index, project] of config.cases.entries()) {
      const flow = { project: project.id };
      report.flows.push(flow);
      await click('.nav a[href="#overview"]');
      await wait(() => js(`[...document.querySelector('#homeProject').options].some(option => option.value === ${JSON.stringify(project.id)})`), 'project selector');
      await js(`document.querySelector('#homeProject').value = ${JSON.stringify(project.id)}`);
      await click('#homeGoal');
      await command('Input.insertText', { text: '修改 app.js，验证自动开发流程' });
      await click('#homeStartTask');
      const task = await wait(async () => (await read('tasks?projectId=' + project.id)).items.find((item) => item.title.includes('app.js')), 'created worker task');
      flow.taskId = task.id;
      await click('.nav a[href="#development-tasks"]');
      if (name === 'approval') {
        await wait(async () => (await detail(task.id)).ruleApprovals.some((approval) => approval.status === 'pending'), 'real pending approval');
        await click('[data-group="waiting"]');
        await see('#managementResults', '等待审批');
        if (!index) await screenshot('waiting-list');
      }
      await wait(() => js(`Boolean(document.querySelector('[data-action="task"][data-id="${task.id}"]'))`), 'task row');
      await click(`[data-action="task"][data-id="${task.id}"]`);

      if (name === 'approval') {
        const approve = index === 0;
        flow.decision = approve ? 'approve' : 'deny';
        await see('.management-approval', '风险等级 高');
        await see('.management-approval', '修改测试项目文件前');
        flow.pending = snapshot(await detail(task.id));
        assert.equal(flow.pending.runs.length, 0);
        if (approve) await screenshot('pending-risk');
        await click('[data-action="' + (approve ? 'approve' : 'deny') + '-rule"]', 2);
        await see('.management-approval', approve ? '已批准' : '已拒绝');
        const final = await wait(async () => {
          const data = await detail(task.id);
          return data.orchestration?.finishedAt && data;
        }, 'approval execution end');
        assert.equal(final.ruleApprovals.length, 1);
        assert.equal(final.ruleApprovals[0].status, approve ? 'approved' : 'denied');
        assert.equal(final.task.status, approve ? 'Completed' : 'Blocked');
        assert.equal(final.runs.length, approve ? 1 : 0);
        const launches = final.events.filter((event) => event.type === 'fallback_attempt' && event.data.phase === 'started');
        assert.equal(launches.length, approve ? 1 : 0);
        if (approve) assert.ok(launches[0].data.workerId);
        assert.equal(report.requests.filter((request) => request.path.includes(final.ruleApprovals[0].approvalId)).length, 1);
        const repeated = await fetch(url + '/api/rules/approvals/' + final.ruleApprovals[0].approvalId + '/' + (approve ? 'deny' : 'approve'), {
          method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}',
        });
        assert.equal(repeated.status, 404);
        flow.duplicateDecisionStatus = repeated.status;
        await wc.reload();
        await see('.management-approval', approve ? '已批准' : '已拒绝');
        if (!approve) await see('.management-task-heading', '受阻');
        await screenshot(flow.decision + '-result');
        flow.final = snapshot(await detail(task.id));
      } else {
        await see('.management-task-heading', task.title);
        const active = await wait(async () => {
          const data = await detail(task.id);
          return data.repairs[0]?.status === 'Running' && data;
        }, 'real running Fixer');
        flow.running = snapshot(active);
        await refresh();
        await see('.management-task-summary', '正在处理修复任务');
        flow.duringTimeline = await timeline();
        assert.equal(flow.duringTimeline[4].progress, 'started');
        await screenshot('running');
        const final = await wait(async () => {
          const data = await detail(task.id);
          return data.orchestration?.finishedAt && data;
        }, 'repair orchestration end');
        const pass = name === 'fix-pass';
        assert.equal(final.tests[0].passed, false);
        assert.equal(final.repairs[0].status, pass ? 'Completed' : 'Failed');
        assert.equal(final.repairTests.at(-1).passed, pass);
        assert.equal(final.orchestration.status, pass ? 'completed' : 'failed');
        const fix = await detail(final.repairs[0].id);
        assert.equal(fix.runs.length, 1);
        flow.fixer = snapshot(fix);
        const workspace = fix.runs[0].workspacePath;
        flow.fixerFile = fs.readFileSync(path.join(workspace, 'app.js'), 'utf8');
        assert.equal(flow.fixerFile, pass ? 'module.exports = 2;\n' : 'module.exports = 3;\n');
        flow.fixerDiff = execFileSync('git', ['diff', pass ? 'HEAD^' : 'HEAD', '--', 'app.js'], { cwd: workspace, encoding: 'utf8' });
        assert.match(flow.fixerDiff, pass ? /\+module\.exports = 2/ : /\+module\.exports = 3/);
        if (pass) {
          assert.ok(final.reviews.some((review) => review.taskId === fix.task.id && review.approved));
          assert.equal(final.orchestration.reportSummary.integration.test.exitCode, 0);
        } else {
          assert.match(final.orchestration.error, /修复任务未通过/);
          assert.ok(!final.orchestration.reportSummary.integration?.attempted);
          assert.ok(!final.orchestration.events.some((event) => event.stage === 'integrate' && event.status === 'started'));
        }
        await wc.reload();
        await see('.management-task-summary', pass ? '集成验收通过' : '交付已停止');
        flow.finalTimeline = await timeline();
        assert.equal(flow.finalTimeline[4].progress, pass ? 'completed' : 'failed');
        assert.equal(flow.finalTimeline[5].progress, pass ? 'completed' : 'failed');
        await screenshot('result');
        flow.final = snapshot(final);
      }
    }
    report.ok = true;
  } catch (error) {
    report.error = error.stack;
    console.error(error);
  } finally {
    win?.destroy();
    fs.writeFileSync(file((reopen ? 'reopen' : 'exercise') + '.json'), JSON.stringify(report, null, 2));
    app.exit(report.ok ? 0 : 1);
  }
});
