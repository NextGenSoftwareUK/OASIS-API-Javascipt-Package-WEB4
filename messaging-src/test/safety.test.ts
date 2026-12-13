import { test } from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
if (!(globalThis as any).crypto) (globalThis as any).crypto = webcrypto;
import { JSDOM } from 'jsdom';
import { MessagingController } from '../controller';
import { deviceKeyFingerprint, generateDeviceIdentity, safetyNumber } from '../crypto';
import { MemoryStorage } from '../storage';
import { createMessagingView } from '../view';
import { FakeApi, asApi } from './fakes';

async function waitFor(done: () => boolean) {
  const deadline = Date.now() + 5000;
  while (!done()) {
    assert.ok(Date.now() < deadline, 'timed out');
    await new Promise(resolve => setTimeout(resolve, 5));
  }
}

test('both people get the same safety number for their pair of devices', async () => {
  const api = new FakeApi();
  const alice = new MessagingController({ api: asApi(api), avatarId: 'alice', realtime: false, encryption: 'required' });
  const bob = await generateDeviceIdentity('11111111-1111-4111-8111-111111111111');
  api.keys.set('bob', [{ deviceId: bob.deviceId, publicKey: bob.publicKey }]);

  const report = await alice.getSafetyNumbers('bob');
  const aliceKey = api.keys.get('me')![0].publicKey; // the fake files every publish under 'me'

  assert.equal(report.devices.length, 1);
  assert.equal(report.devices[0].fingerprint, await deviceKeyFingerprint(bob.publicKey));
  assert.equal(report.devices[0].safetyNumber, await safetyNumber(bob.publicKey, aliceKey), 'Bob computes the same number');
  assert.equal(report.myFingerprint, await deviceKeyFingerprint(aliceKey));
  assert.deepEqual([report.devices[0].verified, report.devices[0].changed], [false, false]);
});

test('verification is remembered per key, and a swapped key shows as changed', async () => {
  const api = new FakeApi();
  const storage = new MemoryStorage();
  const alice = new MessagingController({ api: asApi(api), avatarId: 'alice', realtime: false, encryption: 'required', storage });
  const bob = await generateDeviceIdentity('22222222-2222-4222-8222-222222222222');
  api.keys.set('bob', [{ deviceId: bob.deviceId, publicKey: bob.publicKey }]);

  await alice.markSafetyNumbersVerified(await alice.getSafetyNumbers('bob'));
  assert.equal((await alice.getSafetyNumbers('bob')).devices[0].verified, true);

  const again = new MessagingController({ api: asApi(api), avatarId: 'alice', realtime: false, encryption: 'required', storage });
  assert.equal((await again.getSafetyNumbers('bob')).devices[0].verified, true, 'survives a restart');

  const mallory = await generateDeviceIdentity(bob.deviceId);
  api.keys.set('bob', [{ deviceId: bob.deviceId, publicKey: mallory.publicKey }]);
  const swapped = (await again.getSafetyNumbers('bob')).devices[0];
  assert.deepEqual([swapped.verified, swapped.changed], [false, true]);

  await again.clearSafetyNumberVerification('bob');
  assert.equal((await again.getSafetyNumbers('bob')).devices[0].changed, false);
});

test('the view shows Verify only for encrypted direct chats, lists the numbers and marks them verified', async () => {
  const dom = new JSDOM('<!doctype html><body><div id="root"></div></body>');
  const doc = dom.window.document;
  const api = new FakeApi();
  const bob = await generateDeviceIdentity('33333333-3333-4333-8333-333333333333');
  api.keys.set('bob', [{ deviceId: bob.deviceId, publicKey: bob.publicKey }]);
  const c = new MessagingController({ api: asApi(api), avatarId: 'alice', realtime: false, encryption: 'required' });
  const view = createMessagingView(doc.getElementById('root') as HTMLElement, c);
  await c.start();

  view.select('direct:bob');
  const verify = doc.querySelector('.oasis-chat__verify') as HTMLButtonElement;
  assert.equal(verify.hidden, false);
  verify.click();
  await waitFor(() => !!doc.querySelector('.oasis-chat__safety-device'));
  const card = doc.querySelector('.oasis-chat__safety-device')!;
  const expected = (await c.getSafetyNumbers('bob')).devices[0].safetyNumber;
  assert.equal(card.querySelector('.oasis-chat__digits')!.textContent!.replace(/\s+/g, ''), expected.replace(/\s+/g, ''));
  assert.equal((doc.querySelector('.oasis-chat__thread') as HTMLElement).hidden, true);
  assert.match(card.textContent!, /Not verified/);

  const mark = Array.from(doc.querySelectorAll('.oasis-chat__safety-actions button')).find(b => /mark as verified/.test(b.textContent!)) as HTMLButtonElement;
  mark.click();
  await waitFor(() => doc.querySelector('.oasis-chat__safety-device')?.getAttribute('data-verified') === 'true');
  assert.match(doc.querySelector('.oasis-chat__safety-device')!.textContent!, /✓ Verified/);

  (Array.from(doc.querySelectorAll('.oasis-chat__safety-actions button')).find(b => b.textContent === 'Close') as HTMLButtonElement).click();
  assert.equal((doc.querySelector('.oasis-chat__safety') as HTMLElement).hidden, true);
  assert.equal((doc.querySelector('.oasis-chat__thread') as HTMLElement).hidden, false);
  view.destroy();

  const plain = new MessagingController({ api: asApi(new FakeApi()), avatarId: 'alice', realtime: false });
  const dom2 = new JSDOM('<!doctype html><body><div id="r"></div></body>');
  const v2 = createMessagingView(dom2.window.document.getElementById('r') as HTMLElement, plain, { initialConversationId: 'direct:bob' });
  v2.refresh();
  assert.equal((dom2.window.document.querySelector('.oasis-chat__verify') as HTMLElement).hidden, true, 'hidden when not encrypting');
  v2.destroy();
});

test('lists my devices with fingerprints and revokes another device, never this one', async () => {
  const api = new FakeApi();
  const c = new MessagingController({ api: asApi(api), avatarId: 'me', realtime: false, encryption: 'required' });
  const other = await generateDeviceIdentity('44444444-4444-4444-8444-444444444444');
  await c.getMyDevices(); // publishes this device
  api.keys.set('me', [...api.keys.get('me')!, { deviceId: other.deviceId, publicKey: other.publicKey }]);

  const devices = await c.getMyDevices();
  assert.equal(devices.length, 2);
  const mine = devices.find(d => d.isThisDevice)!;
  assert.equal(devices.find(d => !d.isThisDevice)!.fingerprint, await deviceKeyFingerprint(other.publicKey));
  await assert.rejects(c.revokeDevice(mine.deviceId), /cannot revoke its own/);
  await c.revokeDevice(other.deviceId);
  assert.deepEqual(api.revoked, [other.deviceId]);
  assert.equal((await c.getMyDevices()).length, 1);
});
