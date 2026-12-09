# Messaging: end-to-end encryption

Import from `@oasisomniverse/web4-api/messaging`. WEB4 and every relay only ever see the `oasis-e2e:v1:` envelope.

- `generateDeviceIdentity(deviceId)`: an ECDH P-256 key pair for this device. Keep the private key on the device;
  publish the public key with `oasis.messaging.publishDeviceKey`.
- `encryptContent(plain, { messageId, fromAvatarId }, senderDeviceId, recipients)`: AES-256-GCM content, with the
  per-message key wrapped for every recipient device and the sender's own devices (`getDeviceKeys`).
- `decryptContent(sealed, context, identity)`: throws if this device is not a recipient or the envelope was altered.
- `MessagingController` with `encryption: 'required'` never sends plain text; `'whenAvailable'` falls back to plain
  text only when the recipient has published no key.

## Safety numbers

The device-key directory is served by WEB4, so a person who wants to rule out a swapped key compares safety numbers
out of band (side by side or read aloud).

- `deviceKeyFingerprint(publicKey)`: 30 digits in six groups, from SHA-256 of the key.
- `safetyNumber(myPublicKey, theirPublicKey)`: both fingerprints in sorted order, so both people see the same 60 digits.

The .NET Edge runtime (`EdgeKeyFingerprint`) computes the same values. Both implementations are checked against one
shared vector, `messaging-src/vectors/e2e-v1.json`, which is a byte copy of the C# test vector.
