# Troubleshooting

## `Failed to execute 'fetch' on 'Window': Illegal invocation`

**When it happens:** Any SDK call (avatar update, wallet create, etc.) throws this error when the SDK is loaded via a bundler (esbuild, Webpack, Rollup, Vite) that wraps the CommonJS module in an IIFE or similar closure. Inside that wrapper, `fetch` loses its `window` receiver binding.

**Fix 1 — one-liner before your SDK script (recommended for browser/CDN setups):**

```html
<script>if(window.fetch) window.fetch = window.fetch.bind(window);</script>
<script src="your-bundled-sdk.js"></script>
```

**Fix 2 — pass a bound `fetchImpl` to the constructor:**

```js
const client = new OASISClient({
  baseUrl: 'https://api.web4.oasisomniverse.one',
  fetchImpl: window.fetch.bind(window)
});
```

**Fix 3 — ESM import (no bundler wrapping, no problem):**

```js
import { OASISClient } from 'https://esm.sh/@oasisomniverse/web4-api@2.0.4';
const client = new OASISClient({ baseUrl: 'https://api.web4.oasisomniverse.one' });
```

ESM imports via a CDN like `esm.sh` run at the top level without any CommonJS wrapping, so the binding issue never occurs.

---

## `No global fetch implementation found`

**When it happens:** Running in Node.js below version 18, which doesn't have a built-in `fetch`.

**Fix:** Upgrade to Node 18+ or pass a fetch polyfill:

```js
import fetch from 'node-fetch';
const client = new OASISClient({ baseUrl: '...', fetchImpl: fetch });
```

---

## API calls return `{ isError: true }` with no message

**Likely causes:**

1. **No token** — call `client.auth.login()` first or pass a stored JWT via `client.setToken(jwt)`.
2. **Expired token** — re-authenticate or implement a refresh loop.
3. **CORS** — if calling from a browser to a self-hosted ONODE, ensure the server has `Access-Control-Allow-Origin` set. The public `api.web4.oasisomniverse.one` endpoint allows any origin.
4. **Wrong `baseUrl`** — the default points to the public OASIS endpoint; override if self-hosting.

---

## Avatar type shows `[object Object]`

The API returns `AvatarType` as an `EnumValue<T>` object (`{ value: 0, name: "Human", score: 0 }`), not a plain string. Extract the name before displaying:

```js
function getAvatarTypeName(avatarType) {
  if (!avatarType) return 'Human';
  if (typeof avatarType === 'string') return avatarType;
  return avatarType.name || avatarType.Name || String(avatarType.value ?? avatarType.Value) || 'Human';
}
```

## NFT mint recipient rules and linking a wallet

`oasis.nft.mintNftAsync` (and the geo and collection mints) check the recipient before anything is sent to the chain:

- `SendToAvatarAfterMintingId`, `SendToAvatarAfterMintingUsername` and `SendToAvatarAfterMintingEmail` must name the same avatar.
- With a recipient avatar and an explicit `SendToAddressAfterMinting`, the address must be any wallet linked to that avatar for the `OnChainProvider` (not necessarily the default wallet). It is compared exactly (case-sensitive, not trimmed). An unlinked address, including for an avatar with no wallets, is refused, and an address linked only to another avatar does not count.
- With a recipient avatar and no address, the avatar's default wallet for the provider is used; no default wallet (or more than one) means the mint is refused.
- Every refusal is an `OASISResponse` with `isError: true` and a message ("... is not linked to avatar ..."), not an HTTP 500.

Link an address first with `oasis.keys.linkProviderWalletAddressToAvatarById` (also `...ByUsername`, `...ByEmail`) using
`{ WalletId: '00000000-0000-0000-0000-000000000000', AvatarId, ProviderType: 'SolanaOASIS', WalletAddress }`. Only the avatar's owner
or a Wizard may link. Linking is idempotent for the same avatar (an already linked address returns the existing wallet). A linked
address becomes the default wallet only if the avatar had none, and never replaces an existing default. A Solana address must be
plain base58 with no whitespace. The same address may be linked to more than one avatar, because a link by address proves no
ownership. A wallet linked by address holds no keys: it can receive but cannot sign. Sends from it without explicit keys are
refused with `isError: true` (error code `WALLET_ADDRESS_ONLY_CANNOT_SIGN` for NFT sends; token sends sign only with a wallet
that OASIS holds the private key for).
