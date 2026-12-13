'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { OASISClient } = require('..');

function client(calls) {
  return new OASISClient({
    baseUrl: 'http://127.0.0.1:1',
    fetchImpl: async (url, options) => {
      calls.push({ url: String(url), method: options.method, body: options.body ? JSON.parse(options.body) : undefined });
      return new Response('{"isError":false,"result":{}}', { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
  });
}

test('holoNETSandbox calls every api/sandbox/holonet route with the right verb', async () => {
  const calls = [];
  const s = client(calls).holoNETSandbox;
  await s.getStatus();
  await s.getData();
  await s.saveData({ key: 'colour', value: 'blue' });
  await s.deleteData({ key: 'colour' });
  await s.getBoard();
  await s.postToBoard({ text: 'hello' });
  await s.saveAndReadRecord({ text: 'hello' });
  await s.runDemo({ name: 'counter' });
  await s.compare({ text: 'hello' });
  await s.startHyperNET({ nodes: 3 });
  await s.getHyperNET({ id: 'run1', after: 2 });
  const base = 'http://127.0.0.1:1/api/sandbox/holonet/';
  assert.deepEqual(calls.map((c) => `${c.method} ${c.url.replace(base, '')}`), [
    'GET status', 'GET data', 'PUT data/colour', 'DELETE data/colour', 'GET board', 'POST board', 'POST records',
    'POST demos/counter', 'POST compare', 'POST hypernet', 'GET hypernet/run1?after=2'
  ]);
  assert.deepEqual(calls[2].body, { value: 'blue' });
  assert.deepEqual(calls[5].body, { text: 'hello' });
});

test('subscription.getDelegatedAllowance posts to api/subscription/usage/allowance-delegated', async () => {
  const calls = [];
  await client(calls).subscription.getDelegatedAllowance({ avatarId: 'a1' });
  assert.equal(calls[0].method, 'POST');
  assert.equal(calls[0].url, 'http://127.0.0.1:1/api/subscription/usage/allowance-delegated');
});
