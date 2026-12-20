'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { OASISClient } = require('../index.js');

test('getWeightingDisplayNames calls GET api/karma/weightings/display-names', async () => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, init });
    return { ok: true, status: 200, text: async () => JSON.stringify({ isError: false, result: { OurWorlBeATeamPlayer: 'Our World Be A Team Player' } }) };
  };
  const oasis = new OASISClient({ baseUrl: 'https://api.example.test', persistSession: false, fetchImpl });
  const res = await oasis.karma.getWeightingDisplayNames();
  // The SDK camel-cases response keys; the raw body keeps the enum member name.
  assert.equal(res.raw.result.OurWorlBeATeamPlayer, 'Our World Be A Team Player');
  assert.equal(calls.length, 1);
  assert.ok(calls[0].url.endsWith('/api/karma/weightings/display-names'), calls[0].url);
  assert.equal(calls[0].init.method, 'GET');
});
