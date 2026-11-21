'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { add } = require('../src/add');
test('add adds', () => assert.equal(add(2, 3), 5));
