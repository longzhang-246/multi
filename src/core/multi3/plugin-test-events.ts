import { DefaultSerializer, deserialize } from 'node:v8';
import fs from 'node:fs';

/**
 * Diagnostics only. Bytes on stdout are written by the same process that runs
 * untrusted test code, so a forged V8 frame is indistinguishable from a real
 * one. This function must never be used to grant PASS.
 */
export function testEvents(bytes: Buffer, eventsFile: string) {
  const serializer = new DefaultSerializer(); serializer.writeHeader();
  const header = serializer.releaseBuffer();
  let offset = 0, passed = 0, failed = 0, skipped = 0, plans = 0, completed = 0;
  const events: unknown[] = [];
  while (offset < bytes.length) {
    const start = bytes.indexOf(header, offset);
    if (start < 0) break;
    const lengthAt = start + header.length;
    if (lengthAt + 4 > bytes.length) break;
    const length = bytes.readUInt32BE(lengthAt);
    offset = lengthAt + 4 + length;
    if (length === 0 || offset > bytes.length) break;
    try {
      const { type, data } = deserialize(bytes.subarray(lengthAt + 4, offset));
      events.push({ type, data });
      if (type === 'test:plan' && data.nesting === 0) plans += 1;
      if (type === 'test:complete' && data.details?.type !== 'suite') completed += 1;
      if (type === 'test:pass' || type === 'test:fail') {
        if (data.nesting === 0) continue;
        if (data.details?.type === 'suite') continue;
        if (type === 'test:fail') failed += 1;
        else if (data.skip || data.todo) skipped += 1;
        else passed += 1;
      }
    } catch { break; }
  }
  fs.writeFileSync(eventsFile, events.map(e => JSON.stringify(e)).join('\n'), { flag: 'wx' });
  return {
    trusted: false,
    valid: false,
    reason: 'STDOUT_V8_EVENTS_UNTRUSTED',
    diagnostic: { passed, failed, skipped, plans, completed, eventCount: events.length },
    passed: 0,
    failed: 0,
    skipped: 0
  };
}
