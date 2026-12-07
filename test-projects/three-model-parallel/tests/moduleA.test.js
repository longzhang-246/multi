'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { formatUpper } = require('../src/moduleA');
test('formatUpper', () => assert.equal(formatUpper('ab'), 'AB'));

