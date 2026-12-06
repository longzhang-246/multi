'use strict';
// Deployment only: no AI execution capability, project data or Provider credentials.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const net = require('node:net');
const {execFileSync} = require('node:child_process');

function prepare(destination, host, copyOnly=false, port=9443, inspectOnly=false, codexFixture=false) {
  if (process.platform !== 'win32' || net.isIP(host) !== 4) throw new Error('WINDOWS_IPV4_REQUIRED');
  if(!Number.isInteger(port)||port<1024||port>65535)throw new Error('DEPLOYMENT_PORT_INVALID');
  if([copyOnly,inspectOnly,codexFixture].filter(Boolean).length>1)throw new Error('DEPLOYMENT_SCOPE_CONFLICT');
  const root = path.resolve(destination);
  if (fs.existsSync(root)) throw new Error('DEPLOYMENT_DESTINATION_EXISTS');
  const source = path.resolve(__dirname,'..');
  if(execFileSync('git',['status','--porcelain'],{cwd:source,encoding:'utf8',windowsHide:true}).trim()) {
    throw new Error('CLEAN_SOURCE_CHECKPOINT_REQUIRED');
  }
  const native = path.join(source,'dist/native/plugin-sandbox.exe');
  execFileSync(native,['--private-dir',root],{windowsHide:true,stdio:'pipe',shell:false});
  const pki = path.join(root,'private-pki');
  const media = path.join(root,'guest-media');
  fs.mkdirSync(pki); fs.mkdirSync(media);
  const openssl = path.join(process.env.ProgramFiles,'Git/usr/bin/openssl.exe');
  const opensslRun = args => execFileSync(openssl,args,{cwd:pki,windowsHide:true,stdio:'pipe',shell:false});
  opensslRun(['req','-x509','-newkey','rsa:3072','-nodes','-sha256','-days','2',
    '-subj','/CN=Multi3 Stage9 Dedicated Deployment CA','-keyout','ca.key','-out','ca.pem']);
  const nodeId = 'Multi-Worker-01-' + crypto.randomBytes(6).toString('hex');
  for (const [name,cn,usage,san] of [
    ['controller','Multi3 Stage9 Controller','serverAuth','IP:'+host],
    ['node',nodeId,'clientAuth','URI:urn:multi3:node:'+nodeId],
  ]) {
    opensslRun(['req','-new','-newkey','rsa:3072','-nodes','-sha256','-subj','/CN='+cn,
      '-keyout',name+'.key','-out',name+'.csr']);
    fs.writeFileSync(path.join(pki,name+'.ext'),[
      'basicConstraints=critical,CA:FALSE','keyUsage=critical,digitalSignature,keyEncipherment',
      'extendedKeyUsage='+usage,'subjectAltName='+san,
    ].join('\n'),{flag:'wx'});
    opensslRun(['x509','-req','-in',name+'.csr','-CA','ca.pem','-CAkey','ca.key','-CAcreateserial',
      '-out',name+'.pem','-days','2','-sha256','-extfile',name+'.ext']);
    opensslRun(['verify','-CAfile','ca.pem','-purpose',usage==='serverAuth'?'sslserver':'sslclient',name+'.pem']);
  }
  const files = [
    ['dist/src/worker/node-agent.js','app/worker/node-agent.js'],
    ['dist/src/worker/codex-fixture-runner.js','app/worker/codex-fixture-runner.js'],
    ['dist/src/worker/process-lock.js','app/worker/process-lock.js'],
    ['dist/src/worker/observed-agent.js','app/worker/observed-agent.js'],
    ['dist/src/worker/exit-evidence.js','app/worker/exit-evidence.js'],
    ['dist/src/worker/environment-evidence.js','app/worker/environment-evidence.js'],
    ['dist/native/worker-inspection.exe','native/worker-inspection.exe'],
    ['dist/native/auto-runner-launcher.exe','native/auto-runner-launcher.exe'],
    ['dist/src/worker/control-client.js','app/worker/control-client.js'],
    ['dist/src/worker/task-receiver.js','app/worker/task-receiver.js'],
    ['dist/src/worker/task-journal.js','app/worker/task-journal.js'],
    ['dist/src/worker/snapshot-transfer.js','app/worker/snapshot-transfer.js'],
    ['dist/src/core/multi3/json-hash.js','app/core/multi3/json-hash.js'],
    ['dist/src/core/multi3/plugin-resources.js','app/core/multi3/plugin-resources.js'],
    ['dist/native/plugin-sandbox.exe','private-directory-helper.exe'],
    ['scripts/install-windows-heartbeat.cjs','install-windows-heartbeat.cjs'],
  ];
  for(const [input,output] of files) {
    const target=path.join(media,output);fs.mkdirSync(path.dirname(target),{recursive:true});
    fs.copyFileSync(path.join(source,input),target,fs.constants.COPYFILE_EXCL);
  }
  for(const [input,output] of [['ca.pem','ca.pem'],['node.pem','node.pem'],['node.key','node.key']]) {
    fs.copyFileSync(path.join(pki,input),path.join(media,output),fs.constants.COPYFILE_EXCL);
  }
  const controllerCert=fs.readFileSync(path.join(pki,'controller.pem'),'utf8');
  const nodeCert=fs.readFileSync(path.join(pki,'node.pem'),'utf8');
  const configuration={nodeId,controllerUrl:'https://'+host+':'+port,
    controllerFingerprint:new crypto.X509Certificate(controllerCert).fingerprint256,
    certificateFile:'node.pem',privateKeyFile:'node.key',caFile:'ca.pem'};
  if(copyOnly||codexFixture)configuration.receiveTasks=true;
  if(codexFixture)configuration.runCodexFixture=true;
  fs.writeFileSync(path.join(media,'node-configuration.json'),JSON.stringify(configuration,null,2),{flag:'wx'});
  fs.writeFileSync(path.join(media,'Start-Worker-Node.cmd'),[
    '@echo off','"%ProgramFiles%\\nodejs\\node.exe" "%~dp0install-windows-heartbeat.cjs"',
    'echo Node exit code: %ERRORLEVEL%','pause','',
  ].join('\r\n'),{flag:'wx'});
  const head=execFileSync('git',['rev-parse','HEAD'],{cwd:source,encoding:'utf8',windowsHide:true}).trim();
  const scope=codexFixture?'CODEX_NDJSON_FIXTURE_ONLY; OS isolation UNPROVEN':inspectOnly?'ENVIRONMENT_INSPECTION_ONLY; taskExecutionEnabled=false; OS isolation UNPROVEN':
    copyOnly?'PROJECT_COPY_ONLY; taskExecutionEnabled=false; OS isolation UNPROVEN':'HEARTBEAT_ONLY; taskExecutionEnabled=false; OS isolation UNPROVEN';
  const manifest={sourceHead:head,nodeId,scope,
    files:[]};
  function scan(directory,relative='') {
    for(const entry of fs.readdirSync(directory,{withFileTypes:true})) {
      const name=relative+entry.name;
      if(entry.isDirectory()) scan(path.join(directory,entry.name),name+'/');
      else manifest.files.push({path:name,sha256:crypto.createHash('sha256').update(fs.readFileSync(path.join(media,name))).digest('hex')});
    }
  }
  scan(media);
  fs.writeFileSync(path.join(media,'package-manifest.json'),JSON.stringify(manifest,null,2),{flag:'wx'});
  const metadata={sourceHead:head,nodeId,host,port,preparedAt:new Date().toISOString(),
    ...((copyOnly||codexFixture)?{projectId:'transport-'+crypto.randomUUID()}:{}),
    nodeFingerprint:new crypto.X509Certificate(nodeCert).fingerprint256,
    scope:manifest.scope,activationBasis:codexFixture?'Dedicated Codex NDJSON fixture only; no production authorization.':copyOnly?'User Stage9 approved project-copy transport test; no code execution or real AI acceptance.':
      inspectOnly?'User Stage9 authorized read-only Windows environment inspection; no security settings changed or execution approved.':
        'User Stage9 deployment instruction; heartbeat only. Not independent acceptance.',
    ...(inspectOnly?{inspectionToolSha256:manifest.files.find(file=>file.path==='native/worker-inspection.exe').sha256}:{}),
    manifestSha256:crypto.createHash('sha256').update(JSON.stringify(manifest,null,2)).digest('hex')};
  fs.writeFileSync(path.join(root,'deployment.json'),JSON.stringify(metadata,null,2),{flag:'wx'});
  console.log(JSON.stringify({root,media,...metadata},null,2));
}
if(require.main===module) {
  try {const portArg=process.argv.find(arg=>arg.startsWith('--port='));
    prepare(process.argv[2],process.argv[3],process.argv.includes('--copy-only'),portArg?Number(portArg.slice(7)):9443,process.argv.includes('--inspect-only'),process.argv.includes('--codex-fixture'));
  } catch(error) {console.error(error.message);process.exitCode=1;}
}
module.exports={prepare};
