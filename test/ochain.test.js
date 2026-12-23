'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { OASISClient } = require('..');

test('oChain calls the verify and proof routes', async () => {
  const calls = [];
  const client = new OASISClient({
    baseUrl: 'http://127.0.0.1:1',
    fetchImpl: async (url, options) => {
      calls.push({ route: `${options.method} ${String(url).replace('http://127.0.0.1:1/', '')}`, body: options.body && JSON.parse(options.body) });
      return new Response('{"isError":false,"result":{}}', { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
  });
  const id = '11111111-2222-3333-4444-555555555555';
  await client.oChain.verify({ holonId: id, includeReplicas: true });
  await client.oChain.getProof({ holonId: id, version: 3, rootHolonId: id });
  assert.deepEqual(calls.map((c) => c.route), [
    `GET api/ochain/verify/${id}?includeReplicas=true`,
    `GET api/ochain/proof/${id}/3?rootHolonId=${id}`
  ]);
});
