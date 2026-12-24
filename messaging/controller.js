"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.MessagingController = exports.HIDDEN_CLOSE_MS = exports.SAVED_RECORDS = exports.SAVED_MESSAGES = void 0;
const crypto_1 = require("./crypto");
const api_1 = require("./api");
const ids_1 = require("./ids");
const storage_1 = require("./storage");
const RANK = { sending: 0, queued: 1, sent: 2, delivered: 3, received: 3, read: 4, failed: -1 };
const TYPING_TTL_MS = 4000;
const TYPING_SEND_INTERVAL_MS = 1500;
const MAX_STORED_MESSAGES_PER_CONVERSATION = 500;
/**
 * Offline-first messaging engine used by every OASIS UI kit.
 *
 *  - Sends are stored locally first and queued in an outbox; the server accepts them idempotently by id,
 *    so retries after a drop never duplicate.
 *  - `syncNow()` pulls everything after a server cursor; real-time push only makes delivery immediate and
 *    is always backed by that cursor, so nothing is lost across disconnects.
 *  - State is persisted via a pluggable storage and survives reloads.
 */
/** About a million characters of history; older messages stay on the server. */
exports.SAVED_MESSAGES = 3000;
/** Storage that writes one message at a time can keep far more. */
exports.SAVED_RECORDS = 25000;
/** How long a hidden page keeps its socket when push notifications can take over. */
exports.HIDDEN_CLOSE_MS = 3 * 60 * 1000;
/** Runs `work` while no other tab of this origin runs work of the same name (where the browser has Web Locks). */
function exclusively(name, work) {
    const locks = globalThis.navigator?.locks;
    return locks ? locks.request(name, work) : work();
}
class MessagingController {
    constructor(options) {
        this.listeners = new Set();
        this.messageIndex = new Map();
        this.byConversation = new Map();
        this.conversations = new Map();
        this.cursor = null;
        this.pendingDelivered = new Set();
        this.pendingRead = new Set();
        this.typing = new Map();
        this.lastTypingSent = new Map();
        this.connection = 'offline';
        this.authRequired = false;
        this.syncedAt = -Infinity;
        this.socket = null;
        this.reconnectAttempt = 0;
        this.reconnectHandle = null;
        this.started = false;
        this.stopped = false;
        this.flushing = null;
        this.persistChain = Promise.resolve();
        this.savedRecords = new Map();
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
        this.storage = options.storage ?? new storage_1.MemoryStorage();
    }
    get now() { return this.options.now ? this.options.now() : Date.now(); }
    get timers() {
        return this.options.timers ?? { setTimeout: (fn, ms) => setTimeout(fn, ms), clearTimeout: (h) => clearTimeout(h) };
    }
    get storageKey() { return `oasis.messaging.${this.avatarId}.v1`; }
    // ---- state & subscription -------------------------------------------------
    subscribe(listener) {
        this.listeners.add(listener);
        listener(this.getState());
        return () => { this.listeners.delete(listener); };
    }
    getState() {
        if (this.cached)
            return this.cached;
        const messages = {};
        this.byConversation.forEach((list, id) => { messages[id] = list.slice(); });
        const typing = {};
        const t = this.now;
        this.typing.forEach((who, convo) => {
            const active = Array.from(who.entries()).filter(([, until]) => until > t).map(([id]) => id);
            if (active.length)
                typing[convo] = active;
        });
        let pending = 0;
        this.messageIndex.forEach(m => { if (m.isOwn && (m.state === 'sending' || m.state === 'queued'))
            pending++; });
        this.cached = {
            connection: this.connection,
            conversations: Array.from(this.conversations.values()).sort((a, b) => b.lastActivity.localeCompare(a.lastActivity)),
            messages, typing, pendingCount: pending, lastError: this.lastError, storageWarning: this.storageWarning, authRequired: this.authRequired
        };
        return this.cached;
    }
    emit() {
        this.cached = null;
        const state = this.getState();
        this.listeners.forEach(l => l(state));
    }
    // ---- lifecycle -------------------------------------------------------------
    /** Loads persisted state, syncs with the server and opens the real-time channel. Safe to call once. */
    async start() {
        if (this.started)
            return;
        this.started = true;
        this.stopped = false;
        await this.load();
        this.emit();
        await this.syncNow();
        if (this.options.realtime !== false)
            this.connectRealtime();
    }
    stop() {
        this.stopped = true;
        this.started = false;
        if (this.reconnectHandle !== null)
            this.timers.clearTimeout(this.reconnectHandle);
        this.reconnectHandle = null;
        if (this.socket) {
            const s = this.socket;
            this.socket = null;
            s.onclose = null;
            try {
                s.close();
            }
            catch { /* already closed */ }
        }
        this.connection = 'offline';
        this.emit();
    }
    /** Call when the host learns the network came back (window 'online' event, app foreground). */
    async onNetworkRestored() {
        await this.syncNow();
        if (this.options.realtime !== false && !this.socket && !this.stopped)
            this.connectRealtime();
    }
    /**
     * Hooks the browser's online/offline events so queued messages go out the moment connectivity returns.
     * Returns a function that removes the listeners. No-op where there is no event target (SSR, native).
     */
    watchNetwork(target = globalThis.window) {
        if (!target)
            return () => undefined;
        const online = () => { void this.onNetworkRestored(); };
        const offline = () => { this.setConnection('offline'); };
        target.addEventListener('online', online);
        target.addEventListener('offline', offline);
        return () => { target.removeEventListener('online', online); target.removeEventListener('offline', offline); };
    }
    /**
     * Closes the socket once the page has been hidden for a while, if push notifications will announce new
     * messages, and reconnects when the page is shown again. Returns a function that removes the listener.
     */
    watchVisibility(target = globalThis.document, pushEnabled = browserPushEnabled) {
        if (!target)
            return () => undefined;
        let handle = null;
        const changed = () => {
            if (handle !== null) {
                this.timers.clearTimeout(handle);
                handle = null;
            }
            if (target.visibilityState === 'hidden') {
                handle = this.timers.setTimeout(async () => {
                    handle = null;
                    if (await pushEnabled() && target.visibilityState === 'hidden')
                        this.pause();
                }, exports.HIDDEN_CLOSE_MS);
            }
            else if (this.paused) {
                this.paused = false;
                void this.onNetworkRestored();
            }
        };
        target.addEventListener('visibilitychange', changed);
        return () => { if (handle !== null)
            this.timers.clearTimeout(handle); target.removeEventListener('visibilitychange', changed); };
    }
    pause() {
        this.paused = true;
        if (this.reconnectHandle !== null)
            this.timers.clearTimeout(this.reconnectHandle);
        this.reconnectHandle = null;
        if (this.socket) {
            const s = this.socket;
            this.socket = null;
            s.onclose = null;
            try {
                s.close();
            }
            catch { /* already closed */ }
        }
        this.syncedAt = -Infinity;
        this.setConnection('offline');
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
        const text = content.trim();
        if (!text)
            throw new Error('A message needs some content.');
        const message = {
            id: (0, ids_1.newId)(), conversationId: target.conversationId, fromAvatarId: this.avatarId, toAvatarId: target.toAvatarId,
            content: text, createdAt: new Date(this.now).toISOString(), state: 'sending', isOwn: true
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
        if (!m || m.state !== 'failed')
            return;
        m.state = 'sending';
        this.emit();
        await this.persist();
        void this.flushOutbox();
    }
    /** Sends queued messages in order. Stops at the first network failure; a rejected message is marked failed. */
    flushOutbox() {
        if (this.flushing)
            return this.flushing;
        this.flushing = (async () => {
            try {
                const queue = Array.from(this.messageIndex.values())
                    .filter(m => m.isOwn && (m.state === 'sending' || m.state === 'queued'))
                    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
                for (const m of queue) {
                    try {
                        const content = await this.seal(m);
                        const accepted = await this.withAuth(() => this.api.send({
                            id: m.id, toAvatarId: m.toAvatarId, conversationId: m.toAvatarId ? undefined : m.conversationId,
                            content, clientTimestamp: m.createdAt
                        }));
                        this.advance(m, 'sent');
                        if (accepted?.receivedAt)
                            m.serverReceivedAt = accepted.receivedAt;
                        this.lastError = undefined;
                    }
                    catch (e) {
                        const err = e;
                        if (err instanceof api_1.MessagingApiError && err.auth) {
                            // An expired session is not a rejection: keep the message queued for when the avatar signs in again.
                            m.state = 'queued';
                            this.lastError = err.message;
                            this.emit();
                            break;
                        }
                        if (err instanceof api_1.MessagingApiError && err.network) {
                            m.state = 'queued';
                            this.setConnection('offline');
                            break;
                        }
                        m.state = 'failed';
                        this.lastError = err.message;
                    }
                    this.emit();
                    await this.persist();
                }
                this.emit();
                await this.persist();
            }
            finally {
                this.flushing = null;
            }
        })();
        return this.flushing;
    }
    // ---- receiving / sync ------------------------------------------------------
    /** Pulls everything after the stored cursor, merges it idempotently, then sends pending outbox and receipts. */
    async syncNow() {
        try {
            if (this.encryptionMode !== 'off')
                await this.deviceIdentity();
            for (;;) {
                const page = await this.withAuth(() => this.api.sync(this.cursor, 200));
                for (const sm of page.messages)
                    this.mergeServerMessage(await this.unseal(sm));
                if (page.nextCursor)
                    this.cursor = page.nextCursor;
                if (!page.hasMore)
                    break;
            }
            await this.mergeServerConversations();
            this.lastError = undefined;
            if (this.connection === 'offline' && !this.socket)
                this.setConnection('online');
        }
        catch (e) {
            if (e instanceof api_1.MessagingApiError && e.network)
                this.setConnection('offline');
            else
                this.lastError = e.message;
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
        }
        catch (e) {
            if (!(e instanceof api_1.MessagingApiError) || !e.auth)
                throw e;
            // Calls made together fail together: one refresh serves them all, including those that fail after it.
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
                    if ((await this.options.onAuthRequired?.()) !== true)
                        return false;
                    this.signIn++;
                    return true;
                }
                catch {
                    return false;
                }
            })().finally(() => { this.refreshing = null; });
        }
        return this.refreshing;
    }
    async mergeServerConversations() {
        const list = await this.withAuth(() => this.api.conversations());
        for (const sc of list) {
            const id = sc.isGroup ? sc.conversationId : this.directKey(sc.otherAvatarId);
            const existing = this.conversations.get(id);
            this.conversations.set(id, {
                id, isGroup: !!sc.isGroup, title: sc.title, otherAvatarId: sc.otherAvatarId || undefined,
                participantIds: sc.participantIds, unreadCount: sc.unreadCount, lastActivity: sc.lastActivity,
                lastMessage: this.byConversation.get(id)?.slice(-1)[0] ?? existing?.lastMessage
            });
        }
    }
    mergeServerMessage(sm) {
        const isGroup = sm.messageType === 1 || sm.messageType === 'Group';
        const own = sm.fromAvatarId === this.avatarId;
        const other = own ? sm.toAvatarId : sm.fromAvatarId;
        const conversationId = isGroup ? sm.conversationId : this.directKey(other);
        const server = decodeDeliveryState(sm.deliveryState, !!sm.isRead);
        const state = own
            ? (server === 'read' ? 'read' : server === 'delivered' ? 'delivered' : 'sent')
            : (server === 'read' || (sm.readBy ?? []).includes(this.avatarId) ? 'read' : 'received');
        const message = {
            id: sm.id, conversationId, fromAvatarId: sm.fromAvatarId,
            toAvatarId: isGroup ? undefined : sm.toAvatarId,
            content: sm.content, createdAt: sm.clientTimestamp || sm.timestamp || sm.receivedAt || new Date(this.now).toISOString(),
            serverReceivedAt: sm.receivedAt, state, isOwn: own, readBy: sm.readBy
        };
        const merged = this.upsert(message);
        if (!own && merged.state === 'received')
            this.pendingDelivered.add(merged.id);
        this.refreshConversation(conversationId);
        return merged;
    }
    // ---- end-to-end encryption -------------------------------------------------
    get encryptionMode() { return this.options.encryption ?? 'off'; }
    /** True when this controller encrypts content, so device keys (and safety numbers) matter. */
    get encryptionEnabled() { return this.encryptionMode !== 'off'; }
    verifiedKey(otherAvatarId) { return `oasis.messaging.${this.avatarId}.verified.${otherAvatarId}`; }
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
            const fingerprint = await (0, crypto_1.deviceKeyFingerprint)(key.publicKey);
            const ok = verified[key.deviceId.toLowerCase()] === fingerprint;
            devices.push({
                deviceId: key.deviceId, fingerprint, safetyNumber: await (0, crypto_1.safetyNumber)(identity.publicKey, key.publicKey),
                verified: ok, changed: hasVerified && !ok
            });
        }
        return { avatarId: otherAvatarId, myDeviceId: identity.deviceId, myFingerprint: await (0, crypto_1.deviceKeyFingerprint)(identity.publicKey), devices };
    }
    /** The signed-in avatar's published devices, with fingerprints; `isThisDevice` marks the one running this app. */
    async getMyDevices() {
        const identity = await this.deviceIdentity();
        const keys = await this.withAuth(() => this.api.deviceKeys(this.avatarId));
        const devices = [];
        for (const key of keys)
            devices.push({
                deviceId: key.deviceId, fingerprint: await (0, crypto_1.deviceKeyFingerprint)(key.publicKey), createdDate: key.createdDate,
                isThisDevice: key.deviceId.toLowerCase() === identity.deviceId.toLowerCase()
            });
        return devices;
    }
    /** Revokes another of this avatar's devices; new messages are no longer encrypted for it. */
    async revokeDevice(deviceId) {
        const identity = await this.deviceIdentity();
        if (deviceId.toLowerCase() === identity.deviceId.toLowerCase())
            throw new Error('This device cannot revoke its own key.');
        await this.withAuth(() => this.api.revokeDeviceKey(deviceId));
    }
    /** Records the devices in `report` as checked. Call only after the two people compared the numbers. */
    async markSafetyNumbersVerified(report) {
        const verified = {};
        for (const d of report.devices)
            verified[d.deviceId.toLowerCase()] = d.fingerprint;
        await this.storage.set(this.verifiedKey(report.avatarId), JSON.stringify(verified));
    }
    /** Forgets the checks for this avatar (for example after they reset a device). */
    async clearSafetyNumberVerification(otherAvatarId) {
        await this.storage.set(this.verifiedKey(otherAvatarId), JSON.stringify({}));
    }
    /** This device's key pair: created once, kept with the local history, public half published to WEB4. */
    deviceIdentity() {
        if (this.identity)
            return this.identity;
        this.identity = (async () => {
            const storageKey = `oasis.messaging.${this.avatarId}.device`;
            // Tabs opened together share this storage: one creates the key while the others wait, then read it.
            const identity = await exclusively(storageKey, async () => {
                const stored = await this.storage.get(storageKey);
                if (stored)
                    return JSON.parse(stored);
                const created = await (0, crypto_1.generateDeviceIdentity)((0, ids_1.newId)());
                await this.storage.set(storageKey, JSON.stringify(created));
                return created;
            });
            // Publishing is idempotent for the same device and key.
            await this.withAuth(() => this.api.publishDeviceKey(identity.deviceId, identity.publicKey));
            return identity;
        })();
        this.identity.catch(() => { this.identity = null; });
        return this.identity;
    }
    /** The content to put on the wire. Local history keeps the plain text. */
    async seal(m) {
        if (this.encryptionMode === 'off')
            return m.content;
        const others = m.toAvatarId
            ? [m.toAvatarId]
            : (this.conversations.get(m.conversationId)?.participantIds ?? []).filter(id => id !== this.avatarId);
        const identity = await this.deviceIdentity();
        const recipients = [];
        let missing = !others.length;
        // Together, not one after another: a group send waits for the slowest lookup, not the sum of them.
        for (const keys of await Promise.all(others.map(avatar => this.withAuth(() => this.api.deviceKeys(avatar))))) {
            if (!keys.length)
                missing = true;
            recipients.push(...keys);
        }
        if (missing) {
            if (this.encryptionMode === 'required') {
                throw new api_1.MessagingApiError('Not sent: the recipient has not set up encrypted messaging yet.', { network: false });
            }
            return m.content;
        }
        // Include the sender's devices so their own history can be read elsewhere.
        for (const key of await this.withAuth(() => this.api.deviceKeys(this.avatarId)))
            recipients.push(key);
        if (!recipients.some(r => r.deviceId.toLowerCase() === identity.deviceId.toLowerCase()))
            recipients.push(identity);
        return (0, crypto_1.encryptContent)(m.content, { messageId: m.id, fromAvatarId: this.avatarId }, identity.deviceId, recipients);
    }
    async unseal(sm) {
        if (!(0, crypto_1.isEncrypted)(sm.content))
            return sm;
        try {
            const identity = await this.deviceIdentity();
            return { ...sm, content: await (0, crypto_1.decryptContent)(sm.content, { messageId: sm.id, fromAvatarId: sm.fromAvatarId }, identity) };
        }
        catch {
            return { ...sm, content: '\u{1F512} Encrypted message that this device cannot read.' };
        }
    }
    // ---- receipts ---------------------------------------------------------------
    /** Marks everything unread in the conversation as read (locally now, on the server when reachable). */
    async markConversationRead(conversationId) {
        const unread = (this.byConversation.get(conversationId) ?? []).filter(m => !m.isOwn && m.state !== 'read');
        if (!unread.length)
            return;
        for (const m of unread) {
            m.state = 'read';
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
                ids.forEach(id => this.pendingDelivered.delete(id));
            }
            if (this.pendingRead.size) {
                const ids = Array.from(this.pendingRead);
                await this.withAuth(() => this.api.markRead(ids));
                ids.forEach(id => this.pendingRead.delete(id));
            }
        }
        catch (e) {
            if (e instanceof api_1.MessagingApiError && e.network)
                this.setConnection('offline');
            else
                this.lastError = e.message;
        }
        await this.persist();
    }
    // ---- groups ------------------------------------------------------------------
    async createGroup(title, participantIds) {
        const group = await this.api.createGroup(title, participantIds);
        const convo = {
            id: group.id, isGroup: true, title: group.title, participantIds: group.participantIds,
            unreadCount: 0, lastActivity: group.createdAt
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
        if (!this.socket || this.socket.readyState !== 1)
            return;
        if (t - (this.lastTypingSent.get(key) ?? 0) < TYPING_SEND_INTERVAL_MS)
            return;
        this.lastTypingSent.set(key, t);
        this.socket.send(JSON.stringify({ type: 'typing', ...target }));
    }
    // ---- realtime ----------------------------------------------------------------
    async connectRealtime() {
        if (this.stopped || this.paused || this.socket)
            return;
        this.setConnection('connecting');
        let ticket;
        try {
            ticket = await this.withAuth(() => this.api.realtimeTicket());
        }
        catch (e) {
            // A signed-out session stays signed out however often it asks; onNetworkRestored tries again.
            if (!(e instanceof api_1.MessagingApiError && e.auth))
                this.scheduleReconnect();
            else
                this.setConnection('offline');
            return;
        }
        if (this.stopped)
            return;
        const factory = this.options.socketFactory ?? (url => new globalThis.WebSocket(url));
        const wsBase = this.api.origin.replace(/^http/i, 'ws');
        const socket = factory(`${wsBase}/ws/messaging?ticket=${encodeURIComponent(ticket)}`);
        this.socket = socket;
        socket.onopen = () => {
            this.reconnectAttempt = 0;
            this.setConnection('online');
            // Anything missed while disconnected comes from the durable cursor; a sync that has just finished covers it.
            if (this.now - this.syncedAt > 5000)
                void this.syncNow();
        };
        socket.onmessage = ev => this.onRealtime(ev.data);
        socket.onerror = () => { };
        socket.onclose = () => {
            if (this.socket === socket)
                this.socket = null;
            // Whatever arrives while the socket is down was missed, however recent the last sync.
            this.syncedAt = -Infinity;
            if (this.stopped)
                return;
            this.setConnection('offline');
            this.scheduleReconnect();
        };
    }
    scheduleReconnect() {
        if (this.stopped || this.paused || this.reconnectHandle !== null)
            return;
        const min = this.options.reconnectMinMs ?? 1000;
        const max = this.options.reconnectMaxMs ?? 30000;
        const delay = Math.min(max, min * 2 ** this.reconnectAttempt++);
        this.reconnectHandle = this.timers.setTimeout(() => {
            this.reconnectHandle = null;
            void this.connectRealtime();
        }, delay);
    }
    onRealtime(raw) {
        let ev;
        try {
            ev = JSON.parse(typeof raw === 'string' ? raw : String(raw));
        }
        catch {
            return;
        }
        if (ev.type === 'message') {
            const merge = (sm) => {
                const m = this.mergeServerMessage(sm);
                this.emit();
                if (!m.isOwn)
                    void this.persist().then(() => this.flushReceipts());
                else
                    void this.persist();
            };
            if ((0, crypto_1.isEncrypted)(ev.message.content))
                void this.unseal(ev.message).then(merge);
            else
                merge(ev.message);
        }
        else if (ev.type === 'receipt') {
            const m = this.messageIndex.get(ev.messageId);
            if (m && m.isOwn) {
                const next = ev.state.toLowerCase() === 'read' ? 'read' : 'delivered';
                this.advance(m, next);
                if (m.conversationId && this.byConversation.has(m.conversationId))
                    this.refreshConversation(m.conversationId);
                this.emit();
                void this.persist();
            }
        }
        else if (ev.type === 'typing') {
            const key = ev.conversationId;
            const convo = this.findConversationForServerId(key, ev.fromAvatarId);
            const map = this.typing.get(convo) ?? new Map();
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
    directKey(otherAvatarId) { return `direct:${otherAvatarId}`; }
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
            if (incoming.readBy)
                existing.readBy = incoming.readBy;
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
        if (m.state === 'failed' && next !== 'failed') {
            m.state = next;
            return;
        }
        if (next !== 'failed' && RANK[next] > RANK[m.state])
            m.state = next;
    }
    refreshConversation(id) {
        const list = this.byConversation.get(id) ?? [];
        const last = list[list.length - 1];
        const existing = this.conversations.get(id);
        const isGroup = existing?.isGroup ?? !id.startsWith('direct:');
        const other = existing?.otherAvatarId ?? (isGroup ? undefined : id.slice('direct:'.length));
        this.conversations.set(id, {
            id, isGroup, title: existing?.title, otherAvatarId: other, participantIds: existing?.participantIds,
            lastMessage: last ?? existing?.lastMessage,
            unreadCount: list.filter(m => !m.isOwn && m.state !== 'read').length,
            lastActivity: last?.serverReceivedAt ?? last?.createdAt ?? existing?.lastActivity ?? new Date(this.now).toISOString()
        });
    }
    async load() {
        let raw = null;
        let records = [];
        try {
            raw = await this.storage.get(this.storageKey);
            if (raw && (0, storage_1.keepsRecords)(this.storage))
                records = await this.storage.loadRecords(this.storageKey);
        }
        catch (e) {
            this.loaded = false;
            this.warnNotSaved(e);
            return;
        }
        this.loaded = true;
        if (!raw)
            return;
        let data;
        try {
            data = JSON.parse(raw);
        }
        catch {
            return;
        }
        if (data.v !== 1)
            return;
        // A later read than the first one may find newer copies already here from the server; those stay.
        this.cursor = this.cursor ?? data.cursor;
        const unknown = (m) => !this.messageIndex.has(m.id);
        data.messages.filter(unknown).forEach(m => this.upsert(m));
        for (const record of records) {
            const message = JSON.parse(record);
            this.savedRecords.set(message.id, record);
            if (unknown(message))
                this.upsert(message);
        }
        data.conversations.filter(c => !this.conversations.has(c.id)).forEach(c => this.conversations.set(c.id, c));
        data.pendingDelivered.forEach(id => this.pendingDelivered.add(id));
        data.pendingRead.forEach(id => this.pendingRead.add(id));
        // A message that was mid-send when the app closed is retried; the server dedupes by id.
        this.messageIndex.forEach(m => { if (m.isOwn && m.state === 'sending')
            m.state = 'queued'; });
    }
    /** The newest messages across all conversations, plus everything not yet sent, so browser storage never fills. */
    savedMessages() {
        const all = Array.from(this.messageIndex.values());
        const limit = (0, storage_1.keepsRecords)(this.storage) ? exports.SAVED_RECORDS : exports.SAVED_MESSAGES;
        if (all.length <= limit)
            return all;
        const unsent = (m) => m.isOwn && (m.state === 'queued' || m.state === 'sending' || m.state === 'failed');
        const newest = new Set(all.slice().sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, limit));
        return all.filter(m => unsent(m) || newest.has(m));
    }
    warnNotSaved(e) {
        this.storageWarning = `Messages could not be saved on this device: ${e?.message ?? e}`;
        this.lastError = this.storageWarning;
        this.emit();
    }
    persist() {
        this.persistChain = this.persistChain.then(async () => {
            if (!this.loaded)
                await this.load();
            if (!this.loaded)
                return;
            const storage = this.storage;
            const saved = this.savedMessages();
            const records = (0, storage_1.keepsRecords)(storage) ? new Map(saved.map(m => [m.id, JSON.stringify(m)])) : null;
            const snapshot = {
                v: 1, cursor: this.cursor,
                messages: records ? [] : saved,
                conversations: Array.from(this.conversations.values()),
                pendingDelivered: Array.from(this.pendingDelivered),
                pendingRead: Array.from(this.pendingRead)
            };
            // Messages first: the sync position is saved only once what it covers is.
            if (records && (0, storage_1.keepsRecords)(storage)) {
                const put = Array.from(records).filter(([id, value]) => this.savedRecords.get(id) !== value).map(([id, value]) => ({ id, value }));
                const remove = Array.from(this.savedRecords.keys()).filter(id => !records.has(id));
                if (put.length || remove.length)
                    await storage.writeRecords(this.storageKey, put, remove);
                for (const record of put)
                    this.savedRecords.set(record.id, record.value);
                for (const id of remove)
                    this.savedRecords.delete(id);
            }
            await storage.set(this.storageKey, JSON.stringify(snapshot));
            // The old plain text copy of the history is no longer needed and would keep localStorage full.
            if ((0, storage_1.keepsRecords)(storage))
                await storage.forgetEarlier?.(this.storageKey);
            if (this.storageWarning) {
                this.storageWarning = undefined;
                this.emit();
            }
        }).catch(e => this.warnNotSaved(e));
        return this.persistChain;
    }
}
exports.MessagingController = MessagingController;
/** True when this browser is subscribed to push notifications. */
async function browserPushEnabled() {
    try {
        const registration = await globalThis.navigator?.serviceWorker?.getRegistration();
        return !!(await registration?.pushManager?.getSubscription());
    }
    catch {
        return false;
    }
}
function decodeDeliveryState(value, isRead) {
    if (isRead)
        return 'read';
    if (value === 2 || value === 'Read')
        return 'read';
    if (value === 1 || value === 'Delivered')
        return 'delivered';
    return 'sent';
}
