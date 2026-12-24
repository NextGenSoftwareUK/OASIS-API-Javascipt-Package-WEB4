import { createMessagingController, type MessagingConnection } from './factory';

/** Structural view of an `OASISClient` from the main package (avoids a hard dependency on it). */
interface OASISClientLike {
  http: { baseUrl: string; _customFetch?: typeof fetch | null; renew?(expired: string): Promise<boolean> };
  tokenStore: { getToken(): string | null; getSession?(): ({ avatarId?: string } & Record<string, unknown>) | null };
}

/**
 * Builds a messaging controller from an existing `OASISClient`, reusing its base URL and signed-in session:
 *
 *   const oasis = new OASISClient({ baseUrl });
 *   await oasis.auth.login({ username, password });
 *   const chat = messagingFromClient(oasis, oasis.auth.getSession().avatarId);
 *   await chat.start();
 *
 * The chat only ever uses a session of its own avatar: if another tab signs in as someone else, it stops sending.
 * An expired JWT is renewed by the client's own shared renewal, so the single-use refresh token is spent once.
 */
export function messagingFromClient(
  client: OASISClientLike, avatarId: string, extras: Partial<Omit<MessagingConnection, 'baseUrl' | 'avatarId' | 'getToken'>> = {}
) {
  const ownToken = () => {
    const owner = client.tokenStore.getSession?.()?.avatarId;
    return owner && owner.toLowerCase() !== avatarId.toLowerCase() ? null : client.tokenStore.getToken();
  };
  return createMessagingController({
    ...extras,
    baseUrl: client.http.baseUrl,
    fetch: extras.fetch ?? client.http._customFetch ?? undefined,
    avatarId,
    getToken: ownToken,
    onAuthRequired: extras.onAuthRequired ?? (async () => {
      const expired = ownToken();
      return !!expired && !!client.http.renew && client.http.renew(expired);
    })
  });
}
