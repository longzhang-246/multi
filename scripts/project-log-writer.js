'use strict';
const path = require('node:path');
const { ProjectLogStore } = require(path.join(__dirname, '..', 'dist', 'src', 'core', 'project-log'));

const [runsDir, projectId, prefix, countText] = process.argv.slice(2);
const count = Number(countText || 50);
const store = new ProjectLogStore(runsDir, projectId);
for (let i = 0; i < count; i += 1) {
  store.append({
    eventId: `${prefix}-${i}`,
    type: 'multi.process.probe',
    taskId: `task-${prefix}`,
    workerId: `worker-${prefix}`,
    data: { i, pid: process.pid },
  });
}
console.log(JSON.stringify({ prefix, pid: process.pid, count }));
