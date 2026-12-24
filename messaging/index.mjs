// messaging-src/ids.ts
function newId() {
  const c = globalThis.crypto;
  if (c && typeof c.randomUUID === "function") return c.randomUUID();
  const bytes = new Uint8Array(16);
  if (c && typeof c.getRandomValues === "function") c.getRandomValues(bytes);
  else for (let i = 0; i < 16; i++) bytes[i] = Math.floor(Math.random() * 256);
  bytes[6] = bytes[6] & 15 | 64;
  bytes[8] = bytes[8] & 63 | 128;
  const h = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

// messaging-src/api.ts
var MessagingApiError = class extends Error {
  constructor(message, opts) {
    super(message);
    this.name = "MessagingApiError";
    this.network = opts.network;
    this.status = opts.status;
    this.auth = opts.auth === true;
  }
};
function pathSegment(name, value) {
  const raw = String(value);
  let decoded = raw;
  for (let i = 0; i < 5; i++) {
    let next;
    try {
      next = decodeURIComponent(decoded);
    } catch {
      break;
    }
    if (next === decoded) break;
    decoded = next;
  }
  if (raw === "" || decoded === "" || decoded === "." || decoded === ".." || /[\/\\]/.test(decoded) || /[\/\\]/.test(raw)) {
    throw new MessagingApiError(`Invalid ${name}: it must not be empty, "." or "..", or contain "/" or "\\"`, { network: false });
  }
  return encodeURIComponent(raw);
}
var MessagingApi = class {
  constructor(options) {
    this.options = options;
    this.base = options.baseUrl.replace(/\/+$/, "");
    this.fetchImpl = options.fetch ?? ((...a) => globalThis.fetch(...a));
  }
  get origin() {
    return this.base;
  }
  async call(method, path, body, operationId) {
    const token = await this.options.getToken();
    let response;
    try {
      response = await this.fetchImpl(`${this.base}/api/messaging/${path}`, {
        method,
        headers: {
          Accept: "application/json",
          ...body !== void 0 ? { "Content-Type": "application/json" } : {},
          ...token ? { Authorization: `Bearer ${token}` } : {},
          ...operationId ? { "Idempotency-Key": operationId, "X-COSMIC-Operation-Id": operationId } : {}
        },
        body: body !== void 0 ? JSON.stringify(body) : void 0
      });
    } catch (e) {
      throw new MessagingApiError(`Network error: ${e.message}`, { network: true });
    }
    if (response.status === 502 || response.status === 503 || response.status === 504 || response.status === 408) {
      throw new MessagingApiError(`Service unavailable (${response.status})`, { network: true, status: response.status });
    }
    if (response.status === 401 || response.status === 403) {
      throw new MessagingApiError("Your session has expired. Please sign in again.", { network: false, status: response.status, auth: true });
    }
    let envelope = null;
    try {
      envelope = await response.json();
    } catch {
    }
    if (!response.ok || !envelope || envelope.isError) {
      throw new MessagingApiError(envelope?.message || `Request failed (${response.status})`, { network: false, status: response.status });
    }
    return envelope.result;
  }
  /** Idempotent: re-sending the same `id` never creates a duplicate. */
  send(request) {
    return this.call("POST", "send", request);
  }
  sync(since, limit = 100) {
    const q = `limit=${encodeURIComponent(limit)}` + (since ? `&since=${encodeURIComponent(since)}` : "");
    return this.call("GET", `sync?${q}`);
  }
  conversations() {
    return this.call("GET", "conversations");
  }
  markDelivered(ids) {
    return this.call("POST", "mark-messages-delivered", ids);
  }
  markRead(ids) {
    return this.call("POST", "mark-messages-read", ids);
  }
  realtimeTicket() {
    return this.call("POST", "realtime-ticket");
  }
  createGroup(title, participantIds, operationId = newId()) {
    return this.call("POST", "groups", { title, participantIds }, operationId);
  }
  groups() {
    return this.call("GET", "groups");
  }
  async addGroupMembers(conversationId, avatarIds) {
    return this.call("POST", `groups/${pathSegment("conversationId", conversationId)}/members`, avatarIds);
  }
  async leaveGroup(conversationId) {
    return this.call("POST", `groups/${pathSegment("conversationId", conversationId)}/leave`);
  }
  async groupMessages(conversationId, limit = 50, offset = 0) {
    return this.call("GET", `groups/${pathSegment("conversationId", conversationId)}/messages?limit=${encodeURIComponent(limit)}&offset=${encodeURIComponent(offset)}`);
  }
  presence(avatarIds) {
    return this.call("GET", `presence?${avatarIds.map((id) => `avatarIds=${encodeURIComponent(id)}`).join("&")}`);
  }
  publishDeviceKey(deviceId, publicKey) {
    return this.call("POST", "device-keys", { deviceId, publicKey });
  }
  async deviceKeys(avatarId) {
    return this.call("GET", `device-keys/${pathSegment("avatarId", avatarId)}`);
  }
  /** The active keys of several avatars at once. The server takes up to 100 ids a call, so longer lists are split. */
  async lookupDeviceKeys(avatarIds) {
    const chunks = [];
    for (let i = 0; i < avatarIds.length; i += 100) chunks.push(avatarIds.slice(i, i + 100));
    const found = await Promise.all(chunks.map((ids) => this.call("POST", "device-keys/lookup", ids)));
    return found.flat();
  }
  /** Whether this server sends push, and the VAPID key a browser needs to subscribe (`applicationServerKey`). */
  pushVapidKey() {
    return this.call("GET", "push-subscriptions/vapid-public-key");
  }
  /** Registers a browser's `PushSubscription` for "new message" pushes while the app is closed. Same endpoint again replaces it. */
  registerPushSubscription(request) {
    return this.call("POST", "push-subscriptions", request);
  }
  pushSubscriptions() {
    return this.call("GET", "push-subscriptions");
  }
  async deletePushSubscription(subscriptionId) {
    return this.call("DELETE", `push-subscriptions/${pathSegment("subscriptionId", subscriptionId)}`);
  }
  /** Revokes one of the signed-in avatar's own device keys (a lost or retired device). */
  async revokeDeviceKey(deviceId) {
    return this.call("POST", `device-keys/${pathSegment("deviceId", deviceId)}/revoke`);
  }
};

// messaging-src/storage.ts
var MemoryStorage = class {
  constructor() {
    this.data = /* @__PURE__ */ new Map();
  }
  async get(key) {
    return this.data.has(key) ? this.data.get(key) : null;
  }
  async set(key, value) {
    this.data.set(key, value);
  }
  async remove(key) {
    this.data.delete(key);
  }
};
var BrowserStorage = class {
  constructor() {
    this.fallback = new MemoryStorage();
  }
  usable() {
    try {
      const s = globalThis.localStorage;
      if (!s) return null;
      s.setItem("__oasis_probe__", "1");
      s.removeItem("__oasis_probe__");
      return s;
    } catch {
      return null;
    }
  }
  async get(key) {
    const s = this.usable();
    return s ? s.getItem(key) : this.fallback.get(key);
  }
  async set(key, value) {
    const s = this.usable();
    if (s) s.setItem(key, value);
    else await this.fallback.set(key, value);
  }
  async remove(key) {
    const s = this.usable();
    if (s) s.removeItem(key);
    else await this.fallback.remove(key);
  }
};
function keepsRecords(storage) {
  return typeof storage.writeRecords === "function";
}
var done = (request) => new Promise((resolve, reject) => {
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});
var earlierValues = {
  async get(key) {
    const s = globalThis.localStorage;
    return s ? s.getItem(key) : null;
  },
  async set(key, value) {
    globalThis.localStorage.setItem(key, value);
  },
  async remove(key) {
    globalThis.localStorage?.removeItem(key);
  }
};
var IndexedDbStorage = class {
  constructor(factory = globalThis.indexedDB, keyRange = globalThis.IDBKeyRange, earlier = earlierValues, name = "oasis-messaging") {
    this.factory = factory;
    this.keyRange = keyRange;
    this.earlier = earlier;
    this.name = name;
    this.database = null;
  }
  open() {
    if (!this.database) {
      const request = this.factory.open(this.name, 1);
      request.onupgradeneeded = () => {
        request.result.createObjectStore("values");
        request.result.createObjectStore("records");
      };
      const opening = done(request).then((database) => {
        database.onclose = () => {
          if (this.database === opening) this.database = null;
        };
        return database;
      });
      this.database = opening;
      opening.catch(() => {
        this.database = null;
      });
    }
    return this.database;
  }
  async transaction(store, mode) {
    const database = await this.open();
    try {
      return database.transaction(store, mode);
    } catch (e) {
      if (e?.name !== "InvalidStateError") throw e;
      this.database = null;
      return (await this.open()).transaction(store, mode);
    }
  }
  async write(store, work) {
    const transaction = await this.transaction(store, "readwrite");
    await new Promise((resolve, reject) => {
      transaction.oncomplete = () => resolve();
      transaction.onerror = transaction.onabort = () => reject(transaction.error);
      work(transaction.objectStore(store));
    });
  }
  async read(store, request) {
    return done(request((await this.transaction(store, "readonly")).objectStore(store)));
  }
  async get(key) {
    const value = await this.read("values", (s) => s.get(key));
    if (value !== void 0) return value;
    const old = await this.earlier.get(key);
    if (old !== null) await this.set(key, old).catch(() => {
    });
    return old;
  }
  async forgetEarlier(key) {
    if (await this.read("values", (s) => s.get(key)) !== void 0) await this.earlier.remove(key);
  }
  async set(key, value) {
    await this.write("values", (s) => s.put(value, key));
  }
  async remove(key) {
    await this.write("values", (s) => s.delete(key));
    await this.earlier.remove(key);
  }
  loadRecords(scope) {
    return this.read("records", (s) => s.getAll(this.keyRange.bound([scope], [scope, []])));
  }
  async writeRecords(scope, put, remove) {
    await this.write("records", (s) => {
      for (const record of put) s.put(record.value, [scope, record.id]);
      for (const id of remove) s.delete([scope, id]);
    });
  }
};
function defaultStorage() {
  return globalThis.indexedDB ? new IndexedDbStorage() : new BrowserStorage();
}

// messaging-src/crypto.ts
var E2E_PREFIX = "oasis-e2e:v1:";
var text = new TextEncoder();
var curve = { name: "ECDH", namedCurve: "P-256" };
function subtle() {
  const s = globalThis.crypto?.subtle;
  if (!s) throw new Error("End-to-end encryption needs WebCrypto (a secure context: https or localhost).");
  return s;
}
var random = (n) => globalThis.crypto.getRandomValues(new Uint8Array(n));
function toBase64(bytes) {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let s = "";
  for (let i = 0; i < b.length; i++) s += String.fromCharCode(b[i]);
  return btoa(s);
}
function fromBase64(value) {
  const s = atob(value);
  const b = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) b[i] = s.charCodeAt(i);
  return b;
}
var contentAad = (c) => text.encode(`oasis-e2e:v1|${c.messageId.toLowerCase()}|${c.fromAvatarId.toLowerCase()}`);
async function wrappingKey(privateKey, publicKey, deviceId, use) {
  const shared = new Uint8Array(await subtle().deriveBits({ name: "ECDH", public: publicKey }, privateKey, 256));
  const info = text.encode(`oasis-e2e:v1:${deviceId.toLowerCase()}`);
  const input = new Uint8Array(shared.length + info.length);
  input.set(shared);
  input.set(info, shared.length);
  const digest = await subtle().digest("SHA-256", input);
  return subtle().importKey("raw", digest, "AES-GCM", false, [use]);
}
var importPublic = (spki) => subtle().importKey("spki", fromBase64(spki), curve, false, []);
async function generateDeviceIdentity(deviceId) {
  const pair = await subtle().generateKey(curve, true, ["deriveBits"]);
  return {
    deviceId,
    publicKey: toBase64(await subtle().exportKey("spki", pair.publicKey)),
    privateKey: await subtle().exportKey("jwk", pair.privateKey)
  };
}
var isEncrypted = (content) => content.startsWith(E2E_PREFIX);
async function encryptContent(plain, context, senderDeviceId, recipients) {
  if (!recipients.length) throw new Error("There is no recipient device to encrypt for.");
  const ephemeral = await subtle().generateKey(curve, true, ["deriveBits"]);
  const rawKey = random(32);
  const key = await subtle().importKey("raw", rawKey, "AES-GCM", false, ["encrypt"]);
  const iv = random(12);
  const ct = await subtle().encrypt({ name: "AES-GCM", iv, additionalData: contentAad(context) }, key, text.encode(plain));
  const wrapped = [];
  for (const r of recipients) {
    const kek = await wrappingKey(ephemeral.privateKey, await importPublic(r.publicKey), r.deviceId, "encrypt");
    const wrapIv = random(12);
    wrapped.push({ d: r.deviceId.toLowerCase(), iv: toBase64(wrapIv), k: toBase64(await subtle().encrypt({ name: "AES-GCM", iv: wrapIv }, kek, rawKey)) });
  }
  const envelope = {
    s: senderDeviceId,
    e: toBase64(await subtle().exportKey("spki", ephemeral.publicKey)),
    iv: toBase64(iv),
    ct: toBase64(ct),
    k: wrapped
  };
  return E2E_PREFIX + toBase64(text.encode(JSON.stringify(envelope)));
}
async function decryptContent(content, context, identity) {
  if (!isEncrypted(content)) throw new Error("Not an encrypted message.");
  const envelope = JSON.parse(new TextDecoder().decode(fromBase64(content.slice(E2E_PREFIX.length))));
  const mine = envelope.k.find((x) => x.d === identity.deviceId.toLowerCase());
  if (!mine) throw new Error("This message was not encrypted for this device.");
  const privateKey = await subtle().importKey("jwk", identity.privateKey, curve, false, ["deriveBits"]);
  const kek = await wrappingKey(privateKey, await importPublic(envelope.e), identity.deviceId, "decrypt");
  const rawKey = await subtle().decrypt({ name: "AES-GCM", iv: fromBase64(mine.iv) }, kek, fromBase64(mine.k));
  const key = await subtle().importKey("raw", rawKey, "AES-GCM", false, ["decrypt"]);
  const plain = await subtle().decrypt(
    { name: "AES-GCM", iv: fromBase64(envelope.iv), additionalData: contentAad(context) },
    key,
    fromBase64(envelope.ct)
  );
  return new TextDecoder().decode(plain);
}
async function deviceKeyFingerprint(publicKey) {
  const digest = new Uint8Array(await subtle().digest("SHA-256", fromBase64(publicKey)));
  const groups = [];
  for (let g = 0; g < 6; g++) {
    let value = 0n;
    for (let i = 0; i < 5; i++) value = value << 8n | BigInt(digest[g * 5 + i]);
    groups.push((value % 100000n).toString().padStart(5, "0"));
  }
  return groups.join(" ");
}
async function safetyNumber(mine, theirs) {
  const pair = [await deviceKeyFingerprint(mine), await deviceKeyFingerprint(theirs)].sort();
  return pair.join(" ");
}

