'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { sumRange } = require('../src/moduleB');
test('sumRange', () => assert.equal(sumRange(5), 15));
