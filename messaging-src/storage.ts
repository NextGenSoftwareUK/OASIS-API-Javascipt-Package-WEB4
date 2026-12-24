/** Pluggable persistence so the outbox survives reloads. Implement for IndexedDB, AsyncStorage, SQLite, etc. */
export interface MessagingStorage {
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<void>;
  remove(key: string): Promise<void>;
}

export class MemoryStorage implements MessagingStorage {
  private readonly data = new Map<string, string>();
  async get(key: string) { return this.data.has(key) ? (this.data.get(key) as string) : null; }
  async set(key: string, value: string) { this.data.set(key, value); }
  async remove(key: string) { this.data.delete(key); }
}

/** localStorage-backed storage. Falls back to memory when storage is blocked (private mode, SSR). */
export class BrowserStorage implements MessagingStorage {
  private readonly fallback = new MemoryStorage();
  private usable(): Storage | null {
    try {
      const s = (globalThis as any).localStorage as Storage | undefined;
      if (!s) return null;
      s.setItem('__oasis_probe__', '1');
      s.removeItem('__oasis_probe__');
      return s;
    } catch {
      return null;
    }
  }
  async get(key: string) { const s = this.usable(); return s ? s.getItem(key) : this.fallback.get(key); }
  async set(key: string, value: string) { const s = this.usable(); if (s) s.setItem(key, value); else await this.fallback.set(key, value); }
  async remove(key: string) { const s = this.usable(); if (s) s.removeItem(key); else await this.fallback.remove(key); }
}

/** Storage that also keeps records one at a time, so saving one message does not rewrite the history. */
export interface RecordMessagingStorage extends MessagingStorage {
  /** Drops the copy an earlier version of the storage still holds, once the value is safely kept here. */
  forgetEarlier?(key: string): Promise<void>;
  loadRecords(scope: string): Promise<string[]>;
  writeRecords(scope: string, put: { id: string; value: string }[], remove: string[]): Promise<void>;
}

export function keepsRecords(storage: MessagingStorage): storage is RecordMessagingStorage {
  return typeof (storage as RecordMessagingStorage).writeRecords === 'function';
}

const done = <T>(request: any) => new Promise<T>((resolve, reject) => {
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});

/**
 * What earlier versions left in localStorage. Read without testing that it can be written: a full localStorage must
 * still give up what it holds, or a second device key would be made.
 */
export const earlierValues: MessagingStorage = {
  async get(key: string) { const s = (globalThis as any).localStorage as Storage | undefined; return s ? s.getItem(key) : null; },
  async set(key: string, value: string) { (globalThis as any).localStorage.setItem(key, value); },
  async remove(key: string) { (globalThis as any).localStorage?.removeItem(key); }
};

/**
 * IndexedDB-backed storage. Values written by earlier versions to localStorage are still read, so history,
 * the outbox and this device's key carry over.
 */
export class IndexedDbStorage implements RecordMessagingStorage {
  private database: Promise<any> | null = null;
  constructor(
    private readonly factory: any = (globalThis as any).indexedDB,
    private readonly keyRange: any = (globalThis as any).IDBKeyRange,
    private readonly earlier: MessagingStorage = earlierValues,
    private readonly name = 'oasis-messaging') { }

  private open(): Promise<any> {
    if (!this.database) {
      const request = this.factory.open(this.name, 1);
      request.onupgradeneeded = () => {
        request.result.createObjectStore('values');
        request.result.createObjectStore('records');
      };
      const opening = done<any>(request).then(database => {
        // The browser may close the connection; the next use opens another.
        database.onclose = () => { if (this.database === opening) this.database = null; };
        return database;
      });
      this.database = opening;
      opening.catch(() => { this.database = null; });
    }
    return this.database!;
  }

  private async transaction(store: string, mode: 'readonly' | 'readwrite'): Promise<any> {
    const database = await this.open();
    try { return database.transaction(store, mode); }
    catch (e) {
      if ((e as Error)?.name !== 'InvalidStateError') throw e;
      this.database = null;
      return (await this.open()).transaction(store, mode);
    }
  }

  private async write(store: string, work: (s: any) => void): Promise<void> {
    const transaction = await this.transaction(store, 'readwrite');
    await new Promise<void>((resolve, reject) => {
      transaction.oncomplete = () => resolve();
      transaction.onerror = transaction.onabort = () => reject(transaction.error);
      work(transaction.objectStore(store));
    });
  }

  private async read<T>(store: string, request: (s: any) => any): Promise<T> {
    return done<T>(request((await this.transaction(store, 'readonly')).objectStore(store)));
  }

  async get(key: string) {
    const value = await this.read<string | undefined>('values', s => s.get(key));
    if (value !== undefined) return value;
    const old = await this.earlier.get(key);
    // Copied across so it no longer depends on the old storage. If the copy fails, the old value still answers.
    if (old !== null) await this.set(key, old).catch(() => { });
    return old;
  }

  async forgetEarlier(key: string) {
    // Only once it is certainly held here.
    if (await this.read<string | undefined>('values', s => s.get(key)) !== undefined) await this.earlier.remove(key);
  }

  async set(key: string, value: string) { await this.write('values', s => s.put(value, key)); }

  async remove(key: string) {
    await this.write('values', s => s.delete(key));
    await this.earlier.remove(key);
  }

  loadRecords(scope: string): Promise<string[]> {
    return this.read<string[]>('records', s => s.getAll(this.keyRange.bound([scope], [scope, []])));
  }

  async writeRecords(scope: string, put: { id: string; value: string }[], remove: string[]) {
    await this.write('records', s => {
      for (const record of put) s.put(record.value, [scope, record.id]);
      for (const id of remove) s.delete([scope, id]);
    });
  }
}

/** The best storage this browser offers. */
export function defaultStorage(): MessagingStorage {
  return (globalThis as any).indexedDB ? new IndexedDbStorage() : new BrowserStorage();
}
