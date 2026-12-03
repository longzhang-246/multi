'use strict';
const assert = require('node:assert/strict');
const {spawn,spawnSync}=require('node:child_process');
const crypto=require('node:crypto');
const fs=require('node:fs'), os=require('node:os'), path=require('node:path');
const {once}=require('node:events');
const launcher=path.resolve(__dirname,'../dist/native/auto-runner-launcher.exe');
const role=process.argv[2], dir=process.argv[3], mode=process.argv[4];
const record=(name)=>fs.writeFileSync(path.join(dir,name),String(process.pid));
if(role==='grand') {record('grand');setInterval(()=>{},500);}
else if(role==='worker') {
  record('worker');spawn(process.execPath,[__filename,'grand',dir],{stdio:'ignore'});
  if(mode==='normal') setTimeout(()=>process.exit(0),800);
  else setInterval(()=>{},500);
} else if(role==='owner') {
  record('owner');
  const jobName='Local\\Multi3Runner-'+crypto.randomUUID().replace(/-/g,'');
  fs.writeFileSync(path.join(dir,'job'),jobName);
  const child=spawn(launcher,['--owner',String(process.pid),'--job',jobName,process.execPath,__filename,'worker',dir,mode],{stdio:'inherit'});
  fs.writeFileSync(path.join(dir,'launcher'),String(child.pid));
  if(mode==='crash') {
    const poll=setInterval(()=>{if(fs.existsSync(path.join(dir,'grand'))){clearInterval(poll);process.abort();}},30);
  }
  if(mode==='timeout'||mode==='cancel') {
    const stop=setInterval(()=>{
      if(fs.existsSync(path.join(dir,'grand')) &&
          (mode==='timeout'||fs.existsSync(path.join(dir,'cancel')))) {
        clearInterval(stop);child.kill();
      }
    },30);
  }
  child.on('close',()=>{});
} else if(process.platform==='win32') {
  const sleep=(ms)=>new Promise(r=>setTimeout(r,ms));
  const alive=(pid)=>{try{process.kill(pid,0);return true;}catch(e){if(e.code==='ESRCH')return false;throw e;}};
  (async()=>{
    for(const mode of ['normal','timeout','cancel','forced','crash']){
      const dir=fs.mkdtempSync(path.join(os.tmpdir(),'m3-owner-'));
      const owner=spawn(process.execPath,[__filename,'owner',dir,mode],{stdio:'ignore',windowsHide:true});
      const closed=once(owner,'exit');
      const names=['owner','launcher','worker','grand'];
      for(let i=0;i<100&&!names.every(n=>fs.existsSync(path.join(dir,n)));i++) await sleep(30);
      const pids=names.map(n=>Number(fs.readFileSync(path.join(dir,n),'utf8')));
      const job=fs.readFileSync(path.join(dir,'job'),'utf8');
      if(['cancel','forced'].includes(mode)) assert.equal(spawnSync(launcher,['--probe-job',job]).status,125);
      if(mode==='forced') {
        const contender=spawnSync(launcher,['--owner',String(process.pid),'--job',job,process.execPath,'-e','process.exit(0)'],{encoding:'utf8'});
        assert.equal(contender.status,126);
        assert.match(contender.stderr,/JOB_ALREADY_ACTIVE/);
        assert.ok(pids.every(alive));
        console.log(JSON.stringify({job,recoveryContenderExit:contender.status,originalJobStillActive:true}));
      }
      if(mode==='cancel') fs.writeFileSync(path.join(dir,'cancel'),'cancel');
      if(mode==='forced') owner.kill('SIGKILL');
      await closed;
      for(let i=0;i<100&&pids.some(alive);i++) await sleep(30);
      assert.deepEqual(pids.filter(alive),[]);
      assert.equal(spawnSync(launcher,['--probe-job',job]).status,0);
      console.log(JSON.stringify({mode,pids,job,remaining:[]}));
    }
  })().catch(e=>{console.error(e);process.exitCode=1;});
}
