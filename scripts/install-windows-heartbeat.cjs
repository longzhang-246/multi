'use strict';
const fs=require('node:fs');
const path=require('node:path');
const crypto=require('node:crypto');
const {execFileSync,spawn}=require('node:child_process');

async function main() {
  if(process.platform!=='win32') throw new Error('WINDOWS_GUEST_REQUIRED');
  const powershell=path.join(process.env.SystemRoot,'System32/WindowsPowerShell/v1.0/powershell.exe');
  const system=JSON.parse(execFileSync(powershell,['-NoProfile','-Command',
    '(Get-CimInstance Win32_ComputerSystem | Select-Object Manufacturer,Model) | ConvertTo-Json -Compress'],
    {encoding:'utf8',windowsHide:true,shell:false}));
  if(system.Manufacturer!=='Microsoft Corporation'||system.Model!=='Virtual Machine') throw new Error('HYPERV_GUEST_REQUIRED');
  const manifest=JSON.parse(fs.readFileSync(path.join(__dirname,'package-manifest.json'),'utf8'));
  if(manifest.scope!=='HEARTBEAT_ONLY; taskExecutionEnabled=false; OS isolation UNPROVEN') throw new Error('PACKAGE_SCOPE_INVALID');
  if(!/^[a-zA-Z0-9._-]{1,80}$/.test(manifest.nodeId)) throw new Error('NODE_ID_INVALID');
  const seen=new Set();
  for(const file of manifest.files) {
    if(typeof file.path!=='string'||!/^[-a-zA-Z0-9._/]+$/.test(file.path)||
       file.path.split('/').some(part=>!part||part==='.'||part==='..')||seen.has(file.path.toLowerCase())) {
      throw new Error('PACKAGE_PATH_INVALID');
    }
    seen.add(file.path.toLowerCase());
    const source=path.join(__dirname,file.path);
    const stat=fs.lstatSync(source);
    if(!stat.isFile()||stat.isSymbolicLink()||
       crypto.createHash('sha256').update(fs.readFileSync(source)).digest('hex')!==file.sha256) throw new Error('PACKAGE_HASH_MISMATCH');
  }
  const root=path.join(process.env.LOCALAPPDATA,'MultiWorker-Deployments',manifest.nodeId);
  if(fs.existsSync(root)) throw new Error('DEPLOYMENT_ALREADY_INSTALLED: preserve the existing directory');
  fs.mkdirSync(path.dirname(root),{recursive:true});
  execFileSync(path.join(__dirname,'private-directory-helper.exe'),['--private-dir',root],{windowsHide:true,shell:false});
  for(const file of manifest.files) {
    const target=path.join(root,file.path);fs.mkdirSync(path.dirname(target),{recursive:true});
    fs.copyFileSync(path.join(__dirname,file.path),target,fs.constants.COPYFILE_EXCL);
    if(crypto.createHash('sha256').update(fs.readFileSync(target)).digest('hex')!==file.sha256) throw new Error('INSTALLED_HASH_MISMATCH');
  }
  fs.copyFileSync(path.join(__dirname,'package-manifest.json'),path.join(root,'package-manifest.json'),fs.constants.COPYFILE_EXCL);
  console.log('Installed dedicated heartbeat node. No project tasks or arbitrary commands are enabled.');
  console.log('Node logs: '+path.join(process.env.LOCALAPPDATA,'MultiWorker-Node',manifest.nodeId));
  const child=spawn(process.execPath,[path.join(root,'app/worker/node-agent.js'),path.join(root,'node-configuration.json')],
    {cwd:root,stdio:'inherit',windowsHide:true,shell:false});
  const exit=await new Promise((resolve,reject)=>{child.once('error',reject);child.once('close',resolve);});
  if(exit!==0) throw new Error('NODE_STOPPED_WITH_ERROR: '+exit);
}
if(require.main===module) main().catch(error=>{console.error(error.message);process.exitCode=1;});
