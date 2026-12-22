'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { OASISClient } = require('..');

function client(calls) {
  return new OASISClient({
    baseUrl: 'http://127.0.0.1:1',
    fetchImpl: async (url, options) => {
      calls.push({ url: String(url), method: options.method, credentials: options.credentials, body: options.body ? JSON.parse(options.body) : undefined });
      return new Response('{"isError":false,"result":{}}', { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
  });
}

// The page binding is cookie-free: start sends SHA-256(verifier), redeem sends the verifier. Nothing needs credentials: 'include'.
test('externalAuth.start sends the challenge and redeem sends the verifier in the body, with no cookies involved', async () => {
  const calls = [];
  const verifier = crypto.randomBytes(32).toString('base64url');
  const challenge = crypto.createHash('sha256').update(verifier).digest('hex');
  const e = client(calls).externalAuth;
  await e.start({ provider: 'google', returnUrl: 'https://site/after', link: false, challenge });
  await e.redeem({ ticket: 't1', verifier });
  assert.equal(calls[0].url, 'http://127.0.0.1:1/api/avatar/external/google/start');
  assert.equal(calls[0].body.challenge, challenge);
  assert.equal(calls[1].url, 'http://127.0.0.1:1/api/avatar/external/redeem');
  assert.deepEqual(calls[1].body, { ticket: 't1', verifier });
  assert.equal(calls[0].credentials, undefined);
  assert.equal(calls[1].credentials, undefined);
});
