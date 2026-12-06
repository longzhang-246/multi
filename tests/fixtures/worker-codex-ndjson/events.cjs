'use strict';

// Decode newline-delimited JSON from arbitrary byte chunks.
exports.readEvents = chunks => chunks.flatMap(chunk =>
  chunk.toString('utf8').split('\n').filter(Boolean).map(line => JSON.parse(line))
);
