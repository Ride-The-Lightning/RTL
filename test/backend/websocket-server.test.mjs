import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { EventEmitter } from 'node:events';
import test, { afterEach, beforeEach } from 'node:test';

import { WS_SUBPROTOCOL, verifyWSUser } from '../../backend/utils/authCheck.js';
import { Common } from '../../backend/utils/common.js';
import { endAllSessionTokens, endSessionTokens, issueSessionToken } from '../../backend/utils/sessionToken.js';
import { WSServer } from '../../backend/utils/webSocketServer.js';

// Importing this module is enough to create the ping timer, and the LND invoice controller
// pulls it in transitively (invoices -> webSocketClient -> webSocketServer). If the timer holds
// a reference, every test file that touches that path keeps `node --test` alive for the full
// hour rather than exiting when its tests finish.
test('the ping timer does not hold the event loop open', () => {
  assert.equal(WSServer.pingInterval.hasRef(), false);
});

// A browser's websockets keep its node's events flowing for as long as one of them is open, and
// a websocket that opens for a node starts them again. The node's client connects on the first
// CONNECT and disconnects on DISCONNECT, so the last event says whether events still arrive.
const NODE = { index: 1, lnImplementation: 'LND', settings: { logLevel: 'ERROR' } };

const cookieFor = (sessionId) => {
  const mac = createHmac('sha256', Common.secret_key).update(sessionId).digest('base64').replace(/=+$/, '');
  return 'connect.sid=' + encodeURIComponent('s:' + sessionId + '.' + mac);
};

const verifyUpgrade = (headers) => new Promise((resolve) => {
  verifyWSUser({ req: { method: 'GET', headers: headers } }, (verified, code, message) => {
    resolve({ verified, code, message });
  });
});

const startServer = () => {
  const clients = new Set();
  WSServer.webSocketServer = { clients: clients };
  const events = [];
  const tokens = new Map();
  const tokenFor = (sessionId) => {
    if (!tokens.has(sessionId)) { tokens.set(sessionId, issueSessionToken(sessionId, 'NODE_USER')); }
    return tokens.get(sessionId);
  };
  const onConnect = (index) => events.push('CONNECT ' + index);
  const onDisconnect = (index) => events.push('DISCONNECT ' + index);
  WSServer.eventEmitterLND.on('CONNECT', onConnect);
  WSServer.eventEmitterLND.on('DISCONNECT', onDisconnect);
  const connectPending = (sessionId) => {
    const socket = new EventEmitter();
    socket.sent = [];
    socket.closedWith = null;
    socket.send = (msg) => socket.sent.push(msg);
    clients.add(socket);
    socket.close = (code, reason) => {
      socket.closedWith = { code: code || 1008, reason: reason || '' };
      clients.delete(socket);
      socket.emit('close', socket.closedWith.code, socket.closedWith.reason);
    };
    WSServer.mountEventsOnConnection(socket, { headers: { cookie: cookieFor(sessionId), 'sec-websocket-protocol': WS_SUBPROTOCOL } });
    return socket;
  };
  const open = (sessionId, nodeIndex) => {
    const socket = connectPending(sessionId);
    const authPayload = { type: 'auth', token: tokenFor(sessionId) };
    if (nodeIndex !== undefined) { authPayload.nodeIndex = nodeIndex; }
    socket.emit('message', Buffer.from(JSON.stringify(authPayload)), false);
    return socket;
  };
  const stop = () => {
    WSServer.eventEmitterLND.off('CONNECT', onConnect);
    WSServer.eventEmitterLND.off('DISCONNECT', onDisconnect);
  };
  return { events, open, connectPending, tokenFor, stop };
};

const saved = {};
beforeEach(() => {
  Object.assign(saved, { nodes: Common.nodes, wss: WSServer.webSocketServer, clientDetails: WSServer.clientDetails, authTimeoutMs: WSServer.authTimeoutMs });
  Common.nodes = [NODE];
  WSServer.clientDetails = [];
});
afterEach(() => {
  if (WSServer.webSocketServer && WSServer.webSocketServer.clients) {
    for (const client of [...WSServer.webSocketServer.clients]) {
      if (typeof client.close === 'function') { client.close(1000, 'test cleanup'); }
    }
  }
  Common.nodes = saved.nodes;
  WSServer.webSocketServer = saved.wss;
  WSServer.clientDetails = saved.clientDetails;
  WSServer.authTimeoutMs = saved.authTimeoutMs;
  endAllSessionTokens();
});

