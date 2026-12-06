'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { readEvents } = require('./events.cjs');
test('reads multiple complete records and skips blank lines', () => {
  assert.deepEqual(readEvents([Buffer.from('{"id":1}\n\n{"id":2}\n')]), [{id:1},{id:2}]);
});
test('reads a record split across chunks and a final line without newline', () => {
  assert.deepEqual(readEvents([Buffer.from('{"id"'),Buffer.from(':1}\n{"id":2}')]), [{id:1},{id:2}]);
});
test('preserves characters split across UTF-8 byte boundaries', () => {
  const bytes=Buffer.from('{"message":"\u4e2d\u6587"}\n');
  const cut=bytes.indexOf(0xe4)+1;
  assert.deepEqual(readEvents([bytes.subarray(0,cut),bytes.subarray(cut)]),[{message:'\u4e2d\u6587'}]);
});
test('rejects malformed nonblank records', () => {
  assert.throws(() => readEvents([Buffer.from('invalid\n')]), SyntaxError);
});
