import { test } from 'node:test';
import assert from 'node:assert/strict';
import { messagingFromClient } from '../fromClient';
import { MemoryStorage } from '../storage';
import { settle } from './fakes';

const answer = (status: number, result: unknown) =>
  new Response(JSON.stringify({ isError: status >= 400, result }), { status, headers: { 'Content-Type': 'application/json' } });

function clientWith(session: any, fetchImpl: typeof fetch, renew: () => Promise<boolean>) {
  return { http: { baseUrl: 'https://api.test', _customFetch: fetchImpl, renew }, tokenStore: { getToken: () => session.jwtToken, getSession: () => session } };
}

test('a group send with an expired sign-in renews it once', async () => {
  const session = { avatarId: 'me', jwtToken: 'old' };
  let renewals = 0;
  const fetchImpl = (async (_url: any, init: any) => {
    if (init?.headers?.Authorization !== 'Bearer new') return answer(401, null);
    return answer(200, []);
  }) as typeof fetch;
  const chat = messagingFromClient(clientWith(session, fetchImpl, async () => {
    renewals++;
    await settle(5);
    session.jwtToken = 'new';
    return true;
  }), 'me', { storage: new MemoryStorage(), realtime: false });
  const internals = chat as any;
  await Promise.all([1, 2, 3].map(() => internals.withAuth(() => internals.api.deviceKeys('them'))));
  assert.equal(renewals, 1);
  assert.equal(chat.getState().authRequired, false);
});

test('another avatar signing in elsewhere stops this chat using the session', async () => {
  const session = { avatarId: 'someone-else', jwtToken: 'theirs' };
  const sent: unknown[] = [];
  const fetchImpl = (async (_url: any, init: any) => { sent.push(init?.headers?.Authorization); return answer(401, null); }) as typeof fetch;
  let renewals = 0;
  const chat = messagingFromClient(clientWith(session, fetchImpl, async () => { renewals++; return true; }), 'me', { storage: new MemoryStorage(), realtime: false });
  const internals = chat as any;
  await assert.rejects(internals.withAuth(() => internals.api.deviceKeys('them')));
  assert.deepEqual(sent, [undefined]);
  assert.equal(renewals, 0);
});