// messaging-src/controller.ts
var RANK = { sending: 0, queued: 1, sent: 2, delivered: 3, received: 3, read: 4, failed: -1 };
var TYPING_TTL_MS = 4e3;
var TYPING_SEND_INTERVAL_MS = 1500;
var MAX_STORED_MESSAGES_PER_CONVERSATION = 500;
var SAVED_MESSAGES = 3e3;
var SAVED_RECORDS = 25e3;
var HIDDEN_CLOSE_MS = 3 * 60 * 1e3;
function exclusively(name, work) {
  const locks = globalThis.navigator?.locks;
  return locks ? locks.request(name, work) : work();
}
var MessagingController = class {
  constructor(options) {
    this.listeners = /* @__PURE__ */ new Set();
    this.messageIndex = /* @__PURE__ */ new Map();
    this.byConversation = /* @__PURE__ */ new Map();
    this.conversations = /* @__PURE__ */ new Map();
    this.cursor = null;
    this.pendingDelivered = /* @__PURE__ */ new Set();
    this.pendingRead = /* @__PURE__ */ new Set();
    this.typing = /* @__PURE__ */ new Map();
    this.lastTypingSent = /* @__PURE__ */ new Map();
    this.connection = "offline";
    this.authRequired = false;
    this.syncedAt = -Infinity;
    this.socket = null;
    this.reconnectAttempt = 0;
    this.reconnectHandle = null;
    this.started = false;
    this.stopped = false;
    this.flushing = null;
    this.persistChain = Promise.resolve();
    this.savedRecords = /* @__PURE__ */ new Map();
    this.paused = false;
    this.cached = null;
    this.identity = null;
    this.signIn = 0;
    this.refreshing = null;
    // ---- persistence ---------------------------------------------------------------
    /** False after a failed read: nothing is written until the history has been read, or it would be lost. */
    this.loaded = true;
    this.options = options;
    this.api = options.api;
    this.avatarId = options.avatarId;
    this.storage = options.storage ?? new MemoryStorage();
  }
  get now() {
    return this.options.now ? this.options.now() : Date.now();
  }
  get timers() {
    return this.options.timers ?? { setTimeout: (fn, ms) => setTimeout(fn, ms), clearTimeout: (h) => clearTimeout(h) };
  }
  get storageKey() {
    return `oasis.messaging.${this.avatarId}.v1`;
  }
  // ---- state & subscription -------------------------------------------------
  subscribe(listener) {
    this.listeners.add(listener);
    listener(this.getState());
    return () => {
      this.listeners.delete(listener);
    };
  }
  getState() {
    if (this.cached) return this.cached;
    const messages = {};
    this.byConversation.forEach((list, id) => {
      messages[id] = list.slice();
    });
    const typing = {};
    const t = this.now;
    this.typing.forEach((who, convo) => {
      const active = Array.from(who.entries()).filter(([, until]) => until > t).map(([id]) => id);
      if (active.length) typing[convo] = active;
    });
    let pending = 0;
    this.messageIndex.forEach((m) => {
      if (m.isOwn && (m.state === "sending" || m.state === "queued")) pending++;
    });
    this.cached = {
      connection: this.connection,
      conversations: Array.from(this.conversations.values()).sort((a, b) => b.lastActivity.localeCompare(a.lastActivity)),
      messages,
      typing,
      pendingCount: pending,
      lastError: this.lastError,
      storageWarning: this.storageWarning,
      authRequired: this.authRequired
    };
    return this.cached;
  }
  emit() {
    this.cached = null;
    const state = this.getState();
    this.listeners.forEach((l) => l(state));
  }
  // ---- lifecycle -------------------------------------------------------------
  /** Loads persisted state, syncs with the server and opens the real-time channel. Safe to call once. */
  async start() {
    if (this.started) return;
    this.started = true;
    this.stopped = false;
    await this.load();
    this.emit();
    await this.syncNow();
    if (this.options.realtime !== false) this.connectRealtime();
  }
  stop() {
    this.stopped = true;
    this.started = false;
    if (this.reconnectHandle !== null) this.timers.clearTimeout(this.reconnectHandle);
    this.reconnectHandle = null;
    if (this.socket) {
      const s = this.socket;
      this.socket = null;
      s.onclose = null;
      try {
        s.close();
      } catch {
      }
    }
    this.connection = "offline";
    this.emit();
  }
  /** Call when the host learns the network came back (window 'online' event, app foreground). */
  async onNetworkRestored() {
    await this.syncNow();
    if (this.options.realtime !== false && !this.socket && !this.stopped) this.connectRealtime();
  }
  /**
   * Hooks the browser's online/offline events so queued messages go out the moment connectivity returns.
   * Returns a function that removes the listeners. No-op where there is no event target (SSR, native).
   */
  watchNetwork(target = globalThis.window) {
    if (!target) return () => void 0;
    const online = () => {
      void this.onNetworkRestored();
    };
    const offline = () => {
      this.setConnection("offline");
    };
    target.addEventListener("online", online);
    target.addEventListener("offline", offline);
    return () => {
      target.removeEventListener("online", online);
      target.removeEventListener("offline", offline);
    };
  }
  /**
   * Closes the socket once the page has been hidden for a while, if push notifications will announce new
   * messages, and reconnects when the page is shown again. Returns a function that removes the listener.
   */
  watchVisibility(target = globalThis.document, pushEnabled = browserPushEnabled) {
    if (!target) return () => void 0;
    let handle = null;
    const changed = () => {
      if (handle !== null) {
        this.timers.clearTimeout(handle);
        handle = null;
      }
      if (target.visibilityState === "hidden") {
        handle = this.timers.setTimeout(async () => {
          handle = null;
          if (await pushEnabled() && target.visibilityState === "hidden") this.pause();
        }, HIDDEN_CLOSE_MS);
      } else if (this.paused) {
        this.paused = false;
        void this.onNetworkRestored();
      }
    };
    target.addEventListener("visibilitychange", changed);
    return () => {
      if (handle !== null) this.timers.clearTimeout(handle);
      target.removeEventListener("visibilitychange", changed);
    };
  }
  pause() {
    this.paused = true;
    if (this.reconnectHandle !== null) this.timers.clearTimeout(this.reconnectHandle);
    this.reconnectHandle = null;
    if (this.socket) {
      const s = this.socket;
      this.socket = null;
      s.onclose = null;
      try {
        s.close();
      } catch {
      }
    }
    this.syncedAt = -Infinity;
    this.setConnection("offline");
  }
  // ---- sending ---------------------------------------------------------------
  /** Stores the message locally at once (visible immediately, even offline) and queues it for the server. */
  async sendDirect(toAvatarId, content) {
    return this.enqueue({ toAvatarId, conversationId: this.directKey(toAvatarId) }, content);
  }
  async sendToGroup(conversationId, content) {
    return this.enqueue({ conversationId }, content);
  }
  async enqueue(target, content) {
    const text2 = content.trim();
    if (!text2) throw new Error("A message needs some content.");
    const message = {
      id: newId(),
      conversationId: target.conversationId,
      fromAvatarId: this.avatarId,
      toAvatarId: target.toAvatarId,
      content: text2,
      createdAt: new Date(this.now).toISOString(),
      state: "sending",
      isOwn: true
    };
    this.upsert(message);
    this.refreshConversation(target.conversationId);
    this.emit();
    await this.persist();
    void this.flushOutbox();
    return message;
  }
  /** Re-queues a failed message so the user can retry it. */
  async retry(messageId) {
    const m = this.messageIndex.get(messageId);
    if (!m || m.state !== "failed") return;
    m.state = "sending";
    this.emit();
    await this.persist();
    void this.flushOutbox();
  }
  /** Sends queued messages in order. Stops at the first network failure; a rejected message is marked failed. */
  flushOutbox() {
    if (this.flushing) return this.flushing;
    this.flushing = (async () => {
      try {
        const queue = Array.from(this.messageIndex.values()).filter((m) => m.isOwn && (m.state === "sending" || m.state === "queued")).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
        for (const m of queue) {
          try {
            const content = await this.seal(m);
            const accepted = await this.withAuth(() => this.api.send({
              id: m.id,
              toAvatarId: m.toAvatarId,
              conversationId: m.toAvatarId ? void 0 : m.conversationId,
              content,
              clientTimestamp: m.createdAt
            }));
            this.advance(m, "sent");
            if (accepted?.receivedAt) m.serverReceivedAt = accepted.receivedAt;
            this.lastError = void 0;
          } catch (e) {
            const err = e;
            if (err instanceof MessagingApiError && err.auth) {
              m.state = "queued";
              this.lastError = err.message;
              this.emit();
              break;
            }
            if (err instanceof MessagingApiError && err.network) {
              m.state = "queued";
              this.setConnection("offline");
              break;
            }
            m.state = "failed";
            this.lastError = err.message;
          }
          this.emit();
          await this.persist();
        }
        this.emit();
        await this.persist();
      } finally {
        this.flushing = null;
      }
    })();
    return this.flushing;
  }
  // ---- receiving / sync ------------------------------------------------------
  /** Pulls everything after the stored cursor, merges it idempotently, then sends pending outbox and receipts. */
  async syncNow() {
    try {
      if (this.encryptionMode !== "off") await this.deviceIdentity();
      for (; ; ) {
        const page = await this.withAuth(() => this.api.sync(this.cursor, 200));
        for (const sm of page.messages) this.mergeServerMessage(await this.unseal(sm));
        if (page.nextCursor) this.cursor = page.nextCursor;
        if (!page.hasMore) break;
      }
      await this.mergeServerConversations();
      this.lastError = void 0;
      if (this.connection === "offline" && !this.socket) this.setConnection("online");
    } catch (e) {
      if (e instanceof MessagingApiError && e.network) this.setConnection("offline");
      else this.lastError = e.message;
      this.emit();
      await this.persist();
      return;
    }
    this.syncedAt = this.now;
    this.emit();
    await this.persist();
    await this.flushOutbox();
    await this.flushReceipts();
  }
  /**
   * Runs an API call; on an expired token asks the host to refresh and retries once.
   * Anything else (including a failed refresh) propagates to the caller.
   */
  async withAuth(call) {
    const signIn = this.signIn;
    try {
      const value = await call();
      this.authRequired = false;
      return value;
    } catch (e) {
      if (!(e instanceof MessagingApiError) || !e.auth) throw e;
      const refreshed = signIn !== this.signIn || await this.refreshSignIn();
      if (!refreshed) {
        this.authRequired = true;
        throw e;
      }
      const value = await call();
      this.authRequired = false;
      return value;
    }
  }
  refreshSignIn() {
    if (!this.refreshing) {
      this.refreshing = (async () => {
        try {
          if (await this.options.onAuthRequired?.() !== true) return false;
          this.signIn++;
          return true;
        } catch {
          return false;
        }
      })().finally(() => {
        this.refreshing = null;
      });
    }
    return this.refreshing;
  }
  async mergeServerConversations() {
    const list = await this.withAuth(() => this.api.conversations());
    for (const sc of list) {
      const id = sc.isGroup ? sc.conversationId : this.directKey(sc.otherAvatarId);
      const existing = this.conversations.get(id);
      this.conversations.set(id, {
        id,
        isGroup: !!sc.isGroup,
        title: sc.title,
        otherAvatarId: sc.otherAvatarId || void 0,
        participantIds: sc.participantIds,
        unreadCount: sc.unreadCount,
        lastActivity: sc.lastActivity,
        lastMessage: this.byConversation.get(id)?.slice(-1)[0] ?? existing?.lastMessage
      });
    }
  }
  mergeServerMessage(sm) {
    const isGroup = sm.messageType === 1 || sm.messageType === "Group";
    const own = sm.fromAvatarId === this.avatarId;
    const other = own ? sm.toAvatarId : sm.fromAvatarId;
    const conversationId = isGroup ? sm.conversationId : this.directKey(other);
    const server = decodeDeliveryState(sm.deliveryState, !!sm.isRead);
    const state = own ? server === "read" ? "read" : server === "delivered" ? "delivered" : "sent" : server === "read" || (sm.readBy ?? []).includes(this.avatarId) ? "read" : "received";
    const message = {
      id: sm.id,
      conversationId,
      fromAvatarId: sm.fromAvatarId,
      toAvatarId: isGroup ? void 0 : sm.toAvatarId,
      content: sm.content,
      createdAt: sm.clientTimestamp || sm.timestamp || sm.receivedAt || new Date(this.now).toISOString(),
      serverReceivedAt: sm.receivedAt,
      state,
      isOwn: own,
      readBy: sm.readBy
    };
    const merged = this.upsert(message);
    if (!own && merged.state === "received") this.pendingDelivered.add(merged.id);
    this.refreshConversation(conversationId);
    return merged;
  }
  // ---- end-to-end encryption -------------------------------------------------
  get encryptionMode() {
    return this.options.encryption ?? "off";
  }
  /** True when this controller encrypts content, so device keys (and safety numbers) matter. */
  get encryptionEnabled() {
    return this.encryptionMode !== "off";
  }
  verifiedKey(otherAvatarId) {
    return `oasis.messaging.${this.avatarId}.verified.${otherAvatarId}`;
  }
  /**
   * Safety numbers for comparing device keys with another person out of band. One entry per device the other avatar
   * has published. `verified` means this person marked that exact key as checked; `changed` means they had verified
   * this avatar before and this key is not one of the keys they checked (a new device or a swapped key).
   */
  async getSafetyNumbers(otherAvatarId) {
    const identity = await this.deviceIdentity();
    const keys = await this.withAuth(() => this.api.deviceKeys(otherAvatarId));
    const stored = await this.storage.get(this.verifiedKey(otherAvatarId));
    const verified = stored ? JSON.parse(stored) : {};
    const hasVerified = Object.keys(verified).length > 0;
    const devices = [];
    for (const key of keys) {
      const fingerprint = await deviceKeyFingerprint(key.publicKey);
      const ok = verified[key.deviceId.toLowerCase()] === fingerprint;
      devices.push({
        deviceId: key.deviceId,
        fingerprint,
        safetyNumber: await safetyNumber(identity.publicKey, key.publicKey),
        verified: ok,
        changed: hasVerified && !ok
      });
    }
    return { avatarId: otherAvatarId, myDeviceId: identity.deviceId, myFingerprint: await deviceKeyFingerprint(identity.publicKey), devices };
  }
  /** The signed-in avatar's published devices, with fingerprints; `isThisDevice` marks the one running this app. */
  async getMyDevices() {
    const identity = await this.deviceIdentity();
    const keys = await this.withAuth(() => this.api.deviceKeys(this.avatarId));
    const devices = [];
    for (const key of keys) devices.push({
      deviceId: key.deviceId,
      fingerprint: await deviceKeyFingerprint(key.publicKey),
      createdDate: key.createdDate,
      isThisDevice: key.deviceId.toLowerCase() === identity.deviceId.toLowerCase()
    });
    return devices;
  }
  /** Revokes another of this avatar's devices; new messages are no longer encrypted for it. */
  async revokeDevice(deviceId) {
    const identity = await this.deviceIdentity();
    if (deviceId.toLowerCase() === identity.deviceId.toLowerCase()) throw new Error("This device cannot revoke its own key.");
    await this.withAuth(() => this.api.revokeDeviceKey(deviceId));
  }
  /** Records the devices in `report` as checked. Call only after the two people compared the numbers. */
  async markSafetyNumbersVerified(report) {
    const verified = {};
    for (const d of report.devices) verified[d.deviceId.toLowerCase()] = d.fingerprint;
    await this.storage.set(this.verifiedKey(report.avatarId), JSON.stringify(verified));
  }
  /** Forgets the checks for this avatar (for example after they reset a device). */
  async clearSafetyNumberVerification(otherAvatarId) {
    await this.storage.set(this.verifiedKey(otherAvatarId), JSON.stringify({}));
  }
  /** This device's key pair: created once, kept with the local history, public half published to WEB4. */
  deviceIdentity() {
    if (this.identity) return this.identity;
    this.identity = (async () => {
      const storageKey = `oasis.messaging.${this.avatarId}.device`;
      const identity = await exclusively(storageKey, async () => {
        const stored = await this.storage.get(storageKey);
        if (stored) return JSON.parse(stored);
        const created = await generateDeviceIdentity(newId());
        await this.storage.set(storageKey, JSON.stringify(created));
        return created;
      });
      await this.withAuth(() => this.api.publishDeviceKey(identity.deviceId, identity.publicKey));
      return identity;
    })();
    this.identity.catch(() => {
      this.identity = null;
    });
    return this.identity;
  }
  /** The content to put on the wire. Local history keeps the plain text. */
  async seal(m) {
    if (this.encryptionMode === "off") return m.content;
    const others = m.toAvatarId ? [m.toAvatarId] : (this.conversations.get(m.conversationId)?.participantIds ?? []).filter((id) => id !== this.avatarId);
    const identity = await this.deviceIdentity();
    const recipients = [];
    const found = others.length ? await this.withAuth(() => this.api.lookupDeviceKeys([...others, this.avatarId])) : [];
    recipients.push(...found);
    const published = new Set(found.map((key) => key.avatarId.toLowerCase()));
    if (!others.length || others.some((id) => !published.has(id.toLowerCase()))) {
      if (this.encryptionMode === "required") {
        throw new MessagingApiError("Not sent: the recipient has not set up encrypted messaging yet.", { network: false });
      }
      return m.content;
    }
    if (!recipients.some((r) => r.deviceId.toLowerCase() === identity.deviceId.toLowerCase())) recipients.push(identity);
    return encryptContent(m.content, { messageId: m.id, fromAvatarId: this.avatarId }, identity.deviceId, recipients);
  }
  async unseal(sm) {
    if (!isEncrypted(sm.content)) return sm;
    try {
      const identity = await this.deviceIdentity();
      return { ...sm, content: await decryptContent(sm.content, { messageId: sm.id, fromAvatarId: sm.fromAvatarId }, identity) };
    } catch {
      return { ...sm, content: "\u{1F512} Encrypted message that this device cannot read." };
    }
  }
  // ---- receipts ---------------------------------------------------------------
  /** Marks everything unread in the conversation as read (locally now, on the server when reachable). */
  async markConversationRead(conversationId) {
    const unread = (this.byConversation.get(conversationId) ?? []).filter((m) => !m.isOwn && m.state !== "read");
    if (!unread.length) return;
    for (const m of unread) {
      m.state = "read";
      this.pendingRead.add(m.id);
      this.pendingDelivered.delete(m.id);
    }
    this.refreshConversation(conversationId);
    this.emit();
    await this.persist();
    await this.flushReceipts();
  }
  async flushReceipts() {
    try {
      if (this.pendingDelivered.size) {
        const ids = Array.from(this.pendingDelivered);
        await this.withAuth(() => this.api.markDelivered(ids));
        ids.forEach((id) => this.pendingDelivered.delete(id));
      }
      if (this.pendingRead.size) {
        const ids = Array.from(this.pendingRead);
        await this.withAuth(() => this.api.markRead(ids));
        ids.forEach((id) => this.pendingRead.delete(id));
      }
    } catch (e) {
      if (e instanceof MessagingApiError && e.network) this.setConnection("offline");
      else this.lastError = e.message;
    }
    await this.persist();
  }
  // ---- groups ------------------------------------------------------------------
  async createGroup(title, participantIds) {
    const group = await this.api.createGroup(title, participantIds);
    const convo = {
      id: group.id,
      isGroup: true,
      title: group.title,
      participantIds: group.participantIds,
      unreadCount: 0,
      lastActivity: group.createdAt
    };
    this.conversations.set(convo.id, convo);
    this.emit();
    await this.persist();
    return convo;
  }
  async addGroupMembers(conversationId, avatarIds) {
    const group = await this.api.addGroupMembers(conversationId, avatarIds);
    const c = this.conversations.get(conversationId);
    if (c) {
      c.participantIds = group.participantIds;
      this.emit();
      await this.persist();
    }
  }
  async leaveGroup(conversationId) {
    await this.api.leaveGroup(conversationId);
    this.conversations.delete(conversationId);
    this.byConversation.delete(conversationId);
    this.emit();
    await this.persist();
  }
  // ---- typing ------------------------------------------------------------------
  /** Throttled. Direct: pass the other avatar; group: pass the conversation id. */
  sendTyping(target) {
    const key = target.conversationId ?? `direct:${target.toAvatarId}`;
    const t = this.now;
    if (!this.socket || this.socket.readyState !== 1) return;
    if (t - (this.lastTypingSent.get(key) ?? 0) < TYPING_SEND_INTERVAL_MS) return;
    this.lastTypingSent.set(key, t);
    this.socket.send(JSON.stringify({ type: "typing", ...target }));
  }
  // ---- realtime ----------------------------------------------------------------
  async connectRealtime() {
    if (this.stopped || this.paused || this.socket) return;
    this.setConnection("connecting");
    let ticket;
    try {
      ticket = await this.withAuth(() => this.api.realtimeTicket());
    } catch (e) {
      if (!(e instanceof MessagingApiError && e.auth)) this.scheduleReconnect();
      else this.setConnection("offline");
      return;
    }
    if (this.stopped) return;
    const factory = this.options.socketFactory ?? ((url) => new globalThis.WebSocket(url));
    const wsBase = this.api.origin.replace(/^http/i, "ws");
    const socket = factory(`${wsBase}/ws/messaging?ticket=${encodeURIComponent(ticket)}`);
    this.socket = socket;
    socket.onopen = () => {
      this.reconnectAttempt = 0;
      this.setConnection("online");
      if (this.now - this.syncedAt > 5e3) void this.syncNow();
    };
    socket.onmessage = (ev) => this.onRealtime(ev.data);
    socket.onerror = () => {
    };
    socket.onclose = () => {
      if (this.socket === socket) this.socket = null;
      this.syncedAt = -Infinity;
      if (this.stopped) return;
      this.setConnection("offline");
      this.scheduleReconnect();
    };
  }
  scheduleReconnect() {
    if (this.stopped || this.paused || this.reconnectHandle !== null) return;
    const min = this.options.reconnectMinMs ?? 1e3;
    const max = this.options.reconnectMaxMs ?? 3e4;
    const delay = Math.min(max, min * 2 ** this.reconnectAttempt++);
    this.reconnectHandle = this.timers.setTimeout(() => {
      this.reconnectHandle = null;
      void this.connectRealtime();
    }, delay);
  }
  onRealtime(raw) {
    let ev;
    try {
      ev = JSON.parse(typeof raw === "string" ? raw : String(raw));
    } catch {
      return;
    }
    if (ev.type === "message") {
      const merge = (sm) => {
        const m = this.mergeServerMessage(sm);
        this.emit();
        if (!m.isOwn) void this.persist().then(() => this.flushReceipts());
        else void this.persist();
      };
      if (isEncrypted(ev.message.content)) void this.unseal(ev.message).then(merge);
      else merge(ev.message);
    } else if (ev.type === "receipt") {
      const m = this.messageIndex.get(ev.messageId);
      if (m && m.isOwn) {
        const next = ev.state.toLowerCase() === "read" ? "read" : "delivered";
        this.advance(m, next);
        if (m.conversationId && this.byConversation.has(m.conversationId)) this.refreshConversation(m.conversationId);
        this.emit();
        void this.persist();
      }
    } else if (ev.type === "typing") {
      const key = ev.conversationId;
      const convo = this.findConversationForServerId(key, ev.fromAvatarId);
      const map = this.typing.get(convo) ?? /* @__PURE__ */ new Map();
      map.set(ev.fromAvatarId, this.now + TYPING_TTL_MS);
      this.typing.set(convo, map);
      this.emit();
      this.timers.setTimeout(() => this.emit(), TYPING_TTL_MS + 50);
    }
  }
  /** Typing events carry the server's direct conversation id; map it to the local `direct:<avatar>` key. */
  findConversationForServerId(serverId, fromAvatarId) {
    return this.conversations.has(serverId) ? serverId : this.directKey(fromAvatarId);
  }
  // ---- internals ----------------------------------------------------------------
  directKey(otherAvatarId) {
    return `direct:${otherAvatarId}`;
  }
  setConnection(c) {
    if (this.connection !== c) {
      this.connection = c;
      this.emit();
    }
  }
  /** Inserts or merges. Content is immutable once stored; state only advances. */
  upsert(incoming) {
    const existing = this.messageIndex.get(incoming.id);
    if (existing) {
      this.advance(existing, incoming.state);
      existing.serverReceivedAt = existing.serverReceivedAt ?? incoming.serverReceivedAt;
      if (incoming.readBy) existing.readBy = incoming.readBy;
      return existing;
    }
    this.messageIndex.set(incoming.id, incoming);
    const list = this.byConversation.get(incoming.conversationId) ?? [];
    list.push(incoming);
    list.sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
    while (list.length > MAX_STORED_MESSAGES_PER_CONVERSATION) {
      const dropped = list.shift();
      this.messageIndex.delete(dropped.id);
    }
    this.byConversation.set(incoming.conversationId, list);
    return incoming;
  }
  advance(m, next) {
    if (m.state === "failed" && next !== "failed") {
      m.state = next;
      return;
    }
    if (next !== "failed" && RANK[next] > RANK[m.state]) m.state = next;
  }
  refreshConversation(id) {
    const list = this.byConversation.get(id) ?? [];
    const last = list[list.length - 1];
    const existing = this.conversations.get(id);
    const isGroup = existing?.isGroup ?? !id.startsWith("direct:");
    const other = existing?.otherAvatarId ?? (isGroup ? void 0 : id.slice("direct:".length));
    this.conversations.set(id, {
      id,
      isGroup,
      title: existing?.title,
      otherAvatarId: other,
      participantIds: existing?.participantIds,
      lastMessage: last ?? existing?.lastMessage,
      unreadCount: list.filter((m) => !m.isOwn && m.state !== "read").length,
      lastActivity: last?.serverReceivedAt ?? last?.createdAt ?? existing?.lastActivity ?? new Date(this.now).toISOString()
    });
  }
  async load() {
    let raw = null;
    let records = [];
    try {
      raw = await this.storage.get(this.storageKey);
      if (raw && keepsRecords(this.storage)) records = await this.storage.loadRecords(this.storageKey);
    } catch (e) {
      this.loaded = false;
      this.warnNotSaved(e);
      return;
    }
    this.loaded = true;
    if (!raw) return;
    let data;
    try {
      data = JSON.parse(raw);
    } catch {
      return;
    }
    if (data.v !== 1) return;
    this.cursor = this.cursor ?? data.cursor;
    const unknown = (m) => !this.messageIndex.has(m.id);
    data.messages.filter(unknown).forEach((m) => this.upsert(m));
    for (const record of records) {
      const message = JSON.parse(record);
      this.savedRecords.set(message.id, record);
      if (unknown(message)) this.upsert(message);
    }
    data.conversations.filter((c) => !this.conversations.has(c.id)).forEach((c) => this.conversations.set(c.id, c));
    data.pendingDelivered.forEach((id) => this.pendingDelivered.add(id));
    data.pendingRead.forEach((id) => this.pendingRead.add(id));
    this.messageIndex.forEach((m) => {
      if (m.isOwn && m.state === "sending") m.state = "queued";
    });
  }
  /** The newest messages across all conversations, plus everything not yet sent, so browser storage never fills. */
  savedMessages() {
    const all = Array.from(this.messageIndex.values());
    const limit = keepsRecords(this.storage) ? SAVED_RECORDS : SAVED_MESSAGES;
    if (all.length <= limit) return all;
    const unsent = (m) => m.isOwn && (m.state === "queued" || m.state === "sending" || m.state === "failed");
    const newest = new Set(all.slice().sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, limit));
    return all.filter((m) => unsent(m) || newest.has(m));
  }
  warnNotSaved(e) {
    this.storageWarning = `Messages could not be saved on this device: ${e?.message ?? e}`;
    this.lastError = this.storageWarning;
    this.emit();
  }
  persist() {
    this.persistChain = this.persistChain.then(async () => {
      if (!this.loaded) await this.load();
      if (!this.loaded) return;
      const storage = this.storage;
      const saved = this.savedMessages();
      const records = keepsRecords(storage) ? new Map(saved.map((m) => [m.id, JSON.stringify(m)])) : null;
      const snapshot = {
        v: 1,
        cursor: this.cursor,
        messages: records ? [] : saved,
        conversations: Array.from(this.conversations.values()),
        pendingDelivered: Array.from(this.pendingDelivered),
        pendingRead: Array.from(this.pendingRead)
      };
      if (records && keepsRecords(storage)) {
        const put = Array.from(records).filter(([id, value]) => this.savedRecords.get(id) !== value).map(([id, value]) => ({ id, value }));
        const remove = Array.from(this.savedRecords.keys()).filter((id) => !records.has(id));
        if (put.length || remove.length) await storage.writeRecords(this.storageKey, put, remove);
        for (const record of put) this.savedRecords.set(record.id, record.value);
        for (const id of remove) this.savedRecords.delete(id);
      }
      await storage.set(this.storageKey, JSON.stringify(snapshot));
      if (keepsRecords(storage)) await storage.forgetEarlier?.(this.storageKey);
      if (this.storageWarning) {
        this.storageWarning = void 0;
        this.emit();
      }
    }).catch((e) => this.warnNotSaved(e));
    return this.persistChain;
  }
};
async function browserPushEnabled() {
  try {
    const registration = await globalThis.navigator?.serviceWorker?.getRegistration();
    return !!await registration?.pushManager?.getSubscription();
  } catch {
    return false;
  }
}
function decodeDeliveryState(value, isRead) {
  if (isRead) return "read";
  if (value === 2 || value === "Read") return "read";
  if (value === 1 || value === "Delivered") return "delivered";
  return "sent";
}

