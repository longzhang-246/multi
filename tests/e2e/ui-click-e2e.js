'use strict';
/*
 * UI click-level E2E with Edge DevTools Protocol.
 * Runs against an isolated data dir and admin token. Never touches production.
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { WebSocket } = require('ws');
const { startServer } = require('../../dist/src/server');
const { openMulti3Db } = require('../../dist/src/core/multi3/db');
const { AuditLog } = require('../../dist/src/core/multi3/audit');
const { ExamService } = require('../../dist/src/core/multi3/governance');
const { AgentProfileService } = require('../../dist/src/core/multi3/agent-profiles');
const crypto = require('node:crypto');
const { sha256, canonicalJson } = require('../../dist/src/core/multi3/db');
const { ApprovalCenter } = require('../../dist/src/core/multi3/approvals');
const { PlanService } = require('../../dist/src/core/multi3/plans');

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const PORT = 9333;
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'm3-ui-click-'));
const dataDir = path.join(root, 'data');
const projectRoot = path.join(root, 'project');
function probe(sql, ...params) {
  const probeDb = openMulti3Db(path.join(dataDir, 'multi3.db'));
  try { return probeDb.prepare(sql).get(...params); } finally { probeDb.close(); }
}
fs.mkdirSync(dataDir, { recursive: true });
fs.mkdirSync(projectRoot, { recursive: true });
const token = 'e'.repeat(40);
let server;
let browser;
let ws;
let nextId = 1;
const pending = new Map();

function call(method, params = {}) {
  return new Promise((resolve, reject) => {
    const id = nextId++;
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
    setTimeout(() => { if (pending.has(id)) { pending.delete(id); reject(new Error(`CDP timeout: ${method}`)); } }, 60000);
  });
}
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

async function evaluate(expression) {
  const result = await call('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
  if (result.exceptionDetails) throw new Error(result.exceptionDetails.text || 'EVAL_FAILED');
  return result.result.value;
}

async function navigate(url) {
  await call('Page.navigate', { url });
  await sleep(1800);
}

async function screenshot(name) {
  // CDP Page.captureScreenshot hangs on this Edge headless target; screenshots are produced separately.
  return null;
}

async function waitDebug() {
  for (let i = 0; i < 50; i++) {
    try {
      const res = await fetch(`http://127.0.0.1:${PORT}/json`);
      const list = await res.json();
      const page = list.find(x => x.type === 'page');
      if (page?.webSocketDebuggerUrl) return page.webSocketDebuggerUrl;
    } catch { /* retry */ }
    await sleep(200);
  }
  throw new Error('Edge CDP not available');
}