test('a websocket that reopens after all of a session\'s closed gets the node\'s events again', (t) => {
  const server = startServer();
  t.after(server.stop);
  // The node was selected over HTTP, which registers the session.
  WSServer.updateLNWSClientDetails('session-a', NODE.index, -1);
  server.open('session-a', NODE.index);
  server.open('session-a', NODE.index);
  WSServer.closeClientsOfSessions(() => true);
  assert.equal(server.events.at(-1), 'DISCONNECT 1');
  server.open('session-a', NODE.index);
  assert.equal(server.events.at(-1), 'CONNECT 1');
});

test('closing one of a session\'s websockets keeps the node\'s events for the other', (t) => {
  const server = startServer();
  t.after(server.stop);
  WSServer.updateLNWSClientDetails('session-a', NODE.index, -1);
  const first = server.open('session-a', NODE.index);
  server.open('session-a', NODE.index);
  first.close();
  assert.equal(server.events.at(-1), 'CONNECT 1');
  assert.ok(!server.events.includes('DISCONNECT 1'));
});

test('the node\'s events stop once the last websocket for it closes', (t) => {
  const server = startServer();
  t.after(server.stop);
  const first = server.open('session-a', NODE.index);
  const second = server.open('session-a', NODE.index);
  first.close();
  second.close();
  assert.equal(server.events.at(-1), 'DISCONNECT 1');
});

test('a websocket that names no configured node registers nothing', (t) => {
  const server = startServer();
  t.after(server.stop);
  server.open('session-a');
  server.open('session-a', '');
  server.open('session-a', 7);
  assert.deepEqual(server.events, []);
  assert.deepEqual(WSServer.clientDetails, []);
});

test('selectSubprotocol selects only the fixed rtl subprotocol', () => {
  assert.equal(WSServer.selectSubprotocol(new Set(['rtl'])), 'rtl');
  assert.equal(WSServer.selectSubprotocol(new Set(['some.jwt.token', '1'])), false);
  assert.equal(WSServer.selectSubprotocol(new Set(['some.jwt.token', 'rtl'])), false);
  assert.equal(WSServer.selectSubprotocol(new Set(['rtl', '1'])), false);
  assert.equal(WSServer.selectSubprotocol(new Set(['json'])), false);
  assert.equal(WSServer.selectSubprotocol(new Set()), false);
});

test('verifyWSUser requires a live session cookie and the fixed rtl subprotocol', async () => {
  const token = issueSessionToken('session-a', 'NODE_USER');
  assert.deepEqual(await verifyUpgrade({ 'sec-websocket-protocol': 'rtl' }), { verified: false, code: 401, message: 'Authentication Failed! Please Login First!' });
  assert.deepEqual(await verifyUpgrade({ cookie: 'connect.sid=s%3Asession-a.badmac', 'sec-websocket-protocol': 'rtl' }), { verified: false, code: 401, message: 'Authentication Failed! Please Login First!' });
  assert.deepEqual(await verifyUpgrade({ cookie: cookieFor('unlogged-session'), 'sec-websocket-protocol': 'rtl' }), { verified: false, code: 401, message: 'Authentication Failed! Please Login First!' });
  assert.equal((await verifyUpgrade({ cookie: cookieFor('session-a') })).code, 400);
  assert.equal((await verifyUpgrade({ cookie: cookieFor('session-a'), 'sec-websocket-protocol': token + ', 1' })).code, 400);
  assert.equal((await verifyUpgrade({ cookie: cookieFor('session-a'), 'sec-websocket-protocol': token + ', rtl' })).code, 400);
  assert.equal((await verifyUpgrade({ cookie: cookieFor('session-a'), 'sec-websocket-protocol': 'rtl' })).verified, true);
  endSessionTokens('session-a');
  assert.equal((await verifyUpgrade({ cookie: cookieFor('session-a'), 'sec-websocket-protocol': 'rtl' })).code, 401);
});

test('an unauthenticated socket stays pending, receives no node events, and does not affect node subscriptions', (t) => {
  const server = startServer();
  t.after(server.stop);
  const authed = server.open('session-a', NODE.index);
  const pending = server.connectPending('session-a');
  assert.equal(pending.isAuthenticated, false);
  assert.equal(pending.clientNodeIndex, undefined);

  WSServer.updateLNWSClientDetails('session-a', NODE.index, NODE.index);
  assert.equal(pending.clientNodeIndex, undefined);

  WSServer.sendEventsToAllLNClients('{"source":"LND","type":"invoice"}', NODE);
  WSServer.sendErrorToAllLNClients('{"error":"stream"}', NODE);
  assert.equal(authed.sent.length, 2);
  assert.deepEqual(pending.sent, []);

  // Closing the pending socket does not stop events for the authenticated one.
  const eventsBeforeClose = server.events.length;
  pending.close();
  assert.equal(server.events.length, eventsBeforeClose);
  assert.equal(server.events.at(-1), 'CONNECT 1');

  // A pending socket does not keep the node subscribed once the last authenticated socket closes.
  server.connectPending('session-a');
  authed.close();
  assert.equal(server.events.at(-1), 'DISCONNECT 1');
});