// messaging-src/styles.ts
var MESSAGING_CSS = `
.oasis-chat{--oasis-chat-bg:#fff;--oasis-chat-fg:#14213d;--oasis-chat-muted:#6b7280;--oasis-chat-accent:#2563eb;--oasis-chat-bubble-own:#dbeafe;--oasis-chat-bubble-other:#f1f5f9;--oasis-chat-border:#e2e8f0;
display:flex;height:100%;min-height:320px;background:var(--oasis-chat-bg);color:var(--oasis-chat-fg);font:14px/1.4 system-ui,sans-serif;border:1px solid var(--oasis-chat-border);border-radius:8px;overflow:hidden;position:relative}
.oasis-chat[data-theme=dark]{--oasis-chat-bg:#0b1020;--oasis-chat-fg:#e5e7eb;--oasis-chat-muted:#94a3b8;--oasis-chat-accent:#60a5fa;--oasis-chat-bubble-own:#1e3a5f;--oasis-chat-bubble-other:#1f2937;--oasis-chat-border:#243049}
.oasis-chat[data-theme=oasis]{--oasis-chat-bg:#0a1020;--oasis-chat-fg:#e0eeff;--oasis-chat-muted:#7a9bbf;--oasis-chat-accent:#00c8ff;--oasis-chat-bubble-own:rgba(0,200,255,.2);--oasis-chat-bubble-other:rgba(255,255,255,.08);--oasis-chat-border:rgba(0,200,255,.22)}
.oasis-chat[data-theme=oasis] button{color:#04121f}
.oasis-chat[data-theme=oasis] .oasis-chat__banner{background:rgba(255,170,0,.14);color:#ffcf70}
.oasis-chat *{box-sizing:border-box}
.oasis-chat__side{width:260px;flex:0 0 260px;border-right:1px solid var(--oasis-chat-border);display:flex;flex-direction:column;min-width:0}
.oasis-chat__main{flex:1;display:flex;flex-direction:column;min-width:0}
.oasis-chat__banner{padding:6px 10px;font-size:12px;background:#fef3c7;color:#92400e}
.oasis-chat[data-theme=dark] .oasis-chat__banner{background:#422006;color:#fde68a}
.oasis-chat__list{flex:1;overflow:auto;margin:0;padding:0;list-style:none}
.oasis-chat__item{padding:10px 12px;border-bottom:1px solid var(--oasis-chat-border);cursor:pointer;display:flex;justify-content:space-between;gap:8px}
.oasis-chat__item:hover,.oasis-chat__item[aria-selected=true]{background:var(--oasis-chat-bubble-other)}
.oasis-chat__name{font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.oasis-chat__preview{color:var(--oasis-chat-muted);font-size:12px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.oasis-chat__badge{background:var(--oasis-chat-accent);color:#fff;border-radius:10px;padding:0 7px;font-size:12px;align-self:center}
.oasis-chat__new{padding:8px;display:flex;gap:6px;border-top:1px solid var(--oasis-chat-border)}
.oasis-chat__thread{flex:1;overflow:auto;padding:12px;display:flex;flex-direction:column;gap:6px}
.oasis-chat__msg{max-width:78%;padding:7px 10px;border-radius:12px;background:var(--oasis-chat-bubble-other);align-self:flex-start;word-wrap:break-word;overflow-wrap:anywhere}
.oasis-chat__msg[data-own=true]{background:var(--oasis-chat-bubble-own);align-self:flex-end}
.oasis-chat__meta{font-size:11px;color:var(--oasis-chat-muted);margin-top:2px;display:flex;gap:6px;justify-content:flex-end}
.oasis-chat__typing{padding:0 12px 4px;font-size:12px;color:var(--oasis-chat-muted);min-height:18px}
.oasis-chat__composer{display:flex;gap:6px;padding:8px;border-top:1px solid var(--oasis-chat-border)}
.oasis-chat input,.oasis-chat button{font:inherit}
.oasis-chat input{flex:1;min-width:0;padding:8px 10px;border:1px solid var(--oasis-chat-border);border-radius:6px;background:var(--oasis-chat-bg);color:var(--oasis-chat-fg)}
.oasis-chat button{padding:8px 12px;border:0;border-radius:6px;background:var(--oasis-chat-accent);color:#fff;cursor:pointer}
.oasis-chat button.oasis-chat__link{background:none;color:var(--oasis-chat-accent);padding:0 2px}
.oasis-chat__verify{margin-left:auto}
.oasis-chat__safety{padding:12px;overflow:auto;flex:1}
.oasis-chat__safety-device{border:1px solid currentColor;border-radius:8px;padding:8px;margin:8px 0;opacity:.95}
.oasis-chat__safety-device[data-changed="true"]{border-color:#c0392b}
.oasis-chat__digits{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:1.05em;letter-spacing:.05em;line-height:1.6}
.oasis-chat__safety-status{font-weight:600;margin-top:4px}
.oasis-chat__safety-actions{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
.oasis-chat__empty{margin:auto;color:var(--oasis-chat-muted);padding:20px;text-align:center}
.oasis-chat__back{display:none}
@media (max-width:560px){
 .oasis-chat__side{width:100%;flex-basis:100%;border-right:0}
 .oasis-chat[data-view=thread] .oasis-chat__side{display:none}
 .oasis-chat[data-view=list] .oasis-chat__main{display:none}
 .oasis-chat__back{display:inline-block}
}
`;

