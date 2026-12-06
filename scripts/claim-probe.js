'use strict';
const path = require('node:path');
const { ProjectLogStore } = require(path.join(__dirname, '..', 'dist', 'src', 'core', 'project-log'));
const { LogConsistencyGuard } = require(path.join(__dirname, '..', 'dist', 'src', 'core', 'log-consistency'));
const [runsDir, taskKey] = process.argv.slice(2);
const guard = new LogConsistencyGuard(new ProjectLogStore(runsDir, 'p'), runsDir);
const result = guard.reserveIntegration(taskKey);
process.stdout.write(JSON.stringify(result));
