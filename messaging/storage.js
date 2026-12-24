"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.IndexedDbStorage = exports.BrowserStorage = exports.MemoryStorage = void 0;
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
 * IndexedDB-backed storage. Values written by earlier versions to localStorage are still read, so history,
 * the outbox and this device's key carry over.
 */
class IndexedDbStorage {
    constructor(factory = globalThis.indexedDB, keyRange = globalThis.IDBKeyRange, earlier = new BrowserStorage(), name = 'oasis-messaging') {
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
            this.database = done(request);
            this.database.catch(() => { this.database = null; });
        }
        return this.database;
    }
    async write(store, work) {
        const transaction = (await this.open()).transaction(store, 'readwrite');
        await new Promise((resolve, reject) => {
            transaction.oncomplete = () => resolve();
            transaction.onerror = transaction.onabort = () => reject(transaction.error);
            work(transaction.objectStore(store));
        });
    }
    async read(store, request) {
        return done(request((await this.open()).transaction(store, 'readonly').objectStore(store)));
    }
    async get(key) {
        const value = await this.read('values', s => s.get(key));
        return value ?? this.earlier.get(key);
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