// messaging-src/view.ts
var STYLE_ID = "oasis-messaging-styles";
function el(doc, tag, cls, text2) {
  const e = doc.createElement(tag);
  if (cls) e.className = cls;
  if (text2 !== void 0) e.textContent = text2;
  return e;
}
function tick(m) {
  if (!m.isOwn) return "";
  switch (m.state) {
    case "sending":
      return "\u{1F553}";
    case "queued":
      return "\u{1F553} queued";
    case "sent":
      return "\u2713";
    case "delivered":
      return "\u2713\u2713";
    case "read":
      return "\u2713\u2713 read";
    case "failed":
      return "\u26A0 failed";
    default:
      return "";
  }
}
function createMessagingView(container, controller, options = {}) {
  const doc = container.ownerDocument;
  if (!doc.getElementById(STYLE_ID)) {
    const style = el(doc, "style");
    style.id = STYLE_ID;
    style.textContent = MESSAGING_CSS;
    (doc.head || doc.documentElement).appendChild(style);
  }
  const name = options.resolveName ?? ((id) => id.slice(0, 8));
  let selected = options.initialConversationId ?? null;
  let state = controller.getState();
  const root = el(doc, "div", "oasis-chat");
  root.setAttribute("data-theme", options.theme ?? "light");
  root.setAttribute("data-view", selected ? "thread" : "list");
  const side = el(doc, "div", "oasis-chat__side");
  const banner = el(doc, "div", "oasis-chat__banner");
  banner.setAttribute("role", "status");
  const list = el(doc, "ul", "oasis-chat__list");
  list.setAttribute("role", "listbox");
  side.append(banner, list);
  if (options.allowNewConversations !== false) {
    const form = el(doc, "form", "oasis-chat__new");
    const idInput = el(doc, "input");
    const label = options.recipientPlaceholder ?? "Avatar id to chat with";
    idInput.placeholder = label;
    idInput.setAttribute("aria-label", label);
    const go = el(doc, "button", void 0, "Chat");
    go.type = "submit";
    form.append(idInput, go);
    const problem = el(doc, "div", "oasis-chat__banner");
    problem.setAttribute("role", "alert");
    problem.hidden = true;
    form.addEventListener("submit", async (ev) => {
      ev.preventDefault();
      const typed = idInput.value.trim();
      if (!typed || go.disabled) return;
      problem.hidden = true;
      go.disabled = true;
      try {
        const id = options.resolveRecipient ? await options.resolveRecipient(typed) : typed;
        idInput.value = "";
        select(`direct:${id}`);
      } catch (error) {
        problem.textContent = error.message || "That avatar could not be found.";
        problem.hidden = false;
      } finally {
        go.disabled = false;
      }
    });
    side.append(problem, form);
  }
  const main = el(doc, "div", "oasis-chat__main");
  const header = el(doc, "div", "oasis-chat__item");
  const back = el(doc, "button", "oasis-chat__back oasis-chat__link", "\u2190");
  back.type = "button";
  back.setAttribute("aria-label", "Back to conversations");
  back.addEventListener("click", () => {
    selected = null;
    root.setAttribute("data-view", "list");
    render();
  });
  const title = el(doc, "div", "oasis-chat__name");
  const verify = el(doc, "button", "oasis-chat__link oasis-chat__verify", "Verify");
  verify.type = "button";
  verify.setAttribute("aria-label", "Compare safety numbers");
  verify.hidden = true;
  header.append(back, title, verify);
  const safety = el(doc, "div", "oasis-chat__safety");
  safety.setAttribute("role", "dialog");
  safety.setAttribute("aria-label", "Safety numbers");
  safety.hidden = true;
  const safetyEnabled = (options.showSafetyNumbers ?? true) && controller.encryptionEnabled;
  let safetyOpenFor = null;
  const thread = el(doc, "div", "oasis-chat__thread");
  thread.setAttribute("role", "log");
  thread.setAttribute("aria-live", "polite");
  const typing = el(doc, "div", "oasis-chat__typing");
  const composer = el(doc, "form", "oasis-chat__composer");
  const input = el(doc, "input");
  input.placeholder = options.placeholder ?? "Type a message\u2026";
  input.setAttribute("aria-label", "Message");
  input.autocomplete = "off";
  const send = el(doc, "button", void 0, "Send");
  send.type = "submit";
  composer.append(input, send);
  main.append(header, safety, thread, typing, composer);
  root.append(side, main);
  container.appendChild(root);
  const drawn = /* @__PURE__ */ new WeakMap();
  function patch(parent, rows) {
    const current = /* @__PURE__ */ new Map();
    for (const child of Array.from(parent.children)) current.set(drawn.get(child).key, child);
    let position = parent.firstElementChild;
    for (const row of rows) {
      let element = current.get(row.key);
      if (!element || drawn.get(element).signature !== row.signature) {
        element = row.build();
        drawn.set(element, row);
      }
      current.delete(row.key);
      if (element === position) position = position.nextElementSibling;
      else parent.insertBefore(element, position);
    }
    while (position) {
      const next = position.nextElementSibling;
      position.remove();
      position = next;
    }
  }
  function convoOf(id) {
    return state.conversations.find((c) => c.id === id);
  }
  function convoTitle(id) {
    const c = convoOf(id);
    if (c?.isGroup) return c.title || "Group";
    const other = c?.otherAvatarId ?? (id.startsWith("direct:") ? id.slice(7) : id);
    return name(other);
  }
  function select(id) {
    if (safetyOpenFor) {
      safetyOpenFor = null;
      safety.hidden = true;
      safety.textContent = "";
    }
    selected = id;
    root.setAttribute("data-view", "thread");
    void controller.markConversationRead(id);
    render();
    input.focus();
  }
  input.addEventListener("input", () => {
    if (!selected) return;
    const c = convoOf(selected);
    if (c?.isGroup) controller.sendTyping({ conversationId: selected });
    else controller.sendTyping({ toAvatarId: c?.otherAvatarId ?? selected.replace(/^direct:/, "") });
  });
  composer.addEventListener("submit", (ev) => {
    ev.preventDefault();
    const text2 = input.value.trim();
    if (!text2 || !selected) return;
    input.value = "";
    const c = convoOf(selected);
    if (c?.isGroup || !selected.startsWith("direct:")) void controller.sendToGroup(selected, text2);
    else void controller.sendDirect(selected.slice(7), text2);
  });
  function otherOf(id) {
    const c = convoOf(id);
    if (c?.isGroup || !c && !id.startsWith("direct:")) return null;
    return c?.otherAvatarId ?? id.slice(7);
  }
  function digitLines(n) {
    const groups = n.split(" ");
    const lines = [];
    for (let i = 0; i < groups.length; i += 4) lines.push(groups.slice(i, i + 4).join(" "));
    return lines;
  }
  async function openSafety(other) {
    safetyOpenFor = other;
    safety.hidden = false;
    thread.hidden = true;
    safety.textContent = "";
    safety.appendChild(el(doc, "div", "oasis-chat__preview", "Loading safety numbers\u2026"));
    try {
      const report = await controller.getSafetyNumbers(other);
      if (safetyOpenFor !== other) return;
      showSafety(report);
    } catch (error) {
      if (safetyOpenFor !== other) return;
      safety.textContent = "";
      const problem = el(doc, "div", "oasis-chat__banner", error.message || "The device keys could not be loaded.");
      problem.setAttribute("role", "alert");
      safety.append(problem, closeButton());
    }
  }
  function closeButton() {
    const close = el(doc, "button", "oasis-chat__link", "Close");
    close.type = "button";
    close.addEventListener("click", closeSafety);
    return close;
  }
  function closeSafety() {
    safetyOpenFor = null;
    safety.hidden = true;
    safety.textContent = "";
    render();
  }
  function showSafety(report) {
    safety.textContent = "";
    safety.appendChild(el(doc, "div", "oasis-chat__name", `Safety numbers with ${name(report.avatarId)}`));
    safety.appendChild(el(
      doc,
      "p",
      "oasis-chat__preview",
      "Compare these numbers in person or on a call. If they match on both screens, nobody has swapped a key."
    ));
    if (!report.devices.length) {
      safety.appendChild(el(doc, "p", void 0, `${name(report.avatarId)} has no device keys yet, so messages to them are not encrypted.`));
    }
    for (const d of report.devices) {
      const card = el(doc, "div", "oasis-chat__safety-device");
      card.setAttribute("data-verified", String(d.verified));
      card.setAttribute("data-changed", String(d.changed));
      card.appendChild(el(doc, "div", "oasis-chat__preview", `Device ${d.deviceId.slice(0, 8)}`));
      const digits = el(doc, "div", "oasis-chat__digits");
      for (const line of digitLines(d.safetyNumber)) digits.appendChild(el(doc, "div", void 0, line));
      card.appendChild(digits);
      card.appendChild(el(
        doc,
        "div",
        "oasis-chat__safety-status",
        d.verified ? "\u2713 Verified" : d.changed ? "\u26A0 This key changed since you verified. Compare again." : "Not verified"
      ));
      safety.appendChild(card);
    }
    safety.appendChild(el(doc, "p", "oasis-chat__preview", `Your device fingerprint: ${report.myFingerprint}`));
    const actions = el(doc, "div", "oasis-chat__safety-actions");
    if (report.devices.length && report.devices.some((d) => !d.verified)) {
      const mark = el(doc, "button", void 0, "Numbers match: mark as verified");
      mark.type = "button";
      mark.addEventListener("click", async () => {
        mark.disabled = true;
        await controller.markSafetyNumbersVerified(report);
        if (safetyOpenFor === report.avatarId) await openSafety(report.avatarId);
      });
      actions.appendChild(mark);
    }
    actions.appendChild(closeButton());
    safety.appendChild(actions);
  }
  verify.addEventListener("click", () => {
    const other = selected ? otherOf(selected) : null;
    if (other) void openSafety(other);
  });
  function render() {
    banner.hidden = state.connection === "online" && state.pendingCount === 0 && !state.authRequired && !state.storageWarning;
    banner.textContent = state.storageWarning ? state.storageWarning : state.authRequired ? `Your session expired \u2014 sign in again to send your ${state.pendingCount || ""} waiting message(s). Nothing is lost.` : state.connection === "online" ? `${state.pendingCount} message(s) sending\u2026` : state.connection === "connecting" ? "Connecting\u2026" : `Offline \u2014 messages are saved and will send when you reconnect${state.pendingCount ? ` (${state.pendingCount} waiting)` : ""}.`;
    const rows = [];
    if (!state.conversations.length && !selected) rows.push({ key: "", signature: "", build: () => el(doc, "li", "oasis-chat__empty", "No conversations yet.") });
    for (const c of state.conversations) rows.push({
      key: c.id,
      signature: JSON.stringify([convoTitle(c.id), c.lastMessage?.content, c.unreadCount, c.id === selected]),
      build: () => {
        const li = el(doc, "li", "oasis-chat__item");
        li.setAttribute("role", "option");
        li.setAttribute("aria-selected", String(c.id === selected));
        li.tabIndex = 0;
        const text2 = el(doc, "div");
        text2.style.minWidth = "0";
        text2.append(el(doc, "div", "oasis-chat__name", convoTitle(c.id)), el(doc, "div", "oasis-chat__preview", c.lastMessage?.content ?? ""));
        li.appendChild(text2);
        if (c.unreadCount > 0) li.appendChild(el(doc, "span", "oasis-chat__badge", String(c.unreadCount)));
        li.addEventListener("click", () => select(c.id));
        li.addEventListener("keydown", (e) => {
          if (e.key === "Enter") select(c.id);
        });
        return li;
      }
    });
    patch(list, rows);
    const has = !!selected;
    header.hidden = !has;
    thread.hidden = !has || safetyOpenFor !== null;
    composer.hidden = !has;
    typing.hidden = !has;
    if (!has) {
      safety.hidden = true;
      return;
    }
    verify.hidden = !safetyEnabled || !otherOf(selected);
    title.textContent = convoTitle(selected);
    const msgs = state.messages[selected] ?? [];
    const atBottom = thread.scrollHeight - thread.scrollTop - thread.clientHeight < 60;
    const bubbles = [];
    if (!msgs.length) bubbles.push({ key: "", signature: "", build: () => el(doc, "div", "oasis-chat__empty", "Say hello \u{1F44B}") });
    for (const m of msgs) bubbles.push({
      key: m.id,
      signature: JSON.stringify([m.state, m.content, name(m.fromAvatarId), convoOf(selected)?.isGroup]),
      build: () => {
        const bubble = el(doc, "div", "oasis-chat__msg");
        bubble.setAttribute("data-own", String(m.isOwn));
        bubble.setAttribute("data-state", m.state);
        if (!m.isOwn && convoOf(selected)?.isGroup) bubble.appendChild(el(doc, "div", "oasis-chat__preview", name(m.fromAvatarId)));
        bubble.appendChild(el(doc, "div", void 0, m.content));
        const meta = el(doc, "div", "oasis-chat__meta");
        meta.appendChild(el(doc, "span", void 0, new Date(m.createdAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })));
        const t = tick(m);
        if (t) meta.appendChild(el(doc, "span", void 0, t));
        if (m.state === "failed") {
          const retry = el(doc, "button", "oasis-chat__link", "Retry");
          retry.type = "button";
          retry.addEventListener("click", () => void controller.retry(m.id));
          meta.appendChild(retry);
        }
        bubble.appendChild(meta);
        return bubble;
      }
    });
    patch(thread, bubbles);
    if (atBottom) thread.scrollTop = thread.scrollHeight;
    const who = (state.typing[selected] ?? []).map(name);
    typing.textContent = who.length ? `${who.join(", ")} ${who.length > 1 ? "are" : "is"} typing\u2026` : "";
  }
  const unsubscribe = controller.subscribe((s) => {
    state = s;
    render();
    if (selected && (s.messages[selected] ?? []).some((m) => !m.isOwn && m.state !== "read")) void controller.markConversationRead(selected);
  });
  return {
    select,
    refresh: render,
    showSafetyNumbers: (avatarId) => openSafety(avatarId),
    destroy() {
      unsubscribe();
      root.remove();
    }
  };
}

