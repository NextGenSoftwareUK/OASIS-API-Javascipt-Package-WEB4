/**
 * End-to-end encryption of message content.
 *
 * Wire form (also implemented by the .NET Edge runtime; keep the two in step):
 *   "oasis-e2e:v1:" + base64(JSON { s: senderDeviceId, e: ephemeral public key (SPKI), iv, ct, k: [{ d, iv, k }] })
 * A random AES-256-GCM key encrypts the content. For every recipient device that key is wrapped with
 * AES-256-GCM under SHA-256(ECDH-P256 shared secret || "oasis-e2e:v1:" + deviceId). Content is bound to
 * "oasis-e2e:v1|messageId|fromAvatarId", so a ciphertext cannot be replayed as another message or sender.
 */
export const E2E_PREFIX = 'oasis-e2e:v1:';

export interface DevicePublicKey { deviceId: string; publicKey: string; }
export interface DeviceIdentity { deviceId: string; publicKey: string; privateKey: JsonWebKey; }
export interface MessageContext { messageId: string; fromAvatarId: string; }

interface Envelope { s: string; e: string; iv: string; ct: string; k: { d: string; iv: string; k: string }[]; }

const text = new TextEncoder();
const curve = { name: 'ECDH', namedCurve: 'P-256' } as const;

function subtle(): SubtleCrypto {
  const s = (globalThis as any).crypto?.subtle;
  if (!s) throw new Error('End-to-end encryption needs WebCrypto (a secure context: https or localhost).');
  return s;
}
const random = (n: number): Uint8Array<ArrayBuffer> => (globalThis as any).crypto.getRandomValues(new Uint8Array(n));
function toBase64(bytes: ArrayBuffer | Uint8Array): string {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let s = '';
  for (let i = 0; i < b.length; i++) s += String.fromCharCode(b[i]);
  return btoa(s);
}
function fromBase64(value: string): Uint8Array<ArrayBuffer> {
  const s = atob(value);
  const b = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) b[i] = s.charCodeAt(i);
  return b;
}
const contentAad = (c: MessageContext) => text.encode(`oasis-e2e:v1|${c.messageId.toLowerCase()}|${c.fromAvatarId.toLowerCase()}`);

async function wrappingKey(privateKey: CryptoKey, publicKey: CryptoKey, deviceId: string, use: 'encrypt' | 'decrypt') {
  const shared = new Uint8Array(await subtle().deriveBits({ name: 'ECDH', public: publicKey }, privateKey, 256));
  const info = text.encode(`oasis-e2e:v1:${deviceId.toLowerCase()}`);
  const input = new Uint8Array(shared.length + info.length);
  input.set(shared);
  input.set(info, shared.length);
  const digest = await subtle().digest('SHA-256', input);
  return subtle().importKey('raw', digest, 'AES-GCM', false, [use]);
}
const importPublic = (spki: string) => subtle().importKey('spki', fromBase64(spki), curve, false, []);

export async function generateDeviceIdentity(deviceId: string): Promise<DeviceIdentity> {
  const pair = await subtle().generateKey(curve, true, ['deriveBits']);
  return {
    deviceId,
    publicKey: toBase64(await subtle().exportKey('spki', pair.publicKey)),
    privateKey: await subtle().exportKey('jwk', pair.privateKey)
  };
}

export const isEncrypted = (content: string) => content.startsWith(E2E_PREFIX);

export async function encryptContent(
  plain: string, context: MessageContext, senderDeviceId: string, recipients: DevicePublicKey[]
): Promise<string> {
  if (!recipients.length) throw new Error('There is no recipient device to encrypt for.');
  const ephemeral = await subtle().generateKey(curve, true, ['deriveBits']);
  const rawKey = random(32);
  const key = await subtle().importKey('raw', rawKey, 'AES-GCM', false, ['encrypt']);
  const iv = random(12);
  const ct = await subtle().encrypt({ name: 'AES-GCM', iv, additionalData: contentAad(context) }, key, text.encode(plain));
  const wrapped: Envelope['k'] = [];
  for (const r of recipients) {
    const kek = await wrappingKey(ephemeral.privateKey, await importPublic(r.publicKey), r.deviceId, 'encrypt');
    const wrapIv = random(12);
    wrapped.push({ d: r.deviceId.toLowerCase(), iv: toBase64(wrapIv), k: toBase64(await subtle().encrypt({ name: 'AES-GCM', iv: wrapIv }, kek, rawKey)) });
  }
  const envelope: Envelope = {
    s: senderDeviceId, e: toBase64(await subtle().exportKey('spki', ephemeral.publicKey)), iv: toBase64(iv), ct: toBase64(ct), k: wrapped
  };
  return E2E_PREFIX + toBase64(text.encode(JSON.stringify(envelope)));
}

/** Throws when this device is not a recipient or the envelope was altered. */
export async function decryptContent(content: string, context: MessageContext, identity: DeviceIdentity): Promise<string> {
  if (!isEncrypted(content)) throw new Error('Not an encrypted message.');
  const envelope = JSON.parse(new TextDecoder().decode(fromBase64(content.slice(E2E_PREFIX.length)))) as Envelope;
  const mine = envelope.k.find(x => x.d === identity.deviceId.toLowerCase());
  if (!mine) throw new Error('This message was not encrypted for this device.');
  const privateKey = await subtle().importKey('jwk', identity.privateKey, curve, false, ['deriveBits']);
  const kek = await wrappingKey(privateKey, await importPublic(envelope.e), identity.deviceId, 'decrypt');
  const rawKey = await subtle().decrypt({ name: 'AES-GCM', iv: fromBase64(mine.iv) }, kek, fromBase64(mine.k));
  const key = await subtle().importKey('raw', rawKey, 'AES-GCM', false, ['decrypt']);
  const plain = await subtle().decrypt(
    { name: 'AES-GCM', iv: fromBase64(envelope.iv), additionalData: contentAad(context) }, key, fromBase64(envelope.ct));
  return new TextDecoder().decode(plain);
}

/**
 * Safety number for one device key, for people to compare out of band (read aloud or side by side) so a swapped key
 * in the WEB4 directory is noticed. SHA-256 of the SPKI bytes; six groups of five digits, each the big-endian value of
 * five digest bytes modulo 100000. The .NET Edge runtime computes the same value (EdgeKeyFingerprint).
 */
export async function deviceKeyFingerprint(publicKey: string): Promise<string> {
  const digest = new Uint8Array(await subtle().digest('SHA-256', fromBase64(publicKey)));
  const groups: string[] = [];
  for (let g = 0; g < 6; g++) {
    let value = 0n;
    for (let i = 0; i < 5; i++) value = (value << 8n) | BigInt(digest[g * 5 + i]);
    groups.push((value % 100000n).toString().padStart(5, '0'));
  }
  return groups.join(' ');
}

/** The pair's safety number: both device fingerprints, in sorted order, so both people see the same 60 digits. */
export async function safetyNumber(mine: string, theirs: string): Promise<string> {
  const pair = [await deviceKeyFingerprint(mine), await deviceKeyFingerprint(theirs)].sort();
  return pair.join(' ');
}
