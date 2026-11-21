'use strict';
const path = require('node:path');
const { ProjectSessionLog } = require(path.join(__dirname, '..', 'dist', 'src', 'core', 'project-session-log'));
const [runsDir, projectId, index] = process.argv.slice(2);
const log = ProjectSessionLog.open(runsDir, projectId);
log.append({ eventId: `proc-${index}`, seq: Number(index), type: 'probe', projectId });
log.close();
console.log(log.sessionId);