// messaging-src/factory.ts
function createMessagingController(connection) {
  const controller = new MessagingController({
    api: new MessagingApi({ baseUrl: connection.baseUrl, getToken: connection.getToken, fetch: connection.fetch }),
    avatarId: connection.avatarId,
    storage: connection.storage ?? defaultStorage(),
    socketFactory: connection.socketFactory,
    realtime: connection.realtime,
    onAuthRequired: connection.onAuthRequired,
    encryption: connection.encryption
  });
  const unwatch = controller.watchNetwork();
  const unwatchHidden = controller.watchVisibility();
  controller.dispose = () => {
    unwatch();
    unwatchHidden();
    controller.stop();
  };
  return controller;
}

// messaging-src/fromClient.ts
function messagingFromClient(client, avatarId, extras = {}) {
  const ownToken = () => {
    const owner = client.tokenStore.getSession?.()?.avatarId;
    return owner && owner.toLowerCase() !== avatarId.toLowerCase() ? null : client.tokenStore.getToken();
  };
  return createMessagingController({
    ...extras,
    baseUrl: client.http.baseUrl,
    fetch: extras.fetch ?? client.http._customFetch ?? void 0,
    avatarId,
    getToken: ownToken,
    onAuthRequired: extras.onAuthRequired ?? (async () => {
      const expired = ownToken();
      return !!expired && !!client.http.renew && client.http.renew(expired);
    })
  });
}

