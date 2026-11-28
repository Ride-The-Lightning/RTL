import { WebSocketServer } from 'ws';
import { Logger } from './logger.js';
import { Common } from './common.js';
import { WS_SUBPROTOCOL, sessionIdOfCookieHeader, verifyWSUser } from './authCheck.js';
import { isSessionTokenFor } from './sessionToken.js';
import { EventEmitter } from 'events';
export const WS_AUTH_TIMEOUT_MS = 10000;
export const WS_MAX_PAYLOAD_BYTES = 4096;
export const WS_MAX_PENDING_PER_SESSION = 8;
const parseNodeIndex = (value) => {
    if (typeof value === 'number') {
        return (Number.isInteger(value) && value >= 0) ? value : NaN;
    }
    if (typeof value === 'string') {
        const trimmed = value.trim();
        if ((/^\d+$/).test(trimmed)) {
            const parsed = Number(trimmed);
            return Number.isSafeInteger(parsed) ? parsed : NaN;
        }
    }
    return NaN;
};
const rawMessageToString = (data) => {
    if (typeof data === 'string') {
        return data;
    }
    if (Buffer.isBuffer(data)) {
        return data.toString('utf8');
    }
    if (Array.isArray(data)) {
        return Buffer.concat(data).toString('utf8');
    }
    if (data instanceof ArrayBuffer) {
        return Buffer.from(data).toString('utf8');
    }
    if (ArrayBuffer.isView(data)) {
        return Buffer.from(data.buffer, data.byteOffset, data.byteLength).toString('utf8');
    }
    return null;
};
export class RTLWebSocketServer {
    constructor() {
        this.logger = Logger;
        this.common = Common;
        this.clientDetails = [];
        this.eventEmitterCLN = new EventEmitter();
        this.eventEmitterECL = new EventEmitter();
        this.eventEmitterLND = new EventEmitter();
        this.webSocketServer = null;
        this.authTimeoutMs = WS_AUTH_TIMEOUT_MS;
        this.maxPendingPerSession = WS_MAX_PENDING_PER_SESSION;
        this.pingInterval = setInterval(() => {
            if (this.webSocketServer && this.webSocketServer.clients.size && this.webSocketServer.clients.size > 0) {
                this.webSocketServer.clients.forEach((client) => {
                    if (client.isAlive === false) {
                        if (client.isAuthenticated && client.clientNodeIndex >= 0 && !this.hasOtherClient(client)) {
                            this.updateLNWSClientDetails(client.sessionId, -1, client.clientNodeIndex);
                        }
                        return client.terminate();
                    }
                    client.isAlive = false;
                    client.ping();
                });
            }
        }, 1000 * 60 * 60); // Terminate broken connections every hour
        this.selectSubprotocol = (protocols) => ((protocols.size === 1 && protocols.has(WS_SUBPROTOCOL)) ? WS_SUBPROTOCOL : false);
        this.mount = (httpServer) => {
            this.logger.log({ selectedNode: this.common.selectedNode, level: 'INFO', fileName: 'WebSocketServer', msg: 'Connecting Websocket Server..' });
            this.webSocketServer = new WebSocketServer({
                noServer: true,
                path: this.common.baseHref + '/api/ws',
                maxPayload: WS_MAX_PAYLOAD_BYTES,
                handleProtocols: this.selectSubprotocol,
                verifyClient: (process.env.NODE_ENV === 'development') ? null : verifyWSUser
            });
            httpServer.on('upgrade', (request, socket, head) => {
                if ((request.headers['upgrade'] || '').toLowerCase() !== 'websocket') {
                    socket.end('HTTP/1.1 400 Bad Request');
                    return;
                }
                this.webSocketServer.handleUpgrade(request, socket, head, this.upgradeCallback);
            });
            this.webSocketServer.on('connection', this.mountEventsOnConnection);
            this.webSocketServer.on('close', () => clearInterval(this.pingInterval));
            this.logger.log({ selectedNode: this.common.selectedNode, level: 'INFO', fileName: 'WebSocketServer', msg: 'Websocket Server Connected' });
        };
        this.upgradeCallback = (websocket, request) => {
            this.webSocketServer.emit('connection', websocket, request);
        };
        this.mountEventsOnConnection = (websocket, request) => {
            websocket.clientId = Date.now();
            websocket.isAlive = true;
            websocket.isAuthenticated = false;
            websocket.sessionId = sessionIdOfCookieHeader(request.headers.cookie);
            websocket.clientNodeIndex = undefined;
            websocket.on('error', (err) => {
                this.logger.log({ selectedNode: this.common.selectedNode, level: 'ERROR', fileName: 'WebSocketServer', msg: 'WebSocket client error: ' + websocket.clientId, error: err });
            });
            this.logger.log({ selectedNode: this.common.selectedNode, level: 'INFO', fileName: 'WebSocketServer', msg: 'Connected: ' + websocket.clientId + ', Total WS clients: ' + this.webSocketServer.clients.size });
            const pendingForSession = [];
            if (this.webSocketServer && this.webSocketServer.clients) {
                this.webSocketServer.clients.forEach((client) => {
                    if (client !== websocket &&
                        !client.isAuthenticated &&
                        client.sessionId === websocket.sessionId &&
                        (client.readyState === undefined || client.readyState === 1)) {
                        pendingForSession.push(client);
                    }
                });
            }
            while (pendingForSession.length >= this.maxPendingPerSession) {
                const oldest = pendingForSession.shift();
                this.logger.log({ selectedNode: this.common.selectedNode, level: 'WARN', fileName: 'WebSocketServer', msg: 'Evicting oldest pending websocket for session: ' + oldest.clientId });
                if (typeof oldest.terminate === 'function') {
                    oldest.terminate();
                }
                else {
                    oldest.close(1008, 'Too many pending websocket connections');
                }
            }
            let handshakeSettled = false;
            let authTimer = null;
            const failAuth = () => {
                if (handshakeSettled) {
                    return;
                }
                handshakeSettled = true;
                clearTimeout(authTimer);
                this.logger.log({ selectedNode: this.common.selectedNode, level: 'WARN', fileName: 'WebSocketServer', msg: 'Closing unauthenticated websocket: ' + websocket.clientId });
                websocket.close(1008, 'Authentication Failed! Please Login First!');
            };
            const onAuthMessage = (data, isBinary) => {
                if (handshakeSettled) {
                    return;
                }
                if (websocket.readyState !== undefined && websocket.readyState !== 1) {
                    failAuth();
                    return;
                }
                if (isBinary) {
                    failAuth();
                    return;
                }
                const rawText = rawMessageToString(data);
                if (rawText === null) {
                    failAuth();
                    return;
                }
                let authMsg = null;
                try {
                    authMsg = JSON.parse(rawText);
                }
                catch (err) {
                    failAuth();
                    return;
                }
                if (!authMsg || typeof authMsg !== 'object' || Array.isArray(authMsg) || authMsg.type !== 'auth' || !isSessionTokenFor(authMsg.token, websocket.sessionId)) {
                    failAuth();
                    return;
                }
                handshakeSettled = true;
                clearTimeout(authTimer);
                websocket.isAuthenticated = true;
                websocket.clientNodeIndex = parseNodeIndex(authMsg.nodeIndex);
                this.logger.log({ selectedNode: this.common.selectedNode, level: 'INFO', fileName: 'WebSocketServer', msg: 'Authenticated: ' + websocket.clientId + ', Total WS clients: ' + this.webSocketServer.clients.size });
                // A websocket reopened after a close (a password change, a network error) gets the node's
                // events again, without the node being selected anew.
                if (this.common.findNode(websocket.clientNodeIndex)) {
                    this.connectToNodeClient(websocket.sessionId, websocket.clientNodeIndex);
                }
            };
            authTimer = setTimeout(() => {
                if (handshakeSettled) {
                    return;
                }
                handshakeSettled = true;
                websocket.off('message', onAuthMessage);
                this.logger.log({ selectedNode: this.common.selectedNode, level: 'WARN', fileName: 'WebSocketServer', msg: 'Closing unauthenticated websocket after handshake timeout: ' + websocket.clientId });
                websocket.close(1008, 'Authentication timeout');
            }, this.authTimeoutMs);
            authTimer.unref();
            websocket.once('message', onAuthMessage);
            websocket.on('pong', () => { websocket.isAlive = true; });
            websocket.on('close', (code, reason) => {
                handshakeSettled = true;
                clearTimeout(authTimer);
                websocket.off('message', onAuthMessage);
                // The session's other websockets for this node still need its events.
                if (websocket.isAuthenticated && websocket.clientNodeIndex >= 0 && !this.hasOtherClient(websocket)) {
                    this.updateLNWSClientDetails(websocket.sessionId, -1, websocket.clientNodeIndex);
                }
                this.logger.log({ selectedNode: this.common.selectedNode, level: 'INFO', fileName: 'WebSocketServer', msg: 'Disconnected due to ' + code + ' : ' + websocket.clientId + ', Total WS clients: ' + this.webSocketServer.clients.size });
            });
        };
        this.hasOtherClient = (websocket) => {
            let found = false;
            this.webSocketServer.clients.forEach((client) => {
                if (client !== websocket && client.isAuthenticated && client.sessionId === websocket.sessionId && +client.clientNodeIndex === +websocket.clientNodeIndex) {
                    found = true;
                }
            });
            return found;
        };
        this.updateLNWSClientDetails = (sessionId, currNodeIndex, prevNodeIndex) => {
            if (prevNodeIndex >= 0 && currNodeIndex >= 0) {
                this.webSocketServer.clients.forEach((client) => {
                    if (client.isAuthenticated && client.sessionId === sessionId) {
                        client.clientNodeIndex = currNodeIndex;
                    }
                });
                this.disconnectFromNodeClient(sessionId, prevNodeIndex);
                this.connectToNodeClient(sessionId, currNodeIndex);
            }
            else if (prevNodeIndex >= 0 && currNodeIndex < 0) {
                this.disconnectFromNodeClient(sessionId, prevNodeIndex);
            }
            else if (prevNodeIndex < 0 && currNodeIndex >= 0) {
                this.connectToNodeClient(sessionId, currNodeIndex);
            }
            else {
                const selectedNode = this.common.findNode(currNodeIndex);
                this.logger.log({ selectedNode: !selectedNode ? this.common.selectedNode : selectedNode, level: 'ERROR', fileName: 'WebSocketServer', msg: 'Invalid Node Selection. Previous and current node indices can not be less than zero.' });
            }
        };
        this.disconnectFromNodeClient = (sessionId, prevNodeIndex) => {
            const foundClient = this.clientDetails.find((clientDetail) => clientDetail.index === +prevNodeIndex);
            if (foundClient) {
                const foundSessionIdx = foundClient.sessionIds.findIndex((sid) => sid === sessionId);
                if (foundSessionIdx > -1) {
                    foundClient.sessionIds.splice(foundSessionIdx, 1);
                }
                if (foundClient.sessionIds.length === 0) {
                    const foundClientIdx = this.clientDetails.findIndex((clientDetail) => clientDetail.index === +prevNodeIndex);
                    this.clientDetails.splice(foundClientIdx, 1);
                    const prevSelectedNode = this.common.findNode(prevNodeIndex);
                    if (prevSelectedNode && prevSelectedNode.lnImplementation) {
                        switch (prevSelectedNode.lnImplementation) {
                            case 'LND':
                                this.eventEmitterLND.emit('DISCONNECT', prevNodeIndex);
                                break;
                            case 'CLN':
                                this.eventEmitterCLN.emit('DISCONNECT', prevNodeIndex);
                                break;
                            case 'ECL':
                                this.eventEmitterECL.emit('DISCONNECT', prevNodeIndex);
                                break;
                            default:
                                break;
                        }
                    }
                }
            }
        };
        this.connectToNodeClient = (sessionId, currNodeIndex) => {
            let foundClient = this.clientDetails.find((clientDetail) => clientDetail.index === +currNodeIndex);
            if (foundClient) {
                const foundSessionIdx = foundClient.sessionIds.findIndex((sid) => sid === sessionId);
                if (foundSessionIdx < 0) {
                    foundClient.sessionIds.push(sessionId);
                }
            }
            else {
                const currSelectedNode = this.common.findNode(currNodeIndex);
                foundClient = { index: currNodeIndex, sessionIds: [sessionId] };
                this.clientDetails.push(foundClient);
                if (currSelectedNode && currSelectedNode.lnImplementation) {
                    switch (currSelectedNode.lnImplementation) {
                        case 'LND':
                            this.eventEmitterLND.emit('CONNECT', currNodeIndex);
                            break;
                        case 'CLN':
                            this.eventEmitterCLN.emit('CONNECT', currNodeIndex);
                            break;
                        case 'ECL':
                            this.eventEmitterECL.emit('CONNECT', currNodeIndex);
                            break;
                        default:
                            break;
                    }
                }
            }
        };
        this.sendErrorToAllLNClients = (serverError, selectedNode) => {
            try {
                this.webSocketServer.clients.forEach((client) => {
                    if (client.isAuthenticated && +client.clientNodeIndex === +selectedNode.index) {
                        this.logger.log({ selectedNode: !selectedNode ? this.common.selectedNode : selectedNode, level: 'ERROR', fileName: 'WebSocketServer', msg: 'Broadcasting error to clients...: ' + serverError });
                        client.send(serverError);
                    }
                });
            }
            catch (err) {
                this.logger.log({ selectedNode: !selectedNode ? this.common.selectedNode : selectedNode, level: 'ERROR', fileName: 'WebSocketServer', msg: 'Error while broadcasting message: ' + JSON.stringify(err) });
            }
        };
        this.sendEventsToAllLNClients = (newMessage, selectedNode) => {
            try {
                this.webSocketServer.clients.forEach((client) => {
                    if (client.isAuthenticated && +client.clientNodeIndex === +selectedNode.index) {
                        this.logger.log({ selectedNode: !selectedNode ? this.common.selectedNode : selectedNode, level: 'DEBUG', fileName: 'WebSocketServer', msg: 'Broadcasting message to client...: ' + client.clientId + ', Message: ' + newMessage });
                        client.send(newMessage);
                    }
                });
            }
            catch (err) {
                this.logger.log({ selectedNode: !selectedNode ? this.common.selectedNode : selectedNode, level: 'ERROR', fileName: 'WebSocketServer', msg: 'Error while broadcasting message: ' + JSON.stringify(err) });
            }
        };
        this.getClients = () => this.webSocketServer.clients;
        // Closes the open websockets of the sessions that match, once their tokens have ended.
        this.closeClientsOfSessions = (matches) => {
            if (!this.webSocketServer) {
                return;
            }
            this.webSocketServer.clients.forEach((client) => {
                if (matches(client.sessionId)) {
                    client.close(1008, 'Session ended');
                }
            });
        };
        // The ping timer must not hold the event loop open on its own. Creating this singleton is
        // a side effect of importing the module, so without this any process that merely pulls in
        // a controller on the websocket path stays alive for the full hour -- which is what hung
        // `node --test`. The running server is held up by its own HTTP listener, where the timer
        // still fires normally.
        this.pingInterval.unref();
    }
}
export const WSServer = new RTLWebSocketServer();
