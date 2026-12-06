'use strict';

const path = require('node:path');
const { startServer } = require('../dist/src/server');

async function main() {
  if (!process.send || !process.argv[2]) throw new Error('Start through the Electron fixture');
  const baseDir = path.resolve(process.argv[2]);
  const server = await startServer({
    port: 0, baseDir, dashboardDir: path.resolve(__dirname, '../dashboard'),
    scriptedOnly: { payloads: { 'app.js': 'module.exports = 2;\n' } },
  });
  process.once('disconnect', async () => {
    server.server.closeAllConnections();
    await server.close();
  });
  const rootPath = path.join(baseDir, 'project');
  const project = server.store.createProject({ name: 'UI-01 隔离验收项目', rootPath, baseBranch: 'main' });
  server.store.createProject({ name: '备用验收项目', rootPath, baseBranch: 'main' });
  process.send({ url: server.url, project });
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
  process.disconnect?.();
});
