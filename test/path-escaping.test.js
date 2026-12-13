'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { OASISClient } = require('../index.js');
const { resolveRoute } = require('../src/core/routeHelper.js');

function fakeFetch(body) {
  const calls = [];
  const impl = async (url, init) => {
    calls.push({ url, init });
    return { ok: true, status: 200, text: async () => (typeof body === 'string' ? body : JSON.stringify(body)) };
  };
  impl.calls = calls;
  return impl;
}

test('normal ids and ordinary values are encoded and still work', () => {
  assert.equal(resolveRoute('get-by-id/{id}', { id: 'abc-123' }).path, 'get-by-id/abc-123');
  assert.equal(resolveRoute('get-by-id/{id}', { id: '3f2504e0-4f89-11d3-9a0c-0305e82c3301' }).path, 'get-by-id/3f2504e0-4f89-11d3-9a0c-0305e82c3301');
  assert.equal(resolveRoute('x/{name}', { name: 'a b&c' }).path, 'x/a%20b%26c');
  assert.equal(resolveRoute('x/{n}', { n: 42 }).path, 'x/42');
  assert.equal(resolveRoute('x/{n}', { n: 'v1.2' }).path, 'x/v1.2');
  assert.deepEqual(resolveRoute('x/{id}', { id: 'a', other: 1 }).rest, { other: 1 });
});

test('dot segments, empty values, slashes and encoded traversal are refused', () => {
  for (const bad of ['..', '.', '', 'a/b', 'a\\b', '../x', '%2e%2e', '%2E%2E', '%2e', '%2F', '%2f', '%5C', '%252e%252e', '%252F', '..%2Fadmin']) {
    assert.throws(() => resolveRoute('get-by-id/{id}', { id: bad }), /Invalid route parameter "id"/, `value ${JSON.stringify(bad)} must be refused`);
  }
});

test('a refused value never reaches the network', async () => {
  const fetchImpl = fakeFetch({ isError: false, result: {} });
  const oasis = new OASISClient({ baseUrl: 'https://api.test', fetchImpl, persistSession: false });
  await assert.rejects(() => oasis.avatar.getById({ id: '..' }), /Invalid route parameter/);
  assert.equal(fetchImpl.calls.length, 0);
  await oasis.avatar.getById({ id: 'abc' });
  assert.equal(fetchImpl.calls.length, 1);
  assert.match(fetchImpl.calls[0].url, /\/abc$/);
});

test('normalizeKeys skips __proto__, constructor and prototype and never pollutes', async () => {
  const raw = '{"isError":false,"result":{"Name":"x","__proto__":{"polluted":true},"Constructor":{"a":1},"prototype":2,"Nested":{"__proto__":{"polluted2":true},"Ok":1},"metaData":{"__proto__":{"p3":1},"Keep":"yes"}}}';
  const fetchImpl = fakeFetch(raw);
  const oasis = new OASISClient({ baseUrl: 'https://api.test', fetchImpl, persistSession: false });
  const res = await oasis.avatar.getById({ id: 'abc' });
  const r = res.result;
  assert.equal(r.name, 'x');
  assert.equal(r.nested.ok, 1);
  assert.equal(Object.getPrototypeOf(r), Object.prototype);
  assert.equal(r.polluted, undefined);
  assert.equal(Object.getPrototypeOf(r.nested), Object.prototype);
  assert.equal(r.nested.polluted2, undefined);
  assert.equal(Object.hasOwn(r, 'constructor'), false);
  assert.equal(Object.hasOwn(r, 'prototype'), false);
  assert.equal(Object.hasOwn(r.metaData, '__proto__'), false);
  assert.equal(r.metaData.Keep, 'yes');
  assert.equal(({}).polluted, undefined);
});
