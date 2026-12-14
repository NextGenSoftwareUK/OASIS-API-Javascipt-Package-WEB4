# Messaging: end-to-end encryption

Import from `@oasisomniverse/web4-api/messaging`. WEB4 and every relay only ever see the `oasis-e2e:v1:` envelope.

- `generateDeviceIdentity(deviceId)`: an ECDH P-256 key pair for this device. Keep the private key on the device;
  publish the public key with `oasis.messaging.publishDeviceKey`.
- `encryptContent(plain, { messageId, fromAvatarId }, senderDeviceId, recipients)`: AES-256-GCM content, with the
  per-message key wrapped for every recipient device and the sender's own devices (`getDeviceKeys`).
- `decryptContent(sealed, context, identity)`: throws if this device is not a recipient or the envelope was altered.
- `MessagingController` with `encryption: 'required'` never sends plain text; `'whenAvailable'` falls back to plain
  text only when the recipient has published no key.

## Groups

People join a group by accepting an invitation, so the controller reads the group's members from WEB4 when it sends
and seals the message for the devices of the members at that moment. Someone who accepts later can read what is sent
after they joined; a message sealed before that shows as "Encrypted message that this device cannot read." A group
nobody has accepted yet gets messages sealed for the sender's own devices, never plain text.

## Safety numbers

The device-key directory is served by WEB4, so a person who wants to rule out a swapped key compares safety numbers
out of band (side by side or read aloud).

- `deviceKeyFingerprint(publicKey)`: 30 digits in six groups, from SHA-256 of the key.
- `safetyNumber(myPublicKey, theirPublicKey)`: both fingerprints in sorted order, so both people see the same 60 digits.

In the UI, `createMessagingView` shows a **Verify** button in encrypted direct chats. It opens a screen with one
60-digit number per device of the other person, read in lines of four groups. When both people see the same digits,
"Numbers match: mark as verified" records that exact key. If the key later changes, the screen warns that it changed.
Controller methods: `getSafetyNumbers(avatarId)`, `markSafetyNumbersVerified(report)` and
`clearSafetyNumberVerification(avatarId)`. Every OASIS UI library passes `showSafetyNumbers` (default on) and
`encryption` through.

The .NET Edge runtime (`EdgeKeyFingerprint`) computes the same values. Both implementations are checked against one
shared vector, `messaging-src/vectors/e2e-v1.json`, which is a byte copy of the C# test vector.

## Push notifications while the app is closed

Message text is end-to-end encrypted, so a push never carries it. The server sends a Web Push (RFC 8030, VAPID RFC 8292)
that says only "a message arrived" with the conversation id, and the app fetches and decrypts the message when it wakes.

```ts
import { MessagingApi, enablePush, disablePush } from '@oasisomniverse/web4-api/messaging';

const api = new MessagingApi({ baseUrl, getToken });
const registration = await navigator.serviceWorker.ready;      // your service worker handles the 'push' event
if (Notification.permission === 'granted') await enablePush(api, registration, { deviceId });
// on sign-out:
await disablePush(api, registration);
```

`enablePush` returns `null` when the server has `OASIS.MessagingPush.Enabled` off. Only push services on the server's
`AllowedEndpointHostSuffixes` are accepted (Chrome, Edge, Firefox and Safari by default).
