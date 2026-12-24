'use strict';

const DEFAULT_BASE_URL = 'https://api.web4.oasisomniverse.one';

/**
 * Holon fields whose values are dictionaries keyed by data, not property names
 * (user metadata keys, provider names, COSMIC.ProviderRevisionId). Their keys are
 * kept exactly as sent so a loaded holon can be saved back unchanged.
 */
const DICTIONARY_FIELDS = new Set([
  'metaData',
  'providerMetaData',
  'providerUniqueStorageKey',
  'previousVersionProviderUniqueStorageKey'
]);

/**
 * Prototype pollution guard for server responses, the rule secure-json-parse uses: a key named
 * __proto__ is never copied, and neither is a constructor key whose value holds a prototype key
 * (the constructor.prototype path that naive deep merges follow). Any other key named constructor
 * or prototype is ordinary data (a metaData entry, say) and is kept.
 */
function isUnsafeKey(key, value) {
  if (key === '__proto__') return true;
  return key === 'constructor' && value !== null && typeof value === 'object' &&
    Object.prototype.hasOwnProperty.call(value, 'prototype');
}

/** Copies a dictionary value keeping every key exactly as sent, except the unsafe ones. */
function dropUnsafeKeys(value) {
  if (Array.isArray(value)) return value.map(dropUnsafeKeys);
  if (value !== null && typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      const child = dropUnsafeKeys(v);
      if (!isUnsafeKey(k, child)) out[k] = child;
    }
    return out;
  }
  return value;
}

/**
 * Recursively converts PascalCase object keys to camelCase so callers always
 * receive consistent casing regardless of how the server serialises the response.
 * Primitive values and array contents are passed through unchanged, and so are the
 * keys inside DICTIONARY_FIELDS. Unsafe keys (see isUnsafeKey) are dropped at any
 * depth, inside DICTIONARY_FIELDS too.
 */
function normalizeKeys(value) {
  if (Array.isArray(value)) return value.map(normalizeKeys);
  if (value !== null && typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      const camel = k.length > 0 ? k[0].toLowerCase() + k.slice(1) : k;
      const child = DICTIONARY_FIELDS.has(camel) ? dropUnsafeKeys(v) : normalizeKeys(v);
      if (!isUnsafeKey(camel, child)) out[camel] = child;
    }
    return out;
  }
  return value;
}

/**
 * OASIS HyperDrive V2 requires a stable operation id on every write: without one the
 * API rejects the call with COSMIC_WRITE_INTENT_INVALID ("Stable operation intent and
 * bounded valid conditions are required."). The id makes the write idempotent: a retry
 * that reuses it is not applied twice. Sent as this header; a body OperationId, if the
 * caller supplied one, must agree with it (see ONODE Helpers/HolonWriteEndpoint.cs).
 */
const OPERATION_HEADER = 'X-COSMIC-Operation-Id';
/** Billable routes (usage ledger) require exactly one Idempotency-Key, on any verb. */
const IDEMPOTENCY_HEADER = 'Idempotency-Key';
const DEFAULT_TIMEOUT_MS = 100000;
/** Routes that sign in or renew: a 401 from them is an answer, not an expired session. */
const SIGN_IN_ROUTES = /^\/?api\/avatar\/(authenticate|refresh-token|revoke-token|register)/i;

/**
 * One renewal per refresh token, shared by every client. The server accepts a refresh token once, so a second
 * renewal with the same one would fail and sign the user out.
 */
const renewals = new Map();

