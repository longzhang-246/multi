'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn, execFileSync } = require('node:child_process');
const { once } = require('node:events');
const { setTimeout: delay } = require('node:timers/promises');
const repo = path.resolve(__dirname, '..');

async function driver() {
  const evidence = path.resolve(process.argv[2]);
  const baseline = process.argv[3];
  const baseDir = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-ui06-'));
  const dataDir = path.join(baseDir, 'data');
  const { startServer } = require(path.join(baseline || repo, 'dist/src/server'));
  const server = await startServer({ port: 0, baseDir, dataDir, dashboardDir: path.join(baseline || repo, 'dashboard'),
    scriptedOnly: { payloads: { 'src/ui06-health.js': 'module.exports = true;\n' }, workerMode: true } });
  let projectId;
  if (!baseline) {
    const response = await fetch(server.url + '/api/projects', { method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'UI-06 Scripted' }) });
    assert.equal(response.status, 201);
    const { project } = await response.json();
    projectId = project.id;
    fs.writeFileSync(path.join(project.rootPath, 'ui06-health.test.js'), [
      "const test = require('node:test');",
      "const assert = require('node:assert/strict');",
      "test('generated module exports true', () => assert.equal(require('./src/ui06-health'), true));",
    ].join('\n'));
    execFileSync('git', ['add', 'ui06-health.test.js'], { cwd: project.rootPath });
    execFileSync('git', ['-c', 'core.hooksPath=NUL', 'commit', '-m', 'Seed existing acceptance test'], { cwd: project.rootPath });
  }
  const fixture = path.join(baseDir, 'fixture.json');
  fs.mkdirSync(evidence, { recursive: true });
  fs.writeFileSync(fixture, JSON.stringify({ evidence, url: server.url, baseline: Boolean(baseline), projectId, profile: path.join(baseDir, 'profile') }));
  try {
    const child = spawn(require('electron'), [__filename, fixture], { stdio: 'inherit', env: process.env });
    const [code] = await once(child, 'exit');
    assert.equal(code, 0);
  } finally {
    server.server.closeAllConnections();
    await server.close();
  }
}

