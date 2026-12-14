# Changelog

## Unreleased

- `keys.getPrivateWif({ source })` and `keys.decodePrivateWif({ data })` send the key in the JSON request body
  (`POST api/keys/get-private-wifi` and `POST api/keys/decode-private-wif`), matching the WEB4 controller, so a private
  key never appears in a URL, an access log or a proxy. The call is the same; it needs a WEB4 server with this change.

Wallet key import and wallet update (needs a WEB4 server with the matching change).

- `wallet.importWalletUsingPrivateKeyById`, `...ByUsername` and `...ByEmail` take `{ key, providerToImportTo }` plus the
  route selector and send the key only in the JSON body (`ImportPrivateKeyRequest`). The server now reads the key from
  the body and refuses a key in the query string with HTTP 400 `PRIVATE_KEY_IN_URL`, because URLs are kept in access
  and proxy logs. Before, the server read the key from the query string, so these SDK calls (which already sent a body)
  imported nothing.
- `wallet.updateWalletForAvatarById/ByUsername/ByEmailAsync`: `walletProviderType` is optional. A wallet's chain cannot
  change; leave it out to keep the chain. A different chain is refused with HTTP 400 `WALLET_CHAIN_IMMUTABLE`, and an
  unknown wallet returns HTTP 404 `WALLET_NOT_FOUND`. Before, leaving it out set the chain to `None`.
- Typings: `ImportPrivateKeyRequest` and `UpdateWalletRequest` are exported from the Wallet module declarations, and
  the six methods above have typed argument objects.
- `keys.base58CheckDecode({ data })` sends the string in the JSON body (`POST api/keys/base58-check-decode`); the old
  route that carried it in the URL path (`base58-check-decode/{data}`) is gone. The Keys module declarations export
  `PrivateWifRequest`, `DecodePrivateWifRequest` and `Base58CheckDecodeRequest`, and the three key helpers have typed
  argument objects. The server refuses any of them with HTTP 400 `PRIVATE_KEY_IN_URL` if a key is also in the query string.
- `wallet.createWalletForAvatar*Async` with `generateKeyPair: false` and `isDefaultWallet: true`, and the wallet-list saves
  (`wallet.saveProviderWalletsForAvatar*Async`) that would make a watch-only wallet a chain's new default, now return
  `isError` with error code `WALLET_NOT_PROVEN`: only a wallet OASIS holds the private key for can be a default.
  The wallet-list saves also bind their wallets again (the server could not read them before).
- `scripts/extract-endpoints.js` keeps summary text written on the `<summary>` and `</summary>` lines of a multi-line
  summary; before, a newly added route documented that way got no summary.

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
