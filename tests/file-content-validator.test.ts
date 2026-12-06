import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FileContentValidationError, validateTextFileEdit } from '../src/core/file-content-validator';

test('文件内容校验：拒绝 NUL，不写入', () => {
  assert.throws(
    () => validateTextFileEdit({ path: 'src/a.js', content: 'abc\u0000def', allowedPaths: ['src/a.js'] }),
    (error: unknown) => error instanceof FileContentValidationError && /NUL/.test(error.message),
  );
});

test('文件内容校验：拒绝空内容覆盖非空文件', () => {
  assert.throws(
    () => validateTextFileEdit({ path: 'src/a.js', content: '', existingExists: true, existingContent: 'old' }),
    /空内容/,
  );
});

test('文件内容校验：拒绝二进制文本协议', () => {
  assert.throws(
    () => validateTextFileEdit({ path: 'assets/logo.png', content: 'not-binary' }),
    /二进制/,
  );
});

test('文件内容校验：拒绝路径穿越', () => {
  assert.throws(
    () => validateTextFileEdit({ path: '../secret.txt', content: 'x' }),
    /路径|越界|不允许/,
  );
});

test('文件内容校验：合法文本通过', () => {
  assert.equal(
    validateTextFileEdit({ path: 'src/a.js', content: "'use strict';\nconst x = 1;\n", allowedPaths: ['src/a.js'] }),
    'src/a.js',
  );
});
