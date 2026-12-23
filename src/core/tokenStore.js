'use strict';

const hasLocalStorage = typeof globalThis.localStorage !== 'undefined';
const STORAGE_KEY = 'oasis_session';

/**
 * Holds the current JWT/avatar session for the SDK.
 * In the browser it persists to localStorage by default; in Node (or when
 * persistence is disabled) it simply lives in memory for the lifetime of
 * the client instance. Callers can always set/get/clear explicitly.
 */
class TokenStore {
  constructor({ persist = hasLocalStorage } = {}) {
    this.persist = persist;
    this._session = null;
    this._stored = false;
  }

  /** Read from storage every time, so a login, renewal or logout in any client is seen by all of them. */
  getSession() {
    if (this.persist) {
      try {
        const raw = globalThis.localStorage.getItem(STORAGE_KEY);
        if (raw) return JSON.parse(raw);
        if (this._stored) return null;
      } catch {
        // Storage unavailable or unreadable: use the in-memory session.
      }
    }
    return this._session;
  }

  getToken() {
    const session = this.getSession();
    return session?.jwtToken || session?.token || null;
  }

  setSession(session) {
    this._session = session || null;
    if (this.persist) {
      try {
        if (session) globalThis.localStorage.setItem(STORAGE_KEY, JSON.stringify(session));
        else globalThis.localStorage.removeItem(STORAGE_KEY);
        this._stored = true;
      } catch {
        // Storage unavailable (e.g. private browsing) - in-memory session still works.
      }
    }
  }

  clear() {
    this.setSession(null);
  }
}

module.exports = { TokenStore };
