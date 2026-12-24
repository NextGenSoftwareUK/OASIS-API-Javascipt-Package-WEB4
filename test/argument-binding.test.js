// Deep audit SDK-3: arguments go where the controller reads them.
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { GiftsModule } = require('../src/modules/Gifts');
const { MessagingModule } = require('../src/modules/Messaging');

const record = () => {
  const calls = [];
  return { calls, request: (verb, path, options) => calls.push({ verb, path, ...options }) };
};

test('query parameters of a write go in the query string', async () => {
  const http = record();
  await new GiftsModule(http).sendGift({ toAvatarId: 'a', giftType: 'Karma', Message: 'hi' });
  assert.deepStrictEqual(http.calls[0].query, { giftType: 'Karma', message: 'hi' });
  assert.strictEqual(http.calls[0].body, undefined);
});

test('a list-bodied operation sends a bare list', async () => {
  const http = record();
  const messaging = new MessagingModule(http);
  await messaging.markMessagesAsRead(['m1']);
  await messaging.markMessagesAsRead({ messageIds: ['m2'] });
  await messaging.addGroupMembers({ conversationId: 'g', memberIds: ['x'] });
  assert.deepStrictEqual(http.calls.map((c) => c.body), [['m1'], ['m2'], ['x']]);
});

test('generated methods pass per-call options to the client', async () => {
  const http = record();
  await new GiftsModule(http).sendGift({ toAvatarId: 'a', giftType: 'Karma' }, { operationId: 'op-1', timeoutMs: 5 });
  assert.strictEqual(http.calls[0].operationId, 'op-1');
  assert.strictEqual(http.calls[0].timeoutMs, 5);
});
