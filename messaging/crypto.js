"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.isEncrypted = exports.E2E_PREFIX = void 0;
exports.generateDeviceIdentity = generateDeviceIdentity;
exports.encryptContent = encryptContent;
exports.decryptContent = decryptContent;
exports.deviceKeyFingerprint = deviceKeyFingerprint;
exports.safetyNumber = safetyNumber;
/**
 * End-to-end encryption of message content.
 *
 * Wire form (also implemented by the .NET Edge runtime; keep the two in step):
 *   "oasis-e2e:v1:" + base64(JSON { s: senderDeviceId, e: ephemeral public key (SPKI), iv, ct, k: [{ d, iv, k }] })
 * A random AES-256-GCM key encrypts the content. For every recipient device that key is wrapped with
 * AES-256-GCM under SHA-256(ECDH-P256 shared secret || "oasis-e2e:v1:" + deviceId). Content is bound to
 * "oasis-e2e:v1|messageId|fromAvatarId", so a ciphertext cannot be replayed as another message or sender.
 */
exports.E2E_PREFIX = 'oasis-e2e:v1:';
const text = new TextEncoder();
const curve = { name: 'ECDH', namedCurve: 'P-256' };
function subtle() {
    const s = globalThis.crypto?.subtle;
    if (!s)
        throw new Error('End-to-end encryption needs WebCrypto (a secure context: https or localhost).');
    return s;
}
const random = (n) => globalThis.crypto.getRandomValues(new Uint8Array(n));
function toBase64(bytes) {
    const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    let s = '';
    for (let i = 0; i < b.length; i++)
        s += String.fromCharCode(b[i]);
    return btoa(s);
}
function fromBase64(value) {
    const s = atob(value);
    const b = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++)
        b[i] = s.charCodeAt(i);
    return b;
}
const contentAad = (c) => text.encode(`oasis-e2e:v1|${c.messageId.toLowerCase()}|${c.fromAvatarId.toLowerCase()}`);
async function wrappingKey(privateKey, publicKey, deviceId, use) {
    const shared = new Uint8Array(await subtle().deriveBits({ name: 'ECDH', public: publicKey }, privateKey, 256));
    const info = text.encode(`oasis-e2e:v1:${deviceId.toLowerCase()}`);
    const input = new Uint8Array(shared.length + info.length);
    input.set(shared);
    input.set(info, shared.length);
    const digest = await subtle().digest('SHA-256', input);
    return subtle().importKey('raw', digest, 'AES-GCM', false, [use]);
}
const importPublic = (spki) => subtle().importKey('spki', fromBase64(spki), curve, false, []);
async function generateDeviceIdentity(deviceId) {
    const pair = await subtle().generateKey(curve, true, ['deriveBits']);
    return {
        deviceId,
        publicKey: toBase64(await subtle().exportKey('spki', pair.publicKey)),
        privateKey: await subtle().exportKey('jwk', pair.privateKey)
    };
}
const isEncrypted = (content) => content.startsWith(exports.E2E_PREFIX);
exports.isEncrypted = isEncrypted;
async function encryptContent(plain, context, senderDeviceId, recipients) {
    if (!recipients.length)
        throw new Error('There is no recipient device to encrypt for.');
    const ephemeral = await subtle().generateKey(curve, true, ['deriveBits']);
    const rawKey = random(32);
    const key = await subtle().importKey('raw', rawKey, 'AES-GCM', false, ['encrypt']);
    const iv = random(12);
    const ct = await subtle().encrypt({ name: 'AES-GCM', iv, additionalData: contentAad(context) }, key, text.encode(plain));
    const wrapped = [];
    for (const r of recipients) {
        const kek = await wrappingKey(ephemeral.privateKey, await importPublic(r.publicKey), r.deviceId, 'encrypt');
        const wrapIv = random(12);
        wrapped.push({ d: r.deviceId.toLowerCase(), iv: toBase64(wrapIv), k: toBase64(await subtle().encrypt({ name: 'AES-GCM', iv: wrapIv }, kek, rawKey)) });
    }
    const envelope = {
        s: senderDeviceId, e: toBase64(await subtle().exportKey('spki', ephemeral.publicKey)), iv: toBase64(iv), ct: toBase64(ct), k: wrapped
    };
    return exports.E2E_PREFIX + toBase64(text.encode(JSON.stringify(envelope)));
}
/** Throws when this device is not a recipient or the envelope was altered. */
async function decryptContent(content, context, identity) {
    if (!(0, exports.isEncrypted)(content))
        throw new Error('Not an encrypted message.');
    const envelope = JSON.parse(new TextDecoder().decode(fromBase64(content.slice(exports.E2E_PREFIX.length))));
    const mine = envelope.k.find(x => x.d === identity.deviceId.toLowerCase());
    if (!mine)
        throw new Error('This message was not encrypted for this device.');
    const privateKey = await subtle().importKey('jwk', identity.privateKey, curve, false, ['deriveBits']);
    const kek = await wrappingKey(privateKey, await importPublic(envelope.e), identity.deviceId, 'decrypt');
    const rawKey = await subtle().decrypt({ name: 'AES-GCM', iv: fromBase64(mine.iv) }, kek, fromBase64(mine.k));
    const key = await subtle().importKey('raw', rawKey, 'AES-GCM', false, ['decrypt']);
    const plain = await subtle().decrypt({ name: 'AES-GCM', iv: fromBase64(envelope.iv), additionalData: contentAad(context) }, key, fromBase64(envelope.ct));
    return new TextDecoder().decode(plain);
}
/**
 * Safety number for one device key, for people to compare out of band (read aloud or side by side) so a swapped key
 * in the WEB4 directory is noticed. SHA-256 of the SPKI bytes; six groups of five digits, each the big-endian value of
 * five digest bytes modulo 100000. The .NET Edge runtime computes the same value (EdgeKeyFingerprint).
 */
async function deviceKeyFingerprint(publicKey) {
    const digest = new Uint8Array(await subtle().digest('SHA-256', fromBase64(publicKey)));
    const groups = [];
    for (let g = 0; g < 6; g++) {
        let value = 0n;
        for (let i = 0; i < 5; i++)
            value = (value << 8n) | BigInt(digest[g * 5 + i]);
        groups.push((value % 100000n).toString().padStart(5, '0'));
    }
    return groups.join(' ');
}
/** The pair's safety number: both device fingerprints, in sorted order, so both people see the same 60 digits. */
async function safetyNumber(mine, theirs) {
    const pair = [await deviceKeyFingerprint(mine), await deviceKeyFingerprint(theirs)].sort();
    return pair.join(' ');
}
