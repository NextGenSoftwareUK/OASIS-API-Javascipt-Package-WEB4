# Changelog

## Unreleased

- Generated client: the ten operations whose body is a JSON array (`List<T>` or `T[]`) now send the named argument as
  that array, for example `messaging.addGroupMembers({ conversationId, avatarIds: [...] })`,
  `messaging.markMessagesAsRead({ messageIds })` and `chat.startNewChatSession({ sessionName, participantIds })`
  (`sessionName` stays a query parameter). Before, they sent an object of the remaining arguments, which the server
  cannot bind to a list. `scripts/extract-endpoints.js` records these as `bodyParam` for new routes. The full list is in
  [body binding](docs/body-binding.md).
- Type declarations: `scripts/generate-types.js` dropped every operation with a declared body parameter, so
  `messaging.sendMessageToAvatar`, `chat.sendMessage`, `map.visitLocation` and the rest were missing from the `.d.ts`
  files. They are declared now, and the generator fails if it misses an operation. `tsconfig.typecheck.json` uses
  `module: ESNext` (TypeScript 5 refuses `moduleResolution: Bundler` with CommonJS).
- Group consent and send limits (`api/messaging`): new `groupInvitations`, `acceptGroupInvitation` and `declineGroupInvitation`
  (`MessagingApi` has the same three). A group you are added to is an invitation until you accept it: `createGroup` and
  `addGroupMembers` now return the invited people in `pendingParticipantIds` (visible to the creator only) and
  `participantIds` lists accepted members. `conversations` takes `limit` and `offset`. A send, a group create or a group
  add can be refused with HTTP 429 (`MESSAGE_RATE_LIMITED`) and a `Retry-After` header.
- Messaging engine (`@oasisomniverse/web4-api/messaging`), group consent: `MessagingState.invitations` lists the groups
  you are invited to. The controller reads them on start, on every sync (so after every reconnect and when the network
  comes back) and with `refreshInvitations()`; a failed read keeps the previous list and sets `lastError`.
  `acceptInvitation(id)` joins the group with the messages sent to it so far, and `declineInvitation(id)` refuses it;
  both reject and set `lastError` when the server refuses, and an invitation the server no longer has
  (`GROUP_INVITATION_NOT_FOUND`) is dropped from the list. `createGroup` and `addGroupMembers` keep
  `pendingParticipantIds` on a group you created until each person answers (a decline shows up on the next sync), and
  `addGroupMembers` now returns the conversation. Stored state keeps the invitations, so they show offline.
- Encrypted group messages are sealed for the group's members as the server lists them at send time
  (`MessagingApi.groups()`), because people join by accepting and nothing announces it; before, the member list from
  the last sync could leave out someone who had just accepted. A group nobody has accepted yet gets a message sealed
  for the sender's own devices (in `whenAvailable` mode too, never plain text), and a group the server does not list
  for you fails with "Not sent: you are not a member of this group."
- `createMessagingView`: an Invitations section above the conversation list shows each group and who invited you, with
  Accept and Decline. A group you created shows "Waiting for N to accept" in the list and names those people in the
  thread. Opening the conversation list (and mounting on a running controller) reads the invitations again.
- A send refused with 429 (`MESSAGE_RATE_LIMITED`) is not marked failed: it stays queued in order and the outbox retries
  after `Retry-After` (60 seconds when the header is missing). `MessagingApiError` has `code` (the server's
  `errorCode`), `retryAfterMs` and `rateLimited`. New exports `MESSAGE_RATE_LIMITED`, `GROUP_INVITATION_NOT_FOUND` and
  `waitingToAccept(conversation)`.
- New module `holoNETSandbox` (`api/sandbox/holonet`): the HoloNET sandbox operations on a sandbox node.
- `scripts/extract-endpoints.js` leaves out the routes the OASIS repo's `Scripts/api_surface_allowlist.json` excludes from the SDK (internal service routes such as `POST api/subscription/usage/allowance-delegated`), so the coverage check and that file agree.

Security hardening (path parameters and response keys).

- Route path parameters are percent-encoded and checked: a value that is empty, `.` or `..`, or that contains `/` or `\`
  once decoded (also when encoded twice), now throws `Invalid route parameter "<name>"` before any request is sent. Before,
  `..` passed through and the URL parser moved the request up a route.
- `MessagingApi`: the group paths (`addGroupMembers`, `leaveGroup`, `groupMessages`) now encode `conversationId`, and every
  id used as a path segment (`conversationId`, `avatarId`, `deviceId`, `subscriptionId`) is checked the same way. A bad
  value comes back as a rejected promise with a `MessagingApiError` (not a network error); these methods never throw
  synchronously. New export `pathSegment(name, value)`.
- `MessagingApi.sync` and `groupMessages` percent-encode `limit` and `offset` in the query string.
- Response key normalisation drops `__proto__` keys, and `constructor` keys whose value holds a `prototype` key, at any
  depth including inside the dictionary fields (`metaData` and the like), so a hostile response cannot set a prototype on
  the objects you receive or plant a `constructor.prototype` path for a later deep merge. Other `constructor` and
  `prototype` keys are ordinary data and are kept.

## 2.4.0

Push notifications for a closed app (needs a WEB4 server with `MessagingPush` enabled).

- `MessagingApi.pushVapidKey()`, `registerPushSubscription(request)`, `pushSubscriptions()` and
  `deletePushSubscription(id)` for `api/messaging/push-subscriptions`.
- `enablePush(api, serviceWorkerRegistration, { deviceId })` subscribes the browser with the server's VAPID key and
  registers it (returns `null` when the server has push off); `disablePush(api, registration)` removes it on sign-out.
  The push says only that a message arrived, never its text.
- Generated modules: `messaging.getPushVapidPublicKey`, `registerPushSubscription`, `getPushSubscriptions`,
  `deletePushSubscription`.

## 2.3.0

Out-of-band key verification for end-to-end encrypted messaging.

- `deviceKeyFingerprint(publicKey)` and `safetyNumber(mine, theirs)`, byte-compatible with the .NET Edge
  `EdgeKeyFingerprint` and checked against the shared vector.
- `MessagingController.getSafetyNumbers(avatarId)`, `markSafetyNumbersVerified(report)` and
  `clearSafetyNumberVerification(avatarId)`. Verification is stored per key, and a key that changes after it was
  verified is reported as `changed`.
- Fix: `publishDeviceKey` and `deviceKeys` called `api/messaging//api/messaging/device-keys` (the path was prefixed
  twice), so encrypted messaging could not reach the WEB4 device-key routes. New `revokeDeviceKey(deviceId)`.