// messaging-src/push.ts
function vapidKeyToBytes(publicKey) {
  const b64 = publicKey.replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(b64 + "=".repeat((4 - b64.length % 4) % 4));
  const bytes = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  return bytes;
}
async function enablePush(api, registration, options = {}) {
  const vapid = await api.pushVapidKey();
  if (!vapid.enabled || !vapid.publicKey) return null;
  let subscription = await registration.pushManager.getSubscription();
  if (!subscription) subscription = await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: vapidKeyToBytes(vapid.publicKey) });
  const json = subscription.toJSON();
  if (!json.endpoint || !json.keys?.p256dh || !json.keys?.auth) throw new Error("The browser returned an incomplete push subscription.");
  return api.registerPushSubscription({ endpoint: json.endpoint, p256dh: json.keys.p256dh, auth: json.keys.auth, deviceId: options.deviceId, platform: "webpush" });
}
async function disablePush(api, registration) {
  const subscription = await registration.pushManager.getSubscription();
  if (!subscription) return;
  const mine = (await api.pushSubscriptions()).find((s) => s.endpoint === subscription.endpoint);
  if (mine) await api.deletePushSubscription(mine.id);
  await subscription.unsubscribe();
}
export {
  BrowserStorage,
  E2E_PREFIX,
  HIDDEN_CLOSE_MS,
  IndexedDbStorage,
  MemoryStorage,
  MessagingApi,
  MessagingApiError,
  MessagingController,
  SAVED_MESSAGES,
  SAVED_RECORDS,
  createMessagingController,
  createMessagingView,
  decryptContent,
  defaultStorage,
  deviceKeyFingerprint,
  disablePush,
  earlierValues,
  enablePush,
  encryptContent,
  generateDeviceIdentity,
  isEncrypted,
  keepsRecords,
  messagingFromClient,
  newId,
  pathSegment,
  safetyNumber,
  tick,
  vapidKeyToBytes
};
