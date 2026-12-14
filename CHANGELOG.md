# Changelog

## Unreleased

- `nft.exportWeb4NFTToFileAsync({ oasisNFTId })` and `nft.exportWeb4NFTAsync(body)`: the export routes no longer take a
  server file path (`POST api/nft/export-web4-nft-to-file/{oasisNFTId}` and `POST api/nft/export-web4-nft`). The NFT comes
  back in the result and the server writes no file; save it on your side. Method names are unchanged; drop the
  `fullPathToExportTo` argument. Needs a WEB4 server with this change.
- `oidc.authorize` and `oidc.token`: the WEB4 OAuth endpoints now serve only registered clients (`OASIS.Security.Oidc.Clients`)
  and only redirect to a redirect URI registered for the client, matched exactly; a request from another client or for another
  redirect URI gets a 400 JSON error and is never redirected. A public client must send `code_challenge` with `code_challenge_method=S256` to `oidc.authorize` and
  `code_verifier` to `oidc.token`. A code works once for 60 seconds, for the client and redirect URI it was issued to, and
  the token response carries a new refresh token. A confidential client authenticates at `oidc.token` with `client_secret`
  (form or HTTP Basic), also for the `refresh_token` grant. Once the client and redirect URI are known, any other error
  (`unsupported_response_type`, `invalid_request`, or `login_required` when the call carries no OASIS token) comes back to
  the redirect URI as `error`, `error_description` and `state`. Call `oidc.authorize` with the avatar's OASIS token: there is
  no OASIS sign-in page. The `access_token` from `oidc.token` is the avatar's WEB4 session token (it works on every WEB4
  call); no `id_token` is issued, so read the user with `oidc.getUserInfo`. `oidc.getJwks` returns an empty key set.
- `nft.importWeb4NFTFromFileAsync({ importedByAvatarId, ...nft })`: the route no longer takes a server file path
  (`POST api/nft/import-web4-nft-from-file/{importedByAvatarId}`). The fields after `importedByAvatarId` are the content of
  the exported NFT JSON file (what `nft.exportWeb4NFTToFileAsync` returns) and go in the request body; the server reads no
  file. Drop the `fullPathToOASISNFTJsonFile` argument. Needs a WEB4 server with this change.
- `keys.getPrivateWif({ source })` and `keys.decodePrivateWif({ data })` send the key in the JSON request body
  (`POST api/keys/get-private-wifi` and `POST api/keys/decode-private-wif`), matching the WEB4 controller, so a private
  key never appears in a URL, an access log or a proxy. The call is the same; it needs a WEB4 server with this change.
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