- `MessagingController.getMyDevices()` and `revokeDevice(deviceId)` for a device-keys screen.
- `createMessagingView`: a Verify button in encrypted direct chats opens the safety-number screen, which lists one
  number per device, the verified or changed status, and a "mark as verified" action. `showSafetyNumbers: false`
  hides it; `view.showSafetyNumbers(avatarId)` opens it from host UI.

## 2.2.0

Opt-in end-to-end encryption for `@oasisomniverse/web4-api/messaging`.

- `encryption: 'off' | 'whenAvailable' | 'required'`. Each device publishes an ECDH P-256 public key
  (`api/messaging/device-keys`); content is AES-256-GCM encrypted for every recipient and sender device.
- Limits: the server's key directory is trusted (no out-of-band key verification yet), message metadata is not
  hidden, the private key is stored beside the local history, and a new device cannot read older messages.

## 2.1.0

Offline-first messaging.

- The view accepts `resolveRecipient` (start a chat by username or email) and exposes `refresh()` for late-loaded names.
- New subpath **`@oasisomniverse/web4-api/messaging`**: a framework-agnostic messaging engine (`MessagingController`,
  `MessagingApi`, `createMessagingController`, `messagingFromClient`) plus a themable, XSS-safe chat view
  (`createMessagingView`). Messages are saved locally and queued in an outbox; the server accepts sends
  idempotently by client-generated id; a server cursor (`GET api/messaging/sync`) catches up after any disconnect;
  real-time push (`/ws/messaging`, single-use ticket) makes delivery immediate. Delivery/read receipts, typing,
  group conversations and persistence are included. Used by the `@oasisomniverse/*` UI component libraries.
- `oasis.messaging` now covers the full `api/messaging` surface: idempotent `send`, `sync`, `conversations`,
  `markMessagesDelivered`, `realtimeTicket`, `presence`, groups (`createGroup`, `groups`, `addGroupMembers`,
  `leaveGroup`, `groupMessages`) and `getCurrentAvatarMessageSummary`.
- `scripts/extract-endpoints.js` now parses expression-bodied (`=>`) controller methods; previously they were
  silently skipped.

## 2.0.18

- Regenerated the TypeScript declarations from the runtime modules. They had
  drifted: route comments lost their suffix (`mintNftAsync` showed
  `POST api/nft/` instead of `POST api/nft/mint-nft`), dozens of runtime
  methods were missing from the types (e.g. `generateKeyPair`,
  `getDidChallenge`, `verifyAvatar`, `importWalletUsingSecretPhraseById`,
  `lockToken`/`unlockToken`/`burnToken`) and two declared methods
  (`getVersion`, `searchLocations`) did not exist at runtime.
- README example used `https://api.oasisweb4.one`, which no longer responds;
  it now uses the default `https://api.web4.oasisomniverse.one`.
- Export `./package.json` so tooling can read the package version.

## 2.0.0

Full rewrite (previous release was 1.0.8, from 2022).

- **Isomorphic**: works in Node.js 18+ and the browser. The old package only
  worked in the browser (it hard-depended on `localStorage` and had broken
  `token` variable references in `avatar.js` that would throw in Node).
- **Zero dependencies**: uses the global `fetch` instead of `axios`.
- **Full WEB4 OASIS API coverage**: 485 operations across all 32 active
  controllers on the OASIS ONODE WebAPI (previously: Auth, Avatar, Data,
  Karma, NFT (partial), Holochain, Solana, Seeds only).
- **Configurable base URL**: no more hardcoded `api.oasisplatform.world`.
  Defaults to `https://api.oasisweb4.one`, override via `new OASISClient({ baseUrl })`.
- **Injectable token store**: `persistSession` controls whether the session
  is written to `localStorage`; `setToken()` lets server-side code attach an
  externally-issued JWT per request.
- Generated modules are produced by `scripts/generate-modules.js` from the
  real controller source (`endpoints.json`), so coverage can be refreshed as
  the OASIS API grows.

### Breaking changes

- Package no longer ships per-feature subfolders (`avatar/`, `data/`, ...) as
  separate import paths - everything is accessed through `OASISClient`.
- `Auth.login`/`Auth.register` now return `{ isError, message, session, ... }`
  instead of `{ error, data }`.
- Removed the implicit auto-login-from-`localStorage` behavior in the old
  `Avatar`/`Data`/`Karma` classes; sessions are explicit via `oasis.auth` or
  `oasis.setToken()`.
