'use strict';

// The WEB4 register response puts the verification token next to the new avatar's fields, at
// result.result.verificationToken, only for a caller allowed to verify without the email. These tests pin how the SDK
// surfaces that shape: res.result is the avatar (with verificationToken when present) and res.raw keeps the envelope.

const test = require('node:test');
const assert = require('node:assert/strict');
const { OASISClient } = require('..');

function clientAnswering(body, calls = []) {
  return new OASISClient({
    baseUrl: 'http://127.0.0.1:1',
    fetchImpl: async (url, options) => {
      calls.push({ url: String(url), method: options.method, body: options.body ? JSON.parse(options.body) : undefined });
      return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
  });
}

const avatarId = '6f1c2a4e-1111-4222-8333-944455556666';

function registerResponse(avatar) {
  return {
    result: { isError: false, isSaved: true, message: 'Avatar Created Successfully.', result: avatar },
    oasisVersion: 'test', statusCode: 200
  };
}

test('register surfaces the token at result.verificationToken when the server returns it', async () => {
  const calls = [];
  const oasis = clientAnswering(registerResponse({ id: avatarId, username: 'buyer01', email: 'buyer01@ci.invalid', verificationToken: 'tok-123' }), calls);

  const res = await oasis.avatar.register({ Email: 'buyer01@ci.invalid', Username: 'buyer01', Password: 'p', ConfirmPassword: 'p', SuppressVerificationEmail: true });

  assert.equal(res.isError, false);
  assert.equal(res.result.id, avatarId);
  assert.equal(res.result.verificationToken, 'tok-123');
  assert.equal(res.raw.result.result.verificationToken, 'tok-123');
  assert.equal(calls[0].method, 'POST');
  assert.equal(calls[0].url, 'http://127.0.0.1:1/api/avatar/register');
  assert.equal(calls[0].body.SuppressVerificationEmail, true);
});

test('register without a token leaves verificationToken undefined', async () => {
  const oasis = clientAnswering(registerResponse({ id: avatarId, username: 'someone', email: 'someone@example.org' }));

  const res = await oasis.avatar.register({ Email: 'someone@example.org', Username: 'someone', Password: 'p', ConfirmPassword: 'p' });

  assert.equal(res.isError, false);
  assert.equal(res.result.id, avatarId);
  assert.equal(res.result.verificationToken, undefined);
  assert.equal(Object.prototype.hasOwnProperty.call(res.raw.result.result, 'verificationToken'), false);
});

test('auth.register returns the registered avatar, token included when present, and a session', async () => {
  const oasis = clientAnswering(registerResponse({ id: avatarId, username: 'ada', email: 'ada@ci.invalid', verificationToken: 'tok-456' }));

  const res = await oasis.auth.register({ firstName: 'Ada', lastName: 'Lovelace', email: 'ada@ci.invalid', password: 'p' });

  assert.equal(res.result.verificationToken, 'tok-456');
  assert.equal(res.session.avatarId, avatarId);
});
