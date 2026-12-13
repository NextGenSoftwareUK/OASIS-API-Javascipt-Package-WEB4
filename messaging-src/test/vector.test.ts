import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { webcrypto } from 'node:crypto';
if (!(globalThis as any).crypto) (globalThis as any).crypto = webcrypto;
import { decryptContent, encryptContent, isEncrypted } from '../crypto';

// The same file is copied byte for byte into the C# Edge.Messaging unit tests (e2e-v1.json); both must decrypt it.
const vector = JSON.parse(readFileSync(join(process.cwd(), 'messaging-src', 'vectors', 'e2e-v1.json'), 'utf8'));

test('decrypts the shared cross-language vector sealed by the other implementation', async () => {
  assert.ok(isEncrypted(vector.sealed));
  assert.equal(await decryptContent(vector.sealed, vector.context, vector.identity), vector.plain);
});

test('the vector is bound to its message id and sender', async () => {
  await assert.rejects(decryptContent(vector.sealed, { ...vector.context, messageId: '00000000-0000-4000-8000-000000000000' }, vector.identity));
  await assert.rejects(decryptContent(vector.sealed, { ...vector.context, fromAvatarId: '00000000-0000-4000-8000-000000000000' }, vector.identity));
});

test('an envelope sealed here for the vector device carries no plain text and opens again', async () => {
  const sealed = await encryptContent(vector.plain, vector.context, '77777777-7777-4777-8777-777777777777',
    [{ deviceId: vector.identity.deviceId, publicKey: vector.identity.publicKey }]);
  assert.ok(!Buffer.from(sealed.slice('oasis-e2e:v1:'.length), 'base64').toString('utf8').includes(vector.plain));
  assert.equal(await decryptContent(sealed, vector.context, vector.identity), vector.plain);
});

test('device-key safety numbers match the shared vector and are the same from both sides', async () => {
  const { deviceKeyFingerprint, safetyNumber, generateDeviceIdentity } = await import('../crypto');
  assert.equal(await deviceKeyFingerprint(vector.identity.publicKey), vector.fingerprint);
  const other = await generateDeviceIdentity('88888888-8888-4888-8888-888888888888');
  const forward = await safetyNumber(vector.identity.publicKey, other.publicKey);
  assert.equal(forward, await safetyNumber(other.publicKey, vector.identity.publicKey));
  assert.match(forward, /^(\d{5} ){11}\d{5}$/);
  assert.notEqual(await deviceKeyFingerprint(other.publicKey), vector.fingerprint);
});
