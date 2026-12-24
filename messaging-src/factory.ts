import { MessagingApi } from './api';
import { MessagingController, type SocketFactory } from './controller';
import { defaultStorage, type MessagingStorage } from './storage';

/** What every UI kit needs from the host app to talk to OASIS. */
export interface MessagingConnection {
  /** e.g. https://api.oasisweb4.com */
  baseUrl: string;
  /** The signed-in avatar (HerzID, OASIS SSO, ...). */
  avatarId: string;
  /** Returns the avatar's current JWT. */
  getToken: () => string | null | Promise<string | null>;
  storage?: MessagingStorage;
  /** Custom fetch (SSR, tests). Defaults to the global fetch. */
  fetch?: typeof fetch;
  socketFactory?: SocketFactory;
  realtime?: boolean;
  /** Refresh an expired JWT; return true to retry. See MessagingControllerOptions.onAuthRequired. */
  onAuthRequired?: () => Promise<boolean | void> | boolean | void;
  /** See MessagingControllerOptions.encryption. */
  encryption?: 'off' | 'whenAvailable' | 'required';
}

/** Builds a controller with browser storage and online/offline wiring. Call `start()`, and `dispose()` on teardown. */
export function createMessagingController(connection: MessagingConnection): MessagingController & { dispose(): void } {
  const controller = new MessagingController({
    api: new MessagingApi({ baseUrl: connection.baseUrl, getToken: connection.getToken, fetch: connection.fetch }),
    avatarId: connection.avatarId,
    storage: connection.storage ?? defaultStorage(),
    socketFactory: connection.socketFactory,
    realtime: connection.realtime,
    onAuthRequired: connection.onAuthRequired,
    encryption: connection.encryption
  }) as MessagingController & { dispose(): void };
  const unwatch = controller.watchNetwork();
  const unwatchHidden = controller.watchVisibility();
  controller.dispose = () => { unwatch(); unwatchHidden(); controller.stop(); };
  return controller;
}
