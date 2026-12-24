"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.messagingFromClient = messagingFromClient;
const factory_1 = require("./factory");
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
function messagingFromClient(client, avatarId, extras = {}) {
    const ownToken = () => {
        const owner = client.tokenStore.getSession?.()?.avatarId;
        return owner && owner.toLowerCase() !== avatarId.toLowerCase() ? null : client.tokenStore.getToken();
    };
    return (0, factory_1.createMessagingController)({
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
