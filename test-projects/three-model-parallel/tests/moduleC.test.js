'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { isPalindrome } = require('../src/moduleC');
test('isPalindrome', () => {
  assert.equal(isPalindrome('racecar'), true);
  assert.equal(isPalindrome('hello'), false);
});