async function desktop() {
  const { app, BrowserWindow } = require('electron');
  const fixture = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
  app.setPath('userData', fixture.profile);
  await app.whenReady();
  const win = new BrowserWindow({ show: true, useContentSize: true, width: 1366, height: 768 });
  const js = (expression) => win.webContents.executeJavaScript(expression, true);
  const errors = [];
  win.webContents.on('console-message', (_event, level, message) => { if (level === 3 && !/Failed to load resource/.test(message)) errors.push(message); });
  const ready = async (expression) => {
    for (let i = 0; i < 80; i++) { if (await js(expression)) return; await delay(200); }
    throw new Error('Timed out waiting for ' + expression);
  };
  await win.loadURL(fixture.url);
  await ready("document.querySelector('#commandHealth').textContent.match(/providers|服务商/)");
  await js("document.querySelectorAll('#stOnboarding:not([hidden]) #stOnboardingSkip').forEach(b=>b.click())");
  const measurements = [];
  for (const [width, height] of [[1366, 768], [1920, 1080]]) {
    win.setContentSize(width, height);
    await delay(450);
    const measure = await js("({width:innerWidth,height:innerHeight,scroll:document.documentElement.scrollWidth,main:document.querySelector('.main').scrollWidth,client:document.querySelector('.main').clientWidth})");
    assert.equal(measure.width, width);
    assert.equal(measure.height, height);
    if (!fixture.baseline) {
      if (measure.scroll > measure.width || measure.main > measure.client) console.log(await js("JSON.stringify([...document.querySelectorAll('body *')].map(x=>[x.id||String(x.className), x.getBoundingClientRect().right, x.scrollWidth]).filter(x=>x[1]>innerWidth+1).sort((a,b)=>b[1]-a[1]).slice(0,30))"));
      assert.ok(measure.scroll <= measure.width + 1 && measure.main <= measure.client + 1, JSON.stringify(measure));
      assert.equal(await js("document.querySelectorAll('.model-card').length"), 4);
      assert.equal(await js("document.querySelectorAll('.u6-flow-node').length"), 8);
    }
    const frame = await win.webContents.capturePage({x:0,y:0,width,height});
    fs.writeFileSync(path.join(fixture.evidence, (fixture.baseline ? 'before-' : 'after-') + width + 'x' + height + '.png'), frame.toPNG());
    measurements.push(measure);
  }
  if (!fixture.baseline) {
    await ready("document.querySelectorAll('#modelMatrix .model-card[data-connection]').length === 4");
    const homeConnections = await js("Object.fromEntries([...document.querySelectorAll('#modelMatrix .model-card')].map(n=>[n.dataset.model,n.dataset.connection]))");
    await js("document.querySelector('.nav a[href=\"#settingsCenter\"]').click()");
    await ready("document.querySelectorAll('#stProviders [data-connection]').length >= 4");
    const preferences = await js("Object.fromEntries([...document.querySelectorAll('#stProviders [data-provider-kind]')].map(n=>[n.dataset.providerKind,n.querySelector('[data-connection]').dataset.connection]))");
    for (const [kind, status] of Object.entries(homeConnections)) assert.ok(status === preferences[kind] && status !== 'connected');
    assert.equal(await js("document.querySelector('[data-provider-kind=codex]').textContent.includes('未配置 Key')"), false);
    await js("document.querySelector('.nav a[href=\"#overview\"]').click()");
    const navigation = { 'my-projects': 'management', 'development-tasks': 'management', devopsWorkspace: 'devopsWorkspace',
      evidence: 'evidence', engineeringCenter: 'engineeringCenter', settingsCenter: 'settingsCenter', manualCenter: 'manualCenter', overview: 'commandDeck' };
    const anchors = Object.keys(navigation);
    for (const target of anchors) {
      await js(`document.querySelector('.nav a[href="#${target}"]').click()`);
      await ready(`location.hash === '#${target}' && document.querySelector('#${navigation[target]}').getClientRects().length > 0`);
    }
    await js("document.querySelector('#refresh').click(); document.querySelector('#homeStartTask').click()");
    assert.match(await js("document.querySelector('#homeRunStatus').textContent + document.querySelector('#toast').textContent"), /项目|目标|描述/);
    const bilingual = {};
    for (const language of ['en','zh-CN']) {
      await js("document.querySelector('#languageToggle').click()");
      await ready(`document.documentElement.lang === '${language}'`);
      const en = language === 'en';
      const home = await js("({title:document.title,heading:document.querySelector('.hero-copy h2').textContent,placeholder:document.querySelector('#homeGoal').placeholder,flow:document.querySelector('.u6-flow-node').textContent.trim(),font:getComputedStyle(document.body).fontFamily})");
      assert.equal(home.heading, en ? 'What do you want AI to build?' : '告诉 AI 你想开发什么？');
      assert.match(home.title, en ? /Development Console/ : /开发控制台/);
      assert.match(home.font, en ? /Segoe UI/ : /Microsoft YaHei UI/);
      assert.match(home.placeholder, en ? /^Describe/ : /^描述/);
      assert.equal(home.flow, en ? 'Intake' : '任务进入');
      if (en) await ready("[...document.querySelectorAll('[data-field=cost]')].every(n=>!/[\\u3400-\\u9fff]/.test(n.textContent))");
      await js("document.querySelector('.nav a[href=\"#my-projects\"]').click()");
      await ready(`document.querySelector('#management').getClientRects().length > 0 && document.querySelector('#managementTitle').textContent === '${en ? 'My Projects' : '我的项目'}'`);
      const management = await js("({title:document.querySelector('#managementTitle').textContent, languageVisible:document.querySelector('#languageToggle').getClientRects().length>0, fontSize:parseFloat(getComputedStyle(document.querySelector('#themeToggle')).fontSize)})");
      assert.ok(management.languageVisible && management.fontSize >= 14);
      await ready(`document.querySelector('.management-card .management-actions')?.textContent.includes('${en ? 'Open Project' : '打开项目'}')`);
      fs.writeFileSync(path.join(fixture.evidence, 'projects-' + language + '.png'), (await win.webContents.capturePage()).toPNG());
      await js("document.querySelector('.nav a[href=\"#evidence\"]').click()");
      await ready(`document.querySelector('#monthlyBudgetPanel h2').textContent === '${en ? 'Monthly Budget' : '月度预算'}'`);
      assert.equal(await js("document.querySelector('#modelRoutesPanel h2').textContent"), en ? 'Model Routing History' : '模型路由历史');
      await js("document.querySelector('.nav a[href=\"#overview\"]').click()");
      await ready("document.querySelector('#commandDeck').getClientRects().length > 0");
      await js("scrollTo(0,0); document.querySelector('.main').scrollTop=0");
      fs.writeFileSync(path.join(fixture.evidence, 'language-' + language + '.png'), (await win.webContents.capturePage()).toPNG());
      bilingual[language] = {home,management};
    }
    const project = fixture.projectId;
    await js("document.querySelector('#refresh').click()");
    await ready(`[...document.querySelector('#homeProject').options].some(o=>o.value===${JSON.stringify(project)})`);
    await js(`document.querySelector('#homeProject').value=${JSON.stringify(project)}; document.querySelector('#homeGoal').value='实现 src/ui06-health.js，返回布尔值 true'; document.querySelector('#homeStartTask').click()`);
    await ready("fetch('/api/orchestrator/runs').then(r=>r.json()).then(x=>x.runs.length>0)");
    await ready("document.querySelectorAll('#commandTaskGrid .task-row').length > 0");
    await ready("document.querySelector('#u6-runs').textContent.includes('ui06-health')");
    const liveState = await js("Array.from(document.querySelectorAll('.u6-flow-node[data-state=active]')).map(n=>n.dataset.step)");
    assert.ok(liveState.length > 0);
    await js("document.querySelector('.u6-flow').scrollIntoView({block:'center'})");
    fs.writeFileSync(path.join(fixture.evidence, 'after-active-flow.png'), (await win.webContents.capturePage()).toPNG());
    await ready("fetch('/api/orchestrator/runs').then(r=>r.json()).then(x=>x.runs.some(r=>!['queued','running'].includes(r.status)))");
    await ready("document.querySelector('#u6-tests').textContent.includes('通过')");
    const runs = await js("fetch('/api/orchestrator/runs').then(r=>r.json()).then(x=>x.runs.map(r=>({id:r.id,status:r.status,realAi:r.realAi,events:r.events.map(e=>({stage:e.stage,status:e.status}))})))");
    assert.equal(runs[0].status, 'completed');
    assert.ok(runs.every(run => run.realAi === false));
    await js("document.querySelector('.command-task-center').scrollIntoView({block:'start'})");
    await delay(300);
    fs.writeFileSync(path.join(fixture.evidence, 'after-live-task-monitor.png'), (await win.webContents.capturePage()).toPNG());
    assert.deepEqual(errors, []);
    fs.writeFileSync(path.join(fixture.evidence, 'interaction.json'), JSON.stringify({ measurements, anchors, bilingual, homeConnections, preferences, liveState, scriptedRuns: runs, errors }, null, 2));
  }
  app.exit(0);
}

(process.versions.electron ? desktop() : driver()).catch((error) => {
  console.error(error);
  if (process.versions.electron) require('electron').app.exit(1);
  else process.exitCode = 1;
});
