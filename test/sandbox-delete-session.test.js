'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { OASISClient } = require('..');

test('deleteSession sends one DELETE for the signed-in session and names no target', async () => {
  const calls = [];
  const oasis = new OASISClient({
    baseUrl: 'http://127.0.0.1:1',
    fetchImpl: async (url, options) => {
      calls.push({ url: String(url), method: options.method });
      return new Response('{"isError":false,"result":{"avatarRemoved":true}}', { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
  });

  const response = await oasis.sandbox.deleteSession();

  assert.equal(response.isError, false);
  assert.deepEqual(calls, [{ url: 'http://127.0.0.1:1/api/sandbox/session', method: 'DELETE' }]);
});
