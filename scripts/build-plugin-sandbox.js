'use strict';
const path = require('node:path');
const fs = require('node:fs');
const { execFileSync } = require('node:child_process');
if (process.platform === 'win32') {
  const root = path.resolve(__dirname, '..');
  const output = path.join(root, 'dist/native/plugin-sandbox.exe');
  fs.mkdirSync(path.dirname(output), { recursive: true });
  const compiler = path.join(process.env.SystemRoot, 'Microsoft.NET/Framework64/v4.0.30319/csc.exe');
  execFileSync(compiler, ['/nologo', '/platform:x64', '/optimize+', '/out:' + output,
    path.join(root, 'native/plugin-sandbox/Launcher.cs')], { stdio: 'inherit', shell: false });
  execFileSync(compiler, ['/nologo', '/platform:x64', '/optimize+', '/out:' + path.join(root,'dist/native/auto-runner-launcher.exe'),
    path.join(root,'tools/SuspendedLauncher/SuspendedLauncher.cs')], { stdio: 'inherit', shell: false });
  execFileSync(compiler, ['/nologo','/platform:x64','/optimize+','/r:System.Management.dll','/r:System.Web.Extensions.dll',
    '/out:'+path.join(root,'dist/native/worker-inspection.exe'),path.join(root,'native/worker-inspection/Inspect.cs')],
    {stdio:'inherit',shell:false});
  execFileSync(compiler, ['/nologo','/target:winexe','/platform:x64','/optimize+','/codepage:65001',
    '/r:System.Management.dll','/r:System.Web.Extensions.dll','/r:System.Windows.Forms.dll','/r:System.Drawing.dll',
    '/out:'+path.join(root,'dist/native/prepare-worker-account.exe'),path.join(root,'native/worker-inspection/PrepareAccount.cs')],
    {stdio:'inherit',shell:false});
}
