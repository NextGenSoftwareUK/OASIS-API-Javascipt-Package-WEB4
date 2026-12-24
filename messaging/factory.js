"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.createMessagingController = createMessagingController;
const api_1 = require("./api");
const controller_1 = require("./controller");
const storage_1 = require("./storage");
/** Builds a controller with browser storage and online/offline wiring. Call `start()`, and `dispose()` on teardown. */
function createMessagingController(connection) {
    const controller = new controller_1.MessagingController({
        api: new api_1.MessagingApi({ baseUrl: connection.baseUrl, getToken: connection.getToken, fetch: connection.fetch }),
        avatarId: connection.avatarId,
        storage: connection.storage ?? (0, storage_1.defaultStorage)(),
        socketFactory: connection.socketFactory,
        realtime: connection.realtime,
        onAuthRequired: connection.onAuthRequired,
        encryption: connection.encryption
    });
    const unwatch = controller.watchNetwork();
    const unwatchHidden = controller.watchVisibility();
    controller.dispose = () => { unwatch(); unwatchHidden(); controller.stop(); };
    return controller;
}
