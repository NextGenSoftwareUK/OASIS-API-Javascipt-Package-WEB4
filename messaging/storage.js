"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.IndexedDbStorage = exports.earlierValues = exports.BrowserStorage = exports.MemoryStorage = void 0;
exports.keepsRecords = keepsRecords;
exports.defaultStorage = defaultStorage;
class MemoryStorage {
    constructor() {
        this.data = new Map();
    }
    async get(key) { return this.data.has(key) ? this.data.get(key) : null; }
    async set(key, value) { this.data.set(key, value); }
    async remove(key) { this.data.delete(key); }
}
exports.MemoryStorage = MemoryStorage;
/** localStorage-backed storage. Falls back to memory when storage is blocked (private mode, SSR). */
class BrowserStorage {
    constructor() {
        this.fallback = new MemoryStorage();
    }
    usable() {
        try {
            const s = globalThis.localStorage;
            if (!s)
                return null;
            s.setItem('__oasis_probe__', '1');
            s.removeItem('__oasis_probe__');
            return s;
        }
        catch {
            return null;
        }
    }
    async get(key) { const s = this.usable(); return s ? s.getItem(key) : this.fallback.get(key); }
    async set(key, value) { const s = this.usable(); if (s)
        s.setItem(key, value);
    else
        await this.fallback.set(key, value); }
    async remove(key) { const s = this.usable(); if (s)
        s.removeItem(key);
    else
        await this.fallback.remove(key); }
}
exports.BrowserStorage = BrowserStorage;
function keepsRecords(storage) {
    return typeof storage.writeRecords === 'function';
}
const done = (request) => new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
});
/**
 * What earlier versions left in localStorage. Read without testing that it can be written: a full localStorage must
 * still give up what it holds, or a second device key would be made.
 */
exports.earlierValues = {
    async get(key) { const s = globalThis.localStorage; return s ? s.getItem(key) : null; },
    async set(key, value) { globalThis.localStorage.setItem(key, value); },
    async remove(key) { globalThis.localStorage?.removeItem(key); }
};
/**
 * IndexedDB-backed storage. Values written by earlier versions to localStorage are still read, so history,
 * the outbox and this device's key carry over.
 */
class IndexedDbStorage {
    constructor(factory = globalThis.indexedDB, keyRange = globalThis.IDBKeyRange, earlier = exports.earlierValues, name = 'oasis-messaging') {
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
                request.result.createObjectStore('values');
                request.result.createObjectStore('records');
            };
            const opening = done(request).then(database => {
                // The browser may close the connection; the next use opens another.
                database.onclose = () => { if (this.database === opening)
                    this.database = null; };
                return database;
            });
            this.database = opening;
            opening.catch(() => { this.database = null; });
        }
        return this.database;
    }
    async transaction(store, mode) {
        const database = await this.open();
        try {
            return database.transaction(store, mode);
        }
        catch (e) {
            if (e?.name !== 'InvalidStateError')
                throw e;
            this.database = null;
            return (await this.open()).transaction(store, mode);
        }
    }
    async write(store, work) {
        const transaction = await this.transaction(store, 'readwrite');
        await new Promise((resolve, reject) => {
            transaction.oncomplete = () => resolve();
            transaction.onerror = transaction.onabort = () => reject(transaction.error);
            work(transaction.objectStore(store));
        });
    }
    async read(store, request) {
        return done(request((await this.transaction(store, 'readonly')).objectStore(store)));
    }
    async get(key) {
        const value = await this.read('values', s => s.get(key));
        if (value !== undefined)
            return value;
        const old = await this.earlier.get(key);
        // Copied across so it no longer depends on the old storage. If the copy fails, the old value still answers.
        if (old !== null)
            await this.set(key, old).catch(() => { });
        return old;
    }
    async forgetEarlier(key) {
        // Only once it is certainly held here.
        if (await this.read('values', s => s.get(key)) !== undefined)
            await this.earlier.remove(key);
    }
    async set(key, value) { await this.write('values', s => s.put(value, key)); }
    async remove(key) {
        await this.write('values', s => s.delete(key));
        await this.earlier.remove(key);
    }
    loadRecords(scope) {
        return this.read('records', s => s.getAll(this.keyRange.bound([scope], [scope, []])));
    }
    async writeRecords(scope, put, remove) {
        await this.write('records', s => {
            for (const record of put)
                s.put(record.value, [scope, record.id]);
            for (const id of remove)
                s.delete([scope, id]);
        });
    }
}
exports.IndexedDbStorage = IndexedDbStorage;
/** The best storage this browser offers. */
function defaultStorage() {
    return globalThis.indexedDB ? new IndexedDbStorage() : new BrowserStorage();
}