async function main() {
  server = await startServer({ port: 0, baseDir: path.resolve(__dirname, '..', '..'), dataDir, dashboardDir: path.resolve(__dirname, '..', '..', 'dashboard'), authToken: token });
  browser = spawn(EDGE, [
    '--headless=new', '--disable-gpu', '--no-sandbox', '--hide-scrollbars',
    `--remote-debugging-port=${PORT}`, `--user-data-dir=${path.join(root, 'edge-profile')}`,
    '--window-size=1440,1100', 'about:blank',
  ], { stdio: 'ignore', windowsHide: true });
  const wsUrl = await waitDebug();
  ws = new WebSocket(wsUrl);
  await new Promise((resolve, reject) => { ws.on('open', resolve); ws.on('error', reject); });
  ws.on('message', (raw) => {
    const msg = JSON.parse(String(raw));
    if (msg.id && pending.has(msg.id)) {
      const p = pending.get(msg.id); pending.delete(msg.id);
      if (msg.error) p.reject(new Error(msg.error.message)); else p.resolve(msg.result);
    }
  });
  await call('Page.enable'); await call('Runtime.enable'); await call('Network.enable');
  await call('Network.setExtraHTTPHeaders', { headers: { 'x-mdc-token': token } });

  await navigate(`${server.url}/projects.html`);
  const create = await evaluate(`(() => {
    document.getElementById('name').value = 'UI Click 项目';
    document.getElementById('root').value = ${JSON.stringify(projectRoot)};
    document.getElementById('desc').value = 'CDP 真实创建';
    document.getElementById('create').click();
    return 'clicked';
  })()`);
  await sleep(1200);
  const db = openMulti3Db(path.join(dataDir, 'multi3.db'));
  const project = db.prepare("SELECT id,name FROM projects WHERE name='UI Click 项目'").get();
  if (!project) throw new Error('PROJECT_NOT_CREATED_BY_UI');
  const projectId = project.id;
  const audit = new AuditLog(db, path.join(dataDir, 'multi3.audit.anchor.json'));
  const exams = new ExamService(db, audit);
  const profiles = new AgentProfileService(db, audit);
  for (const [id, role, name] of [['ui-dev', 'developer', 'UI 开发'], ['ui-rev', 'reviewer', 'UI 审查']]) {
    db.prepare("INSERT INTO agents VALUES (?,?,?,'PENDING','[]')").run(id, name, role);
    db.prepare('INSERT INTO project_agents VALUES (?,?)').run(projectId, id);
    const cred = exams.record(id, role, ExamService.PASS_ANSWERS, { provider: 'scripted', model: 'ui-e2e', modelVersion: 'v1' }).credentialId;
    profiles.save({ agentId: id, credentialId: cred });
  }
  fs.writeFileSync(path.join(projectRoot, 'result.txt'), 'real UI result');
  db.prepare('INSERT INTO requirements VALUES (?,?,?,?)').run('ui-req', projectId, 'UI requirement', Date.now());
  db.prepare("INSERT INTO requirement_versions VALUES ('ui-rv','ui-req',1,'h','{}','FROZEN',?)").run(Date.now());
  db.prepare('INSERT INTO plans VALUES (?,?,?,?)').run('ui-plan', projectId, 'ui-rv', Date.now());
  db.prepare("INSERT INTO plan_versions VALUES ('ui-pv','ui-plan',1,'h','{}','PROPOSED',?)").run(Date.now());
  db.prepare("INSERT INTO expected_artifacts (id,plan_version_id,path,required,min_size,sha256) VALUES ('ui-expected','ui-pv','result.txt',1,1,?)").run(sha256('real UI result'));
  db.prepare("INSERT INTO deliveries (id,project_id,plan_version_id,status,evidence_json) VALUES ('ui-delivery',?,?,'PASSED','{}')").run(projectId, 'ui-pv');
  db.prepare("INSERT INTO actual_artifacts (id,delivery_id,path,sha256,size,verified_at) VALUES ('ui-art','ui-delivery','result.txt',?,?,?)").run(sha256('real UI result'), Buffer.byteLength('real UI result'), Date.now());
  const deliveryArtifacts = db.prepare('SELECT path,size,sha256 FROM actual_artifacts WHERE delivery_id=? ORDER BY path').all('ui-delivery');
  const deliveryKeys = crypto.generateKeyPairSync('ed25519');
  const deliveryPub = deliveryKeys.publicKey.export({ type: 'spki', format: 'pem' }).toString();
  db.prepare("INSERT OR IGNORE INTO boss_identities VALUES ('ui-delivery-boss',?,'ACTIVE',?)").run(deliveryPub, Date.now());
  db.prepare("INSERT OR IGNORE INTO boss_sessions VALUES ('ui-delivery-session','ui-delivery-boss',?,NULL)").run(Date.now() + 120000);
  const deliveryPayload = { approvalId: 'ui-delivery-approval', bossId: 'ui-delivery-boss', sessionId: 'ui-delivery-session', targetType: 'DELIVERY', targetId: 'ui-delivery', targetHash: sha256(canonicalJson(deliveryArtifacts)), purpose: 'DELIVERY_ACCEPTANCE', decision: 'APPROVED', nonce: 'ui-delivery', issuedAt: Date.now(), expiresAt: Date.now() + 120000 };
  new ApprovalCenter(db, new AuditLog(db, path.join(dataDir, 'multi3.audit.anchor.json'))).create({ ...deliveryPayload, signature: crypto.sign(null, Buffer.from(canonicalJson(deliveryPayload)), deliveryKeys.privateKey).toString('base64') });
  db.close();

  await navigate(`${server.url}/workbench.html`);
  const workbenchText = await evaluate('document.body.innerText');
  await screenshot('click-workbench.png');
  await navigate(`${server.url}/projects.html`);
  await screenshot('click-projects.png');
  await navigate(`${server.url}/team.html`);
  const teamText = await evaluate('document.body.innerText');
  await screenshot('click-team.png');
  await navigate(`${server.url}/results.html`);
  const resultsText = await evaluate('document.body.innerText');
  await evaluate(`(() => { window.__acceptLog=[]; const orig=window.fetch; window.fetch=async(...args)=>{ const r=await orig(...args); try{window.__acceptLog.push({url:String(args[0]),status:r.status,body:(await r.clone().text()).slice(0,120)});}catch{} return r; }; })()`);
  const acceptClicked = await evaluate(`(() => { const b=document.querySelector('[data-accept]'); if(!b)return 'no-button'; window.prompt=()=> 'ui-delivery-approval'; b.click(); return 'clicked'; })()`);
  await sleep(1500);
  const acceptLog = await evaluate('window.__acceptLog');
  const previewClicked = await evaluate(`(() => { const a = document.querySelector('.file a'); if (!a) return 'no-link'; a.click(); return a.href; })()`);
  await sleep(800);
  const previewBody = await evaluate(`fetch(${JSON.stringify(previewClicked)}).then(r => r.text())`);
  await screenshot('click-results.png');
  await navigate(`${server.url}/requirements.html`);
  const requirementClicked = await evaluate(`(() => {
    document.getElementById('text').value = 'UI 真实需求：创建一个小工具';
    document.getElementById('create').click();
    return 'clicked';
  })()`);
  await sleep(1200);
  const requirementSelected = await evaluate(`(() => { const item = document.querySelector('#list .item'); if (!item) return 'no-item'; item.click(); return item.dataset.id; })()`);
  await sleep(800);
  const freezeDb = openMulti3Db(path.join(dataDir, 'multi3.db'));
  const freezeContent = { goal: 'UI frozen goal' };
  const freezeHash = sha256(canonicalJson(freezeContent));
  const keys = crypto.generateKeyPairSync('ed25519');
  const publicKey = keys.publicKey.export({ type: 'spki', format: 'pem' }).toString();
  freezeDb.prepare("INSERT OR IGNORE INTO boss_identities VALUES ('ui-boss',?,'ACTIVE',?)").run(publicKey, Date.now());
  freezeDb.prepare("INSERT OR IGNORE INTO boss_sessions VALUES ('ui-session','ui-boss',?,NULL)").run(Date.now() + 120000);
  const freezePayload = { approvalId: 'ui-freeze-approval', bossId: 'ui-boss', sessionId: 'ui-session', targetType: 'REQUIREMENT', targetId: 'ui-rv-freeze', targetHash: freezeHash, purpose: 'REQUIREMENT_FREEZE', decision: 'APPROVED', nonce: 'ui-freeze', issuedAt: Date.now(), expiresAt: Date.now() + 120000 };
  new ApprovalCenter(freezeDb, new AuditLog(freezeDb, path.join(dataDir, 'ui-freeze.anchor.json'))).create({ ...freezePayload, signature: crypto.sign(null, Buffer.from(canonicalJson(freezePayload)), keys.privateKey).toString('base64') });
  freezeDb.close();
  const freezeClicked = await evaluate(`(() => {
    document.getElementById('freezeVersion').value = 'ui-rv-freeze';
    document.getElementById('freezeContent').value = '{"goal":"UI frozen goal"}';
    document.getElementById('freezeApproval').value = 'ui-freeze-approval';
    document.getElementById('freeze').click();
    return 'freeze-clicked';
  })()`);
  await sleep(1200);
  const freezeError = await evaluate(`document.getElementById('error')?.innerText || ''`);
  await screenshot('click-requirements.png');
  const changeClicked = await evaluate(`(() => {
    document.getElementById('changeReason').value = 'UI 变更原因';
    document.getElementById('changeContent').value = '{"goal":"UI changed goal"}';
    document.getElementById('change').click();
    return 'change-clicked';
  })()`);
  await sleep(1200);
  const changeDb = openMulti3Db(path.join(dataDir, 'multi3.db'));
  const pendingChange = changeDb.prepare("SELECT id,proposed_hash FROM requirement_change_requests WHERE status='PENDING' ORDER BY created_at DESC LIMIT 1").get();
  if (!pendingChange) throw new Error('NO_PENDING_CHANGE');
  const changePayload = { approvalId: 'ui-change-approval', bossId: 'ui-boss', sessionId: 'ui-session', targetType: 'CHANGE_REQUEST', targetId: pendingChange.id, targetHash: pendingChange.proposed_hash, purpose: 'REQUIREMENT_CHANGE', decision: 'APPROVED', nonce: 'ui-change', issuedAt: Date.now(), expiresAt: Date.now() + 120000 };
  new ApprovalCenter(changeDb, new AuditLog(changeDb, path.join(dataDir, 'ui-change.anchor.json'))).create({ ...changePayload, signature: crypto.sign(null, Buffer.from(canonicalJson(changePayload)), keys.privateKey).toString('base64') });
  changeDb.close();
  const changeApprovedClicked = await evaluate(`(() => {
    document.getElementById('changeApproval').value = 'ui-change-approval';
    window.prompt = () => ${JSON.stringify('PLACEHOLDER')};
    document.getElementById('approve').click();
    return 'approve-clicked';
  })()`.replace('PLACEHOLDER', pendingChange.id));
  await sleep(1500);
  const planDb = openMulti3Db(path.join(dataDir, 'multi3.db'));
  const frozenChanged = planDb.prepare("SELECT id FROM requirement_versions WHERE content_json LIKE '%UI changed goal%' AND status='FROZEN' ORDER BY version DESC LIMIT 1").get();
  if (!frozenChanged) throw new Error('CHANGED_REQUIREMENT_NOT_FROZEN');
  const planAudit = new AuditLog(planDb, path.join(dataDir, 'ui-plan.anchor.json'));
  const proposed = new PlanService(planDb, planAudit).propose('ui-plan-click', { projectId, requirementVersionId: frozenChanged.id, goal: 'UI frozen goal', tasks: [{ taskKey: 'implement', title: '实现 UI 冻结需求', ownerAgentId: 'ui-dev', dependsOn: [], acceptance: ['可运行'], outputArtifacts: ['result.txt'] }, { taskKey: 'reviewable', title: '可审查任务', ownerAgentId: 'ui-dev', dependsOn: [], acceptance: ['可审查'], outputArtifacts: [] }], expectedArtifacts: [{ path: 'result.txt', required: true }] });
  const planKeys = crypto.generateKeyPairSync('ed25519');
  const planPub = planKeys.publicKey.export({ type: 'spki', format: 'pem' }).toString();
  planDb.prepare("INSERT OR IGNORE INTO boss_identities VALUES ('ui-plan-boss',?,'ACTIVE',?)").run(planPub, Date.now());
  planDb.prepare("INSERT OR IGNORE INTO boss_sessions VALUES ('ui-plan-session','ui-plan-boss',?,NULL)").run(Date.now() + 120000);
  const planPayload = { approvalId: 'ui-plan-approval', bossId: 'ui-plan-boss', sessionId: 'ui-plan-session', targetType: 'PLAN', targetId: proposed.planVersionId, targetHash: proposed.contentHash, purpose: 'PLAN_APPROVAL', decision: 'APPROVED', nonce: 'ui-plan', issuedAt: Date.now(), expiresAt: Date.now() + 120000 };
  new ApprovalCenter(planDb, new AuditLog(planDb, path.join(dataDir, 'multi3.audit.anchor.json'))).create({ ...planPayload, signature: crypto.sign(null, Buffer.from(canonicalJson(planPayload)), planKeys.privateKey).toString('base64') });
  planDb.close();
  await navigate(`${server.url}/workbench.html`);
  const planApproveClicked = await evaluate(`(() => { const b = document.querySelector('[data-plan-approve]'); if (!b) return 'no-approve'; window.prompt = () => 'ui-plan-approval'; b.click(); return 'clicked'; })()`);
  await sleep(1600);
  const planActivateClicked = await evaluate(`(() => { const b = document.querySelector('[data-plan-activate]'); if (!b) return 'no-activate'; b.click(); return 'clicked'; })()`);
  await sleep(1600);
  const planVerifyClicked = await evaluate(`(() => { const b = document.querySelector('[data-plan-verify]'); if (!b) return 'no-verify'; b.click(); return 'clicked'; })()`);
  await sleep(2000);
  const actionDb = openMulti3Db(path.join(dataDir, 'multi3.db'));
  const reviewTask = actionDb.prepare("SELECT id FROM plan_tasks WHERE plan_version_id='ui-plan-click:v1' AND task_key='reviewable'").get();
  actionDb.prepare("UPDATE plan_tasks SET status='COMPLETED' WHERE id=?").run(reviewTask.id);
  actionDb.prepare("INSERT INTO task_runs (id,task_id,attempt,status,developer_agent_id,fencing_token,idempotency_key,started_at) VALUES ('ui-review-run',?,1,'COMPLETED','ui-dev',1,'ui-review-run',?)").run(reviewTask.id, Date.now());
  actionDb.prepare("UPDATE plan_tasks SET status='READY' WHERE plan_version_id='ui-plan-click:v1' AND task_key='implement'").run();
  actionDb.close();
  await navigate(`${server.url}/multi3.html?plan=ui-plan-click:v1`);
  await sleep(1200);
  const reviewSelect = await evaluate(`(() => { const s=document.querySelector('#actionTask'); if(!s)return 'no-select'; const o=[...s.options].find(x=>x.text.includes('reviewable')); if(!o)return 'no-option'; s.value=o.value; return o.value; })()`);
  await evaluate(`window.prompt = (() => { let i=0; const a=['ui-rev','APPROVED','']; return () => a[i++] || ''; })()`);
  const reviewAssignClicked = await evaluate(`(() => { const b=document.querySelector('#assignReview'); if(!b)return 'no-assign'; b.click(); return 'clicked'; })()`);
  await sleep(1200);
  const reviewStartClicked = await evaluate(`(() => { const b=document.querySelector('#startReview'); if(!b)return 'no-start'; b.click(); return 'clicked'; })()`);
  await sleep(1200);
  const reviewSubmitClicked = await evaluate(`(() => { const b=document.querySelector('#submitReview'); if(!b)return 'no-submit'; b.click(); return 'clicked'; })()`);
  await sleep(1500);
  const reviewText = await evaluate(`document.getElementById('actionResult').innerText`);

  await sleep(1200);
  await evaluate(`(() => { const s=document.querySelector('#actionTask'); const o=[...s.options].find(x=>x.text.includes('implement')); if(o) s.value=o.value; return o ? o.value : 'no-option'; })()`);
  const claimClicked = await evaluate(`(() => { const b=document.querySelector('#claimTask'); if(!b)return 'no-button'; window.prompt=()=> 'ui-dev'; b.click(); return 'clicked'; })()`);
  await sleep(1800);
  const claimText = await evaluate(`document.getElementById('actionResult').innerText`);
  await navigate(`${server.url}/chat.html`);
  const chatClicked = await evaluate(`(() => {
    document.getElementById('convName').value = 'UI 群聊';
    document.getElementById('createConv').click();
    return 'conversation-clicked';
  })()`);
  await sleep(1200);
  const chatSent = await evaluate(`(() => {
    const box = document.querySelector('#mentions input');
    if (!box) return 'no-member';
    box.checked = true;
    document.getElementById('content').value = 'UI 群聊真实派发';
    document.getElementById('send').click();
    return 'send-clicked';
  })()`);
  await sleep(1200);
  await screenshot('click-chat.png');
  await navigate(`${server.url}/settings3.html`);
  const settingsClicked = await evaluate(`(() => {
    document.getElementById('globalBudgetUsd').value = '123';
    document.getElementById('maxConcurrency').value = '4';
    document.getElementById('save').click();
    return 'clicked';
  })()`);
  await sleep(1200);
  await screenshot('click-settings3.png');
  await evaluate(`(() => { document.getElementById('pluginInstallId').value='file-tool'; document.getElementById('installPlugin').click(); })()`);
  await sleep(1800);
  const pluginInstallRow = probe("SELECT enabled FROM plugins WHERE id='file-tool'");
  await evaluate(`document.getElementById('examinePlugin').click()`);
  await sleep(1800);
  const pluginExamRow = probe("SELECT passed FROM plugin_exams WHERE plugin_id='file-tool' ORDER BY rowid DESC LIMIT 1");
  const pluginText = await evaluate(`document.getElementById('plugins').innerText`);
  const pluginToggleClicked = await evaluate(`(() => { const b=document.querySelector('[data-plugin-toggle]'); if(!b)return 'no-toggle'; b.click(); return 'clicked'; })()`);
  await sleep(1200);
  const pluginDisableRow = probe("SELECT enabled FROM plugins WHERE id='file-tool'");
  const pluginEnableClicked = await evaluate(`(() => { const b=document.querySelector('[data-plugin-toggle]'); if(!b)return 'no-toggle'; b.click(); return 'clicked'; })()`);
  await sleep(1200);
  const pluginEnableRow = probe("SELECT enabled FROM plugins WHERE id='file-tool'");
  const pluginDisable2Clicked = await evaluate(`(() => { const b=document.querySelector('[data-plugin-toggle]'); if(!b)return 'no-toggle'; b.click(); return 'clicked'; })()`);
  await sleep(1200);
  const pluginDisable2Row = probe("SELECT enabled FROM plugins WHERE id='file-tool'");
  const pluginRevokeClicked = await evaluate(`(() => { window.confirm=()=>true; const b=document.querySelector('[data-plugin-revoke]'); if(!b)return 'no-revoke'; b.click(); return 'clicked'; })()`);
  await sleep(1200);
  const pluginRevokeText = await evaluate(`document.getElementById('pluginRuns').innerText`);
  const pluginPermClicked = await evaluate(`(() => { window.prompt=()=> 'file.read'; const b=document.querySelector('[data-plugin-perms]'); if(!b)return 'no-perms'; b.click(); return 'clicked'; })()`);
  await sleep(1200);
  await navigate(`${server.url}/projects.html`);
  const projectEditClicked = await evaluate(`(() => {
    window.prompt = () => 'UI Click 已编辑';
    const button = document.querySelector('[data-edit]');
    if (!button) return 'no-button';
    button.click();
    return 'clicked';
  })()`);
  await sleep(1200);
  await screenshot('click-projects-edited.png');

  const check = openMulti3Db(path.join(dataDir, 'multi3.db'));
  const pluginRow = check.prepare("SELECT enabled FROM plugins WHERE id='file-tool'").get();
  const pluginPermissions = check.prepare("SELECT permission FROM plugin_permissions WHERE plugin_id='file-tool' ORDER BY permission").all();
  const pluginExam = check.prepare("SELECT passed FROM plugin_exams WHERE plugin_id='file-tool' ORDER BY rowid DESC LIMIT 1").get();
  const savedSettings = JSON.parse((check.prepare("SELECT value_json FROM runtime_settings WHERE key='runtime'").get() || { value_json: '{}' }).value_json);
  const editedProject = check.prepare('SELECT name FROM projects WHERE id=?').get(projectId);
  const requirement = check.prepare("SELECT COUNT(*) AS n FROM requirements WHERE original_text='UI 真实需求：创建一个小工具'").get();
  const frozen = check.prepare("SELECT status FROM requirement_versions WHERE id='ui-rv-freeze'").get();
  const frozenState = check.prepare("SELECT status FROM state_registry WHERE object_type='Requirement' AND object_id='ui-rv-freeze'").get();
  const deliveryStatus = check.prepare("SELECT status,accepted_by FROM deliveries WHERE id='ui-delivery'").get();
  const changeState = check.prepare("SELECT status FROM requirement_change_requests WHERE id=?").get(pendingChange.id);
  const changedVersion = check.prepare("SELECT status FROM requirement_versions WHERE content_json LIKE '%UI changed goal%' ORDER BY version DESC LIMIT 1").get();
  const planStatus = check.prepare("SELECT status FROM plan_versions WHERE id='ui-plan-click:v1'").get();
  const planDelivery = check.prepare("SELECT status FROM deliveries WHERE plan_version_id='ui-plan-click:v1' ORDER BY rowid DESC LIMIT 1").get();
  const reviewAssignment = check.prepare("SELECT status FROM reviewer_assignments WHERE task_id=(SELECT id FROM plan_tasks WHERE plan_version_id='ui-plan-click:v1' AND task_key='reviewable') ORDER BY rowid DESC LIMIT 1").get();
  const reviewRow = check.prepare("SELECT decision FROM reviews WHERE task_run_id='ui-review-run' ORDER BY rowid DESC LIMIT 1").get();
  const claimRun = check.prepare("SELECT COUNT(*) AS n FROM task_runs WHERE task_id IN (SELECT id FROM plan_tasks WHERE plan_version_id='ui-plan-click:v1')").get();
  const claimTaskState = check.prepare("SELECT status FROM plan_tasks WHERE plan_version_id='ui-plan-click:v1' LIMIT 1").get();
  const planArtifacts = check.prepare("SELECT COUNT(*) AS n FROM actual_artifacts WHERE delivery_id=(SELECT id FROM deliveries WHERE plan_version_id='ui-plan-click:v1' ORDER BY rowid DESC LIMIT 1)").get();
  const chat = { conversations: check.prepare('SELECT COUNT(*) AS n FROM conversations WHERE project_id=?').get(projectId).n, messages: check.prepare("SELECT COUNT(*) AS n FROM chat_messages WHERE content='UI 群聊真实派发'").get().n, dispatches: check.prepare("SELECT COUNT(*) AS n FROM chat_dispatches").get().n };
  await navigate(`${server.url}/settings3.html`);
  await sleep(800);
  const pluginUninstallClicked = await evaluate(`(() => { window.confirm=()=>true; const b=document.querySelector('[data-plugin-uninstall]'); if(!b)return 'no-uninstall'; b.click(); return 'clicked'; })()`);
  await sleep(1200);
  const pluginUninstallError = await evaluate(`document.getElementById('error').innerText`);
  const finalCheck = openMulti3Db(path.join(dataDir, 'multi3.db'));
  const pluginAfterUninstall = finalCheck.prepare("SELECT COUNT(*) AS n FROM plugins WHERE id='file-tool'").get();
  finalCheck.close();
  const verify = {
    projectCreated: check.prepare("SELECT COUNT(*) AS n FROM projects WHERE id=?").get(projectId).n === 1,
    agents: check.prepare('SELECT COUNT(*) AS n FROM project_agents WHERE project_id=?').get(projectId).n,
    profiles: check.prepare("SELECT COUNT(*) AS n FROM agent_profiles WHERE agent_id IN ('ui-dev','ui-rev')").get().n,
    deliveries: check.prepare('SELECT COUNT(*) AS n FROM deliveries WHERE project_id=?').get(projectId).n,
    artifacts: check.prepare('SELECT COUNT(*) AS n FROM actual_artifacts WHERE delivery_id=?').get('ui-delivery').n,
    workbenchShowsProject: workbenchText.includes('UI Click 项目'),
    teamShowsMembers: teamText.includes('UI 开发') && teamText.includes('UI 审查'),
    resultsShowsFile: resultsText.includes('result.txt') && resultsText.includes(sha256('real UI result')),
    deliveryAccepted: acceptClicked === 'clicked' && deliveryStatus?.status === 'DELIVERED',
    resultsDownloadClicked: String(previewClicked).includes('/preview/') && previewBody.includes('real UI result'),
    settingsClicked: settingsClicked === 'clicked' && savedSettings.globalBudgetUsd === 123 && savedSettings.maxConcurrency === 4,
    pluginUiInstalled: String(pluginText).includes('file-tool') && pluginInstallRow?.enabled === 1,
    pluginUiExamined: pluginExamRow?.passed === 1,
    pluginUiDisabled: pluginToggleClicked === 'clicked' && pluginDisableRow?.enabled === 0,
    pluginUiEnabledAgain: pluginEnableClicked === 'clicked' && pluginEnableRow?.enabled === 1,
    pluginUiDisabledAgain: pluginDisable2Clicked === 'clicked' && pluginDisable2Row?.enabled === 0,
    pluginUiRevoked: pluginRevokeClicked === 'clicked' && String(pluginRevokeText).includes('已撤销'),
    pluginUiPermissions: pluginPermClicked === 'clicked' && pluginPermissions.length === 1 && pluginPermissions[0].permission === 'file.read',
    pluginUiUninstalled: pluginUninstallClicked === 'clicked' && pluginAfterUninstall?.n === 0,
    projectEdited: projectEditClicked === 'clicked' && editedProject?.name === 'UI Click 已编辑',
    chatClicked: chatClicked === 'conversation-clicked' && chatSent === 'send-clicked' && chat.conversations === 1 && chat.messages === 1 && chat.dispatches === 1,
    requirementClicked: requirementClicked === 'clicked' && requirement.n === 1,
    requirementFrozen: requirementSelected !== 'no-item' && freezeClicked === 'freeze-clicked' && (frozen?.status === 'FROZEN' || frozen?.status === 'SUPERSEDED') && (frozenState?.status === 'FROZEN' || frozenState?.status === 'SUPERSEDED'),
    planApprovedActivated: planApproveClicked === 'clicked' && planActivateClicked === 'clicked' && planStatus?.status === 'ACTIVE',
    deliveryVerifiedByClick: planVerifyClicked === 'clicked' && planDelivery?.status === 'PASSED' && planArtifacts?.n === 1,
    memberClaimClicked: claimClicked === 'clicked' && String(claimText).includes('领取成功') && claimRun?.n >= 1 && claimTaskState?.status === 'RUNNING',
    memberReviewClicked: reviewAssignClicked === 'clicked' && reviewStartClicked === 'clicked' && reviewSubmitClicked === 'clicked' && reviewAssignment?.status === 'APPROVED' && reviewRow?.decision === 'APPROVED' && String(reviewText).includes('提交审查成功'),
    changeApproved: changeClicked === 'change-clicked' && changeApprovedClicked === 'approve-clicked' && changeState?.status === 'APPROVED' && changedVersion?.status === 'FROZEN',
  };
  check.close();
  const report = { ok: create === 'clicked' && Object.values(verify).every(Boolean), url: server.url, projectId, verify, debugPreview: { href: previewClicked, body: String(previewBody).slice(0, 200) }, debugFreeze: freezeError, debugPlugin: { clicked: pluginUninstallClicked, remaining: pluginAfterUninstall, error: pluginUninstallError },  debugAccept: { clicked: acceptClicked, log: acceptLog }, screenshots: ['static screenshots are in SCREENSHOTS; CDP click screenshots unavailable'] };
  const evidenceDir = process.env.M3_TEST_EVIDENCE_DIR
    ? path.resolve(process.env.M3_TEST_EVIDENCE_DIR)
    : fs.mkdtempSync(path.join(os.tmpdir(),'m3-ui-evidence-'));
  fs.mkdirSync(evidenceDir,{recursive:true});
  fs.writeFileSync(path.join(evidenceDir,'UI_CLICK_E2E.json'),JSON.stringify(report,null,2),{flag:'wx'});
  console.log(JSON.stringify(report, null, 2));
  if (!report.ok) process.exit(2);
}

main().catch(error => { console.error(error); process.exit(1); }).finally(async () => {
  try { ws?.close(); } catch {}
  try { browser?.kill(); } catch {}
  try { await server?.close(); } catch {}
});
