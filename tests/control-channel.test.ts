import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ControlChannelAdapter } from '../src/core/worker/control-channel';

test('Control：正常 ACK 匹配 requestId', async () => {
  const control = new ControlChannelAdapter();
  const response = await control.request('pause', async (message) => ({ type: 'paused', requestId: String(message.requestId) }), { requestId: 'c1' });
  assert.equal(response.type, 'paused');
});

test('Control：错误 requestId 拒绝', async () => {
  const control = new ControlChannelAdapter();
  await assert.rejects(
    () => control.request('resume', async () => ({ type: 'resumed', requestId: 'wrong' }), { requestId: 'c2', maxAttempts: 1 }),
    /requestId mismatch/,
  );
});

test('Control：重复请求幂等，不再发送', async () => {
  const control = new ControlChannelAdapter();
  let calls = 0;
  const send = async (message: Record<string, unknown>) => { calls += 1; return { type: 'paused', requestId: String(message.requestId) }; };
  await control.request('pause', send, { requestId: 'c3' });
  await control.request('pause', send, { requestId: 'c3' });
  assert.equal(calls, 1);
});

test('Control：ACK 丢失有限重试后成功', async () => {
  const control = new ControlChannelAdapter();
  let calls = 0;
  const response = await control.request('resume', async (message) => {
    calls += 1;
    if (calls === 1) throw new Error('ack lost');
    return { type: 'resumed', requestId: String(message.requestId) };
  }, { requestId: 'c4', maxAttempts: 2 });
  assert.equal(response.type, 'resumed');
  assert.equal(calls, 2);
});

test('Control：超时后明确失败，不无限等待', async () => {
  const control = new ControlChannelAdapter();
  await assert.rejects(
    () => control.request('cancel', async () => { throw new Error('timeout'); }, { requestId: 'c5', maxAttempts: 2 }),
    /failed\/timeout/,
  );
});
