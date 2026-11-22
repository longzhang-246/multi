'use strict';

/**
 * 开发期桌面启动器：清理会让 Electron 以 Node 模式运行的变量。
 */
const { spawn } = require('node:child_process');
const path = require('node:path');
const fs = require('node:fs');

const root = path.resolve(__dirname, '..');
const exe = path.join(root, 'node_modules', 'electron', 'dist', 'electron.exe');
if (!fs.existsSync(exe)) {
  console.error('Electron 未安装，请运行 npm install');
  process.exit(1);
}

const env = { ...process.env, MDC_NODE_EXEC_PATH: process.execPath };
delete env.ELECTRON_RUN_AS_NODE;
const child = spawn(exe, ['.', ...process.argv.slice(2)], {
  cwd: root,
  env,
  stdio: 'inherit',
  windowsHide: false,
});
child.on('exit', (code) => process.exit(code ?? 0));
