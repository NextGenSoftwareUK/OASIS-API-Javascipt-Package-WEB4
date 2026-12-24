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
 * IndexedDB-backed storage. Values written by earlier versions to localStorage are still read, so history,
 * the outbox and this device's key carry over.
 */
export class IndexedDbStorage implements RecordMessagingStorage {
  private database: Promise<any> | null = null;
  constructor(
    private readonly factory: any = (globalThis as any).indexedDB,
    private readonly keyRange: any = (globalThis as any).IDBKeyRange,
    private readonly earlier: MessagingStorage = new BrowserStorage(),
    private readonly name = 'oasis-messaging') { }

  private open(): Promise<any> {
    if (!this.database) {
      const request = this.factory.open(this.name, 1);
      request.onupgradeneeded = () => {
        request.result.createObjectStore('values');
        request.result.createObjectStore('records');
      };
      this.database = done<any>(request);
      this.database.catch(() => { this.database = null; });
    }
    return this.database;
  }

  private async write(store: string, work: (s: any) => void): Promise<void> {
    const transaction = (await this.open()).transaction(store, 'readwrite');
    await new Promise<void>((resolve, reject) => {
      transaction.oncomplete = () => resolve();
      transaction.onerror = transaction.onabort = () => reject(transaction.error);
      work(transaction.objectStore(store));
    });
  }

  private async read<T>(store: string, request: (s: any) => any): Promise<T> {
    return done<T>(request((await this.open()).transaction(store, 'readonly').objectStore(store)));
  }

  async get(key: string) {
    const value = await this.read<string | undefined>('values', s => s.get(key));
    return value ?? this.earlier.get(key);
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
