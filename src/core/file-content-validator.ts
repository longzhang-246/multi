import { normalizeClaimPath } from './security';

export class FileContentValidationError extends Error {
  readonly errorCode = 'file_validation';
  constructor(message: string) { super(message); this.name = 'FileContentValidationError'; }
}

export interface TextFileEditInput {
  path: string;
  content: string;
  existingContent?: string;
  existingExists?: boolean;
  allowedPaths?: string[];
}

const BINARY_EXTENSIONS = /\.(png|jpe?g|gif|webp|ico|pdf|zip|7z|exe|dll|so|dylib|woff2?|ttf|mp4|mov|mp3|wav)$/i;
function hasLoneSurrogate(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code >= 0xD800 && code <= 0xDBFF) {
      const next = value.charCodeAt(i + 1);
      if (!(next >= 0xDC00 && next <= 0xDFFF)) return true;
      i += 1;
    } else if (code >= 0xDC00 && code <= 0xDFFF) {
      return true;
    }
  }
  return false;
}

/**
 * 文本 JSON 编辑协议的统一写入前校验。
 * 二进制文件必须走独立协议；这里不做“删除 NUL 后继续”。
 */
export function validateTextFileEdit(input: TextFileEditInput): string {
  const normalized = normalizeClaimPath(input.path);
  if (input.allowedPaths && !input.allowedPaths.map(normalizeClaimPath).includes(normalized)) {
    throw new FileContentValidationError(`文件不在声明范围: ${normalized}`);
  }
  if (BINARY_EXTENSIONS.test(normalized)) {
    throw new FileContentValidationError(`文本读写协议不支持二进制文件: ${normalized}`);
  }
  if (input.content.includes('\u0000')) {
    throw new FileContentValidationError(`文件内容包含 NUL 字符: ${normalized}`);
  }
  if (hasLoneSurrogate(input.content)) {
    throw new FileContentValidationError(`文件内容编码非法（孤立代理字符）: ${normalized}`);
  }
  if (input.content.includes('\uFFFD')) {
    throw new FileContentValidationError(`文件内容包含替换字符，疑似编码/截断损坏: ${normalized}`);
  }
  if (input.existingExists && (input.existingContent || '').length > 0 && input.content.length === 0) {
    throw new FileContentValidationError(`拒绝用空内容覆盖非空文件: ${normalized}`);
  }
  if (input.content.length > 2 * 1024 * 1024) {
    throw new FileContentValidationError(`文件内容超过文本上限: ${normalized}`);
  }
  return normalized;
}