test('a first message with missing, wrong, another session\'s, malformed, or binary auth closes with 1008', (t) => {
  const server = startServer();
  t.after(server.stop);
  const ownToken = server.tokenFor('session-a');
  const otherToken = server.tokenFor('session-b');

  const cases = [
    { data: Buffer.from(JSON.stringify({ type: 'auth', nodeIndex: NODE.index })), isBinary: false },
    { data: Buffer.from(JSON.stringify({ type: 'auth', token: '', nodeIndex: NODE.index })), isBinary: false },
    { data: Buffer.from(JSON.stringify({ type: 'auth', token: 'wrong', nodeIndex: NODE.index })), isBinary: false },
    { data: Buffer.from(JSON.stringify({ type: 'auth', token: otherToken, nodeIndex: NODE.index })), isBinary: false },
    { data: Buffer.from(JSON.stringify({ type: 'other', token: ownToken, nodeIndex: NODE.index })), isBinary: false },
    { data: Buffer.from('null'), isBinary: false },
    { data: Buffer.from('[]'), isBinary: false },
    { data: Buffer.from('"hello"'), isBinary: false },
    { data: Buffer.from('not-json'), isBinary: false },
    { data: Buffer.from(JSON.stringify({ type: 'auth', token: ownToken, nodeIndex: NODE.index })), isBinary: true }
  ];

  for (const entry of cases) {
    const socket = server.connectPending('session-a');
    socket.emit('message', entry.data, entry.isBinary);
    assert.equal(socket.closedWith?.code, 1008, 'expected 1008 close for ' + entry.data.toString());
    assert.equal(socket.isAuthenticated, false);
    // A valid second message after a rejected first message cannot authenticate the socket.
    socket.emit('message', Buffer.from(JSON.stringify({ type: 'auth', token: ownToken, nodeIndex: NODE.index })), false);
    assert.equal(socket.isAuthenticated, false);
  }
  assert.deepEqual(server.events, []);
  assert.deepEqual(WSServer.clientDetails, []);
});

test('a pending socket that does not authenticate within the handshake timeout closes with 1008', async (t) => {
  const server = startServer();
  t.after(server.stop);
  WSServer.authTimeoutMs = 30;
  const ownToken = server.tokenFor('session-a');
  const socket = server.connectPending('session-a');
  await new Promise((resolve) => setTimeout(resolve, 80));
  assert.equal(socket.closedWith?.code, 1008);
  assert.equal(socket.isAuthenticated, false);
  // A late auth message arriving after the timeout cannot authenticate the socket.
  socket.emit('message', Buffer.from(JSON.stringify({ type: 'auth', token: ownToken, nodeIndex: NODE.index })), false);
  assert.equal(socket.isAuthenticated, false);
  assert.deepEqual(server.events, []);
  assert.deepEqual(WSServer.clientDetails, []);
});

test('concurrent pending sockets for a session are capped by evicting the oldest pending socket', (t) => {
  const server = startServer();
  t.after(server.stop);
  const prevLimit = WSServer.maxPendingPerSession;
  t.after(() => { WSServer.maxPendingPerSession = prevLimit; });
  WSServer.maxPendingPerSession = 2;

  const first = server.connectPending('session-a');
  const second = server.connectPending('session-a');
  assert.equal(first.closedWith, null);
  assert.equal(second.closedWith, null);

  // A third pending socket evicts the oldest pending one so a legitimate new connection can still authenticate.
  const third = server.connectPending('session-a');
  assert.equal(first.closedWith?.code, 1008);
  assert.equal(second.closedWith, null);
  assert.equal(third.closedWith, null);
  assert.doesNotThrow(() => first.emit('error', new Error('simulated error')));

  const ownToken = server.tokenFor('session-a');
  third.emit('message', Buffer.from(JSON.stringify({ type: 'auth', token: ownToken, nodeIndex: NODE.index })), false);
  assert.equal(third.isAuthenticated, true);

  // Another session still has its own quota.
  const otherSession = server.connectPending('session-b');
  assert.equal(otherSession.closedWith, null);
});
