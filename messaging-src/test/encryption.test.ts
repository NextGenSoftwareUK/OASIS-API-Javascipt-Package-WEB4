import { test } from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
// Node 18 has WebCrypto but does not expose it globally; browsers and Node 20+ do.
if (!(globalThis as any).crypto) (globalThis as any).crypto = webcrypto;
import { MessagingController } from '../controller';
import { decryptContent, encryptContent, generateDeviceIdentity, isEncrypted } from '../crypto';
import { FakeApi, asApi } from './fakes';

const context = { messageId: 'm1', fromAvatarId: 'alice' };

/** WebCrypto finishes on its own schedule, so wait for the outcome rather than a number of ticks. */
async function waitFor(done: () => boolean) {
  const deadline = Date.now() + 5000;
  while (!done()) {
    assert.ok(Date.now() < deadline, 'timed out waiting for the send to finish');
    await new Promise(resolve => setTimeout(resolve, 5));
  }
}

test('only a recipient device can read, and the message cannot be re-labelled or altered', async () => {
  const bob = await generateDeviceIdentity('11111111-1111-4111-8111-111111111111');
  const eve = await generateDeviceIdentity('22222222-2222-4222-8222-222222222222');
  const sealed = await encryptContent('héllo 👋', context, 'sender', [bob]);
  assert.ok(isEncrypted(sealed));
  assert.ok(!sealed.includes('héllo'));
  assert.equal(await decryptContent(sealed, context, bob), 'héllo 👋');
  await assert.rejects(decryptContent(sealed, context, eve), /not encrypted for this device/);
  await assert.rejects(decryptContent(sealed, { ...context, fromAvatarId: 'mallory' }, bob));
  await assert.rejects(decryptContent(sealed, { ...context, messageId: 'm2' }, bob));
});

test('encrypts on the wire, keeps plain text locally, and the recipient decrypts', async () => {
  const api = new FakeApi();
  const bob = await generateDeviceIdentity('33333333-3333-4333-8333-333333333333');
  api.keys.set('bob', [{ deviceId: bob.deviceId, publicKey: bob.publicKey }]);
  const alice = new MessagingController({ api: asApi(api), avatarId: 'me', realtime: false, encryption: 'required' });
  await alice.start();
  const message = await alice.sendDirect('bob', 'secret plan');
  await waitFor(() => api.sent.length > 0);
  assert.ok(isEncrypted(api.sent[0].content));
  assert.equal(alice.getState().messages['direct:bob'][0].content, 'secret plan');
  assert.equal(await decryptContent(api.sent[0].content, { messageId: message.id, fromAvatarId: 'me' }, bob), 'secret plan');
});

test('required never sends plain text; whenAvailable does when the recipient has no key', async () => {
  for (const mode of ['required', 'whenAvailable'] as const) {
    const api = new FakeApi();
    const c = new MessagingController({ api: asApi(api), avatarId: 'me', realtime: false, encryption: mode });
    await c.start();
    await c.sendDirect('nokeys', 'hello');
    await waitFor(() => mode === 'required' ? c.getState().messages['direct:nokeys'][0].state !== 'sending' : api.sent.length > 0);
    if (mode === 'required') {
      assert.equal(api.sent.length, 0);
      assert.equal(c.getState().messages['direct:nokeys'][0].state, 'failed');
    } else {
      assert.equal(api.sent[0].content, 'hello');
    }
  }
});

test('a group message is sealed for the members the server has now, including someone who just accepted', async () => {
  const api = new FakeApi();
  const bob = await generateDeviceIdentity('44444444-4444-4444-8444-444444444444');
  api.keys.set('bob', [{ deviceId: bob.deviceId, publicKey: bob.publicKey }]);
  const me = new MessagingController({ api: asApi(api), avatarId: 'me', realtime: false, encryption: 'required' });
  await me.start();
  await me.createGroup('Crew', ['bob']);
  assert.deepEqual(me.getState().conversations.find(c => c.id === 'g1')!.participantIds, ['me']);

  // Bob accepts; nothing tells this client, so its own list still says only 'me'.
  api.groupList[0] = { ...api.groupList[0], participantIds: ['me', 'bob'], pendingParticipantIds: [] };
  const message = await me.sendToGroup('g1', 'welcome aboard');
  await waitFor(() => api.sent.length > 0);
  assert.equal(await decryptContent(api.sent[0].content, { messageId: message.id, fromAvatarId: 'me' }, bob), 'welcome aboard');
  const group = me.getState().conversations.find(c => c.id === 'g1')!;
  assert.deepEqual(group.participantIds, ['me', 'bob']);
  assert.deepEqual(group.pendingParticipantIds, []);
});

test('a group nobody has accepted yet gets a message sealed for the sender only, never plain text', async () => {
  for (const mode of ['required', 'whenAvailable'] as const) {
    const api = new FakeApi();
    const bob = await generateDeviceIdentity('55555555-5555-4555-8555-555555555555');
    api.keys.set('bob', [{ deviceId: bob.deviceId, publicKey: bob.publicKey }]);
    const me = new MessagingController({ api: asApi(api), avatarId: 'me', realtime: false, encryption: mode });
    await me.start();
    await me.createGroup('Crew', ['bob']);
    const message = await me.sendToGroup('g1', 'first');
    await waitFor(() => api.sent.length > 0);
    assert.ok(isEncrypted(api.sent[0].content), mode);
    await assert.rejects(decryptContent(api.sent[0].content, { messageId: message.id, fromAvatarId: 'me' }, bob), /not encrypted for this device/);
  }
});

test('an encrypted send to a group the server does not list for you fails instead of guessing the members', async () => {
  const api = new FakeApi();
  const me = new MessagingController({ api: asApi(api), avatarId: 'me', realtime: false, encryption: 'required' });
  await me.start();
  await me.sendToGroup('gone', 'hello?');
  await waitFor(() => me.getState().messages['gone'][0].state !== 'sending');
  assert.equal(me.getState().messages['gone'][0].state, 'failed');
  assert.match(me.getState().lastError!, /not a member of this group/);
  assert.equal(api.sent.length, 0);
});