function newOperationId() {
  const c = globalThis.crypto;
  if (c && typeof c.randomUUID === 'function') return c.randomUUID();
  // RFC 4122 v4 fallback for runtimes without crypto.randomUUID.
  const b = new Uint8Array(16);
  if (c && typeof c.getRandomValues === 'function') c.getRandomValues(b);
  else for (let i = 0; i < 16; i++) b[i] = Math.floor(Math.random() * 256);
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/** The operation id for a write: the caller's, else the body's, else a fresh one. */
function operationIdFor(operationId, body) {
  if (operationId) return String(operationId);
  if (body && !(body instanceof FormData)) {
    const fromBody = body.OperationId || body.operationId;
    if (fromBody) return String(fromBody);
  }
  return newOperationId();
}

function buildQueryString(query) {
  const entries = Object.entries(query || {}).filter(([, v]) => v !== undefined && v !== null);
  if (!entries.length) return '';
  const params = new URLSearchParams();
  for (const [key, value] of entries) {
    params.set(key, typeof value === 'object' ? JSON.stringify(value) : String(value));
  }
  return `?${params.toString()}`;
}

/**
 * Thin isomorphic HTTP client around the global fetch API (Node 18+, all modern browsers).
 * Every OASIS API call ultimately goes through `request()` below - there are no mocked
 * or stubbed responses anywhere in this SDK.
 */
class HttpClient {
  constructor({ baseUrl = DEFAULT_BASE_URL, tokenStore, fetchImpl = globalThis.fetch, timeoutMs = DEFAULT_TIMEOUT_MS } = {}) {
    if (!fetchImpl) {
      throw new Error(
        'No global fetch implementation found. Use Node 18+, a modern browser, or pass { fetchImpl } explicitly.'
      );
    }
    this.baseUrl = baseUrl.replace(/\/+$/, '');
    this.tokenStore = tokenStore;
    this.timeoutMs = timeoutMs;
    // Store custom fetchImpl only if explicitly provided; otherwise always use globalThis.fetch
    // directly at call-time so it retains its window receiver in browsers.
    this._customFetch = fetchImpl !== globalThis.fetch ? fetchImpl : null;
  }

  setBaseUrl(baseUrl) {
    this.baseUrl = baseUrl.replace(/\/+$/, '');
  }

  /**
   * @param {string} verb GET | POST | PUT | DELETE
   * @param {string} path e.g. "api/avatar/authenticate"
   * @param {object} [options]
   * @param {object} [options.query] query string params (GET/DELETE)
   * @param {object} [options.body] JSON body (POST/PUT/DELETE)
   * @param {boolean} [options.auth] attach Authorization: Bearer <token> (default true)
   * @param {string} [options.token] override token for this single request
   * @param {string} [options.operationId] write operation id (non-GET). Reuse the same
   *   id when retrying a write so it is applied once. Default: the body's OperationId,
   *   else a fresh id per call. Also sent as Idempotency-Key, so one id covers both checks.
   * @param {number} [options.timeoutMs] give up after this long (default 100 s; 0 waits for ever)
   * @param {AbortSignal} [options.signal] cancels the call
   * @param {string} [options.idempotencyKey] alias of operationId (same name as the WEB5-10 SDKs)
   */
  async request(verb, path, options = {}) {
    const { body, operationId, idempotencyKey, auth = true, token } = options;
    const opId = verb === 'GET' ? (operationId || idempotencyKey || newOperationId())
      : operationIdFor(operationId || idempotencyKey, body);
    const used = token || (auth ? this.tokenStore?.getToken() : null);
    const owner = this.tokenStore?.getSession?.()?.avatarId;
    const first = await this._send(verb, path, options, used, opId);
    if (first.statusCode !== 401 || token || !used || SIGN_IN_ROUTES.test(path)) return first;
    if (!(await this._renew(used))) return first;
    // Someone else signed in meanwhile: this call was the first avatar's and is not repeated as theirs.
    if (this.tokenStore.getSession()?.avatarId !== owner) return first;
    // The same operation id: a write the server did apply is not applied again.
    return this._send(verb, path, options, this.tokenStore.getToken(), opId);
  }

  /** Renews the sign-in that `expired` belongs to, once however many callers ask. True when a newer one is stored. */
  renew(expired) {
    return this._renew(expired);
  }

  async _renew(expired) {
    const session = this.tokenStore?.getSession?.();
    if (!session) return false;
    if (this.tokenStore.getToken() !== expired) return true; // another call or client already renewed it
    const refreshToken = session.refreshToken;
    if (!refreshToken) return false;

    let renewal = renewals.get(refreshToken);
    if (!renewal) {
      renewal = (async () => {
        const res = await this._send('POST', 'api/avatar/refresh-token', { body: { refreshToken } }, null, newOperationId());
        const jwtToken = res.result?.jwtToken;
        if (res.isError || !jwtToken) return false;
        // Signed out, or signed in as someone else, while this was in flight: that stands.
        if (this.tokenStore.getSession()?.refreshToken !== refreshToken) return false;
        this.tokenStore.setSession({ ...session, jwtToken, refreshToken: res.result.refreshToken || refreshToken });
        return true;
      })().finally(() => renewals.delete(refreshToken));
      renewals.set(refreshToken, renewal);
    }
    return renewal;
  }

  async _send(verb, path, { query, body, timeoutMs = this.timeoutMs, signal }, bearer, opId) {
    const url = `${this.baseUrl}/${path.replace(/^\/+/, '')}${buildQueryString(query)}`;
    const headers = {
      'Content-Type': 'application/json',
      Accept: 'application/json'
    };

    if (bearer) headers.Authorization = `Bearer ${bearer}`;
    headers[IDEMPOTENCY_HEADER] = opId;
    if (verb !== 'GET') headers[OPERATION_HEADER] = opId;

    const init = { method: verb, headers };
    if (body !== undefined && verb !== 'GET') {
      if (body instanceof FormData) {
        // Multipart: let fetch set Content-Type with the boundary automatically.
        delete headers['Content-Type'];
        init.body = body;
      } else {
        init.body = JSON.stringify(body);
      }
    }

    const abort = new AbortController();
    const cancel = () => abort.abort(signal.reason);
    if (signal?.aborted) cancel();
    else signal?.addEventListener('abort', cancel, { once: true });
    const timer = timeoutMs > 0
      ? setTimeout(() => abort.abort(new Error(`Timed out after ${timeoutMs} ms`)), timeoutMs)
      : null;
    init.signal = abort.signal;

    let res;
    let text;
    try {
      res = await (this._customFetch ? this._customFetch(url, init) : globalThis.fetch(url, init));
      text = await res.text();
    } catch (err) {
      const reason = abort.signal.aborted ? abort.signal.reason?.message || 'Cancelled' : err.message;
      return { isError: true, message: `Network error calling ${url}: ${reason}`, exception: err, operationId: opId };
    } finally {
      if (timer) clearTimeout(timer);
      signal?.removeEventListener('abort', cancel);
    }

    let json;
    let unreadable = false;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = null;
      unreadable = true;
    }

    if (!res.ok) {
      const message =
        json?.result?.message || json?.message || json?.title || `Request failed with status ${res.status}`;
      return { isError: true, message, statusCode: res.status, raw: json, operationId: opId };
    }

    if (unreadable) {
      const type = res.headers?.get?.('content-type') || 'no content type';
      return { isError: true, message: `${url} returned a reply that is not JSON (${type}).`, statusCode: res.status, operationId: opId };
    }

    // OASIS responses are typically { isError, message, result: { isError, message, result: <payload> } }.
    // We surface the innermost payload as `.result` while keeping the full envelope available as `.raw`.
    const inner = json?.result !== undefined ? json.result : json;
    const payload = inner?.result !== undefined ? inner.result : inner;

    return {
      isError: Boolean(inner?.isError || json?.isError),
      message: inner?.message || json?.message || null,
      result: normalizeKeys(payload),
      raw: json,
      statusCode: res.status,
      operationId: opId
    };
  }

  get(path, options) {
    return this.request('GET', path, options);
  }

  post(path, options) {
    return this.request('POST', path, options);
  }

  put(path, options) {
    return this.request('PUT', path, options);
  }

  delete(path, options) {
    return this.request('DELETE', path, options);
  }
}

module.exports = { HttpClient, DEFAULT_BASE_URL, OPERATION_HEADER, IDEMPOTENCY_HEADER };
