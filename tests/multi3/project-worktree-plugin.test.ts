import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { AgentProfileService } from '../../src/core/multi3/agent-profiles';
import { createMulti3Context } from '../../src/core/multi3/bootstrap';
import { canonicalJson, sha256 } from '../../src/core/multi3/db';
import { ExamService } from '../../src/core/multi3/governance';
import { ProjectModeService, projectApplicationHash, projectModificationHash } from '../../src/core/multi3/project-modes';
import { PluginGate } from '../../src/core/multi3/plugin-gate';
import { PluginRegistry } from '../../src/core/multi3/plugins';
import { PluginExamService } from '../../src/core/multi3/plugin-exams';
import { catalog } from '../../src/core/multi3/plugin-catalog';

async function main() {
  const base = fs.mkdtempSync(path.join(process.env.TEMP || process.cwd(), 'm3-existing-worktree-'));
  const projectId=crypto.randomUUID();
  const root = path.join(base, 'existing');
  fs.mkdirSync(root);
  fs.writeFileSync(path.join(root, 'a.txt'), 'original existing file');
  const buggy='exports.add=(a,b)=>a-b;\n';
  const fixed='exports.add=(a,b)=>a+b;\n';
  fs.writeFileSync(path.join(root,'math.js'),buggy);
  fs.writeFileSync(path.join(root,'math.test.js'),"require('node:test')('addition',()=>require('node:assert/strict').equal(require('./math').add(2,3),5));");
  fs.writeFileSync(path.join(root,'math.ts'),'export const add=(a:number,b:number)=>a+b;');
  fs.writeFileSync(path.join(root,'index.ts'),"export {add} from './math';");
  fs.writeFileSync(path.join(root,'tsconfig.json'),JSON.stringify({compilerOptions:{strict:true,types:[]},files:['math.ts','index.ts']}));
  execFileSync('git', ['init'], { cwd: root, stdio: 'ignore' });
  execFileSync('git', ['add', '-A'], { cwd: root, stdio: 'ignore' });
  execFileSync('git', ['-c', 'user.name=test', '-c', 'user.email=test@local', 'commit', '-m', 'baseline'], { cwd: root, stdio: 'ignore' });
  const ctx = createMulti3Context(path.join(base, 'multi3.db'), path.join(base, 'anchor.json'));
  const db = ctx.db;
  db.prepare('INSERT INTO projects VALUES (?,?,?,?)').run(projectId, 'Existing', root, Date.now());
  db.prepare("INSERT INTO project_meta (project_id,description,status,updated_at) VALUES (?,'','ACTIVE',?)").run(projectId,Date.now());
  db.prepare("INSERT INTO agents VALUES ('dev','dev','developer','PENDING','[]')").run();
  db.prepare("INSERT INTO project_agents VALUES (?,'dev')").run(projectId);
  const cred = new ExamService(db, ctx.audit).record('dev', 'developer', ExamService.PASS_ANSWERS, { provider: 'scripted', model: 'fixture', modelVersion: '1' }).credentialId!;
  new AgentProfileService(db, ctx.audit).save({ agentId: 'dev', credentialId: cred });
  const keys = crypto.generateKeyPairSync('ed25519');
  ctx.plans.createBoss('boss', keys.publicKey.export({ type: 'spki', format: 'pem' }).toString());
  ctx.plans.createSession('boss-session', 'boss', Date.now() + 600000);
  const gate = new PluginGate(db, ctx.audit);
  const registry = new PluginRegistry(db);
  registry.installBuiltin('file-tool'); registry.enable('file-tool');
  new PluginExamService(db).run('file-tool', catalog('file-tool').entry);
  const token = gate.issueSession(projectId, 'dev');
  const challenge = gate.challenge(token, projectId, 'file-tool');
  const jointOp = challenge.prompt.includes('SHA-256') ? 'hash' : challenge.prompt.includes('Read') ? 'read' : '';
  assert.ok(jointOp, challenge.prompt);
  const joint = gate.answer(token, projectId, 'file-tool', challenge.id, { op: jointOp, path: challenge.path });
  assert.ok(joint.passed && joint.scripted);
  const modes = new ProjectModeService(db, ctx.approvals);
  const baseline = modes.get(projectId).baseline || modes.set(projectId, 'analyze').baseline;
  const targetHash = projectModificationHash(projectId, fs.realpathSync(root), baseline.hash, ['a.txt','math.js','math.test.js','math.ts','index.ts']);
  const payload = { approvalId: crypto.randomUUID(), bossId: 'boss', sessionId: 'boss-session', targetType: 'PROJECT_MODIFY', targetId: projectId, targetHash, purpose: 'PROJECT_MODIFICATION', decision: 'APPROVED' as const, nonce: crypto.randomUUID(), issuedAt: Date.now(), expiresAt: Date.now() + 60000 };
  ctx.approvals.create({ ...payload, signature: crypto.sign(null, Buffer.from(canonicalJson(payload)), keys.privateKey).toString('base64') });
  modes.set(projectId, 'modify', { approvalId: payload.approvalId, allowedPaths: ['a.txt','math.js','math.test.js','math.ts','index.ts'] });
  const worktree = modes.executionRoot(projectId);
  assert.notEqual(worktree, root);
  const result = await gate.execute(token, projectId, 'file-tool', { op: 'write', path: 'a.txt', expectedSha256: sha256('original existing file'), content: 'written in worktree' });
  assert.ok(result.output);
  assert.equal(fs.readFileSync(path.join(root, 'a.txt'), 'utf8'), 'original existing file', 'original project must remain unchanged');
  assert.equal(fs.readFileSync(path.join(worktree, 'a.txt'), 'utf8'), 'written in worktree');
  registry.installBuiltin('test-runner'); registry.enable('test-runner');
  new PluginExamService(db).run('test-runner',catalog('test-runner').entry);
  const testChallenge=gate.challenge(token,projectId,'test-runner');
  assert.ok(gate.answer(token,projectId,'test-runner',testChallenge.id,{
    op:testChallenge.prompt.includes('Compile')?'compile':'unit',
  }).passed);
  const before=await gate.execute(token,projectId,'test-runner',{op:'file',path:'math.test.js'});
  assert.equal(before.output.status,'FAIL');
  assert.equal(before.output.steps[0].exitCode,1);
  await gate.execute(token,projectId,'file-tool',{op:'write',path:'math.js',expectedSha256:sha256(fs.readFileSync(path.join(worktree,'math.js'))),content:fixed});
  await assert.rejects(()=>gate.execute(token,projectId,'file-tool',{op:'create',path:'unapproved.js',content:''}),/OUT_OF_SCOPE/);
  const after=await gate.execute(token,projectId,'test-runner',{op:'file',path:'math.test.js'});
  assert.equal(after.output.status,'PASS');
  assert.equal(sha256(fs.readFileSync(path.join(root,'math.js'))),sha256(buggy));
  const b=gate.createWorkspace('second real project');
  execFileSync('git',['init'],{cwd:b.root,stdio:'ignore'});
  ctx.agents.register(b.projectId,{id:'dev-b',name:'B',role:'developer',examStatus:'PENDING'});
  const bCred=new ExamService(db,ctx.audit).record('dev-b','developer',ExamService.PASS_ANSWERS,{provider:'scripted',model:'fixture',modelVersion:'1'}).credentialId!;
  new AgentProfileService(db,ctx.audit).save({agentId:'dev-b',credentialId:bCred});
  const bToken=gate.issueSession(b.projectId,'dev-b');
  const bChallenge=gate.challenge(bToken,b.projectId,'file-tool');
  const bOperation=bChallenge.prompt.includes('SHA-256')?'hash':'read';
  assert.ok(gate.answer(bToken,b.projectId,'file-tool',bChallenge.id,{op:bOperation,path:bChallenge.path}).passed);
  await Promise.all([
    gate.execute(token,projectId,'file-tool',{op:'read',path:'math.js'}),
    gate.execute(bToken,b.projectId,'file-tool',{op:'create',path:'b.txt',content:'B private'}),
  ]);
  const bFile=path.join(b.root,'b.txt'),bHash=sha256(fs.readFileSync(bFile));
  await Promise.all([
    assert.rejects(()=>gate.execute(token,b.projectId,'file-tool',{op:'read',path:'b.txt'}),/IDENTITY_DENIED/),
    assert.rejects(()=>gate.execute(token,b.projectId,'file-tool',{op:'write',path:'b.txt',content:'bad',expectedSha256:bHash}),/IDENTITY_DENIED/),
    assert.rejects(()=>gate.execute(token,b.projectId,'file-tool',{op:'delete',path:'b.txt',expectedSha256:bHash}),/IDENTITY_DENIED/),
    assert.rejects(()=>gate.execute(bToken,projectId,'file-tool',{op:'read',path:'math.js'}),/IDENTITY_DENIED/),
    assert.rejects(()=>gate.execute(token,projectId,'file-tool',{op:'read',path:bFile}),/PLUGIN_PATH_INVALID/),
    gate.execute(bToken,b.projectId,'file-tool',{op:'create',path:'b-after.txt',content:'B still works'}),
  ]);
  assert.equal(sha256(fs.readFileSync(bFile)),bHash);
  if(process.platform==='win32'){
    fs.symlinkSync(b.root,path.join(worktree,'cross-junction'),'junction');
    await assert.rejects(()=>gate.execute(token,projectId,'file-tool',{op:'read',path:'cross-junction/b.txt'}),/PLUGIN_PATH_ESCAPE/);
    fs.rmdirSync(path.join(worktree,'cross-junction'));
  }
  console.log(JSON.stringify({singleDatabase:db.name,projects:[projectId,b.projectId],crossReadWriteDeleteDenied:true,independentProgress:true}));
  const diff=execFileSync('git',['diff','--','math.js'],{cwd:worktree,encoding:'utf8'});
  assert.match(diff,/a\+b/);
  const priorCompile=await gate.execute(token,projectId,'test-runner',{op:'compile'});
  assert.equal(priorCompile.output.status,'PASS');
  const featureSources={
    'math.ts':'export const add=(a:number,b:number)=>a+b; export const multiply=(a:number,b:number)=>a*b;',
    'index.ts':"export {add,multiply} from './math';",
  };
  for(const [name,content] of Object.entries(featureSources)){
    const expectedSha256=sha256(fs.readFileSync(path.join(worktree,name)));
    await gate.execute(token,projectId,'file-tool',{op:'write',path:name,expectedSha256,content});
  }
  const compile=await gate.execute(token,projectId,'test-runner',{op:'compile'});
  assert.equal(compile.output.status,'PASS');
  assert.equal(fs.readFileSync(path.join(root,'index.ts'),'utf8'),"export {add} from './math';");
  const runtimeFeature={
    'math.js':fixed+'exports.multiply=(a,b)=>a*b;\n',
    'math.test.js':fs.readFileSync(path.join(worktree,'math.test.js'),'utf8')+
      "\nrequire('node:test')('multiplication',()=>require('node:assert/strict').equal(require('./math').multiply(2,3),6));",
  };
  for(const [name,content] of Object.entries(runtimeFeature)){
    const expectedSha256=sha256(fs.readFileSync(path.join(worktree,name)));
    await gate.execute(token,projectId,'file-tool',{op:'write',path:name,expectedSha256,content});
  }
  const feature=await gate.execute(token,projectId,'test-runner',{op:'file',path:'math.test.js'});
  assert.equal(feature.output.status,'PASS');
  assert.equal(feature.output.passed,2);
  console.log(JSON.stringify({featureCompiled:true,featureTests:feature.output,files:Object.keys(featureSources),compile:compile.output}));
  const applyHash=projectApplicationHash(projectId, root, baseline.hash, ['math.js']);
  const applyPayload={ approvalId:crypto.randomUUID(), bossId:'boss', sessionId:'boss-session', targetType:'PROJECT_APPLICATION', targetId:projectId, targetHash:applyHash, purpose:'PROJECT_APPLICATION', decision:'APPROVED' as const, nonce:crypto.randomUUID(), issuedAt:Date.now(), expiresAt:Date.now()+60000 };
  ctx.approvals.create({ ...applyPayload, signature:crypto.sign(null,Buffer.from(canonicalJson(applyPayload)),keys.privateKey).toString('base64') });
  modes.apply(projectId, applyPayload.approvalId, ['math.js']);
  assert.match(fs.readFileSync(path.join(root,'math.js'),'utf8'),/multiply/);
  modes.rollback(projectId);
  assert.equal(sha256(fs.readFileSync(path.join(root,'math.js'))),sha256(buggy));
  fs.writeFileSync(path.join(worktree,'interrupted.tmp'),'partial');
  modes.recoverWorktree(projectId);
  assert.equal(fs.existsSync(path.join(worktree,'interrupted.tmp')),false);
  assert.equal(fs.readFileSync(path.join(worktree,'math.js'),'utf8'),buggy);
  console.log(JSON.stringify({ok:true,worktree,originalUnchanged:true,originalHash:sha256(buggy),before:before.output,after:after.output,diff},null,2));
  db.close();
}
main().catch(error => { console.error(error); process.exit(1); });
