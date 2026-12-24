/** Pluggable persistence so the outbox survives reloads. Implement for IndexedDB, AsyncStorage, SQLite, etc. */
export interface MessagingStorage {
    get(key: string): Promise<string | null>;
    set(key: string, value: string): Promise<void>;
    remove(key: string): Promise<void>;
}
export declare class MemoryStorage implements MessagingStorage {
    private readonly data;
    get(key: string): Promise<string | null>;
    set(key: string, value: string): Promise<void>;
    remove(key: string): Promise<void>;
}
/** localStorage-backed storage. Falls back to memory when storage is blocked (private mode, SSR). */
export declare class BrowserStorage implements MessagingStorage {
    private readonly fallback;
    private usable;
    get(key: string): Promise<string | null>;
    set(key: string, value: string): Promise<void>;
    remove(key: string): Promise<void>;
}
/** Storage that also keeps records one at a time, so saving one message does not rewrite the history. */
export interface RecordMessagingStorage extends MessagingStorage {
    /** Drops the copy an earlier version of the storage still holds, once the value is safely kept here. */
    forgetEarlier?(key: string): Promise<void>;
    loadRecords(scope: string): Promise<string[]>;
    writeRecords(scope: string, put: {
        id: string;
        value: string;
    }[], remove: string[]): Promise<void>;
}
export declare function keepsRecords(storage: MessagingStorage): storage is RecordMessagingStorage;
/**
 * What earlier versions left in localStorage. Read without testing that it can be written: a full localStorage must
 * still give up what it holds, or a second device key would be made.
 */
export declare const earlierValues: MessagingStorage;
/**
 * IndexedDB-backed storage. Values written by earlier versions to localStorage are still read, so history,
 * the outbox and this device's key carry over.
 */
export declare class IndexedDbStorage implements RecordMessagingStorage {
    private readonly factory;
    private readonly keyRange;
    private readonly earlier;
    private readonly name;
    private database;
    constructor(factory?: any, keyRange?: any, earlier?: MessagingStorage, name?: string);
    private open;
    private transaction;
    private write;
    private read;
    get(key: string): Promise<string | null>;
    forgetEarlier(key: string): Promise<void>;
    set(key: string, value: string): Promise<void>;
    remove(key: string): Promise<void>;
    loadRecords(scope: string): Promise<string[]>;
    writeRecords(scope: string, put: {
        id: string;
        value: string;
    }[], remove: string[]): Promise<void>;
}
/** The best storage this browser offers. */
export declare function defaultStorage(): MessagingStorage;
