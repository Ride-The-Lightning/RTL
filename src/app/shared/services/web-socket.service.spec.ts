import { fakeAsync, tick } from '@angular/core/testing';

import { WebSocketClientService, WS_RECONNECT_MAX_MS, WS_RECONNECT_MIN_MS, WS_RECONNECT_STABLE_MS } from './web-socket.service';
import { SessionService } from './session.service';
import { mockLoggerService } from '../test-helpers/mock-services';

// Stands in for the browser's WebSocket, which WebSocketSubject looks up when a socket is created.
class FakeWebSocket {

  static opened: FakeWebSocket[] = [];
  readyState = 0;
  binaryType = '';
  onopen: any = null;
  onclose: any = null;
  onerror: any = null;
  onmessage: any = null;
  sent: string[] = [];

  constructor(public url: string, public protocol: string | string[]) {
    FakeWebSocket.opened.push(this);
  }

  open() {
    this.readyState = 1;
    if (this.onopen) { this.onopen({}); }
  }

  serverClose(code: number) {
    this.readyState = 3;
    if (this.onclose) { this.onclose({ code: code, wasClean: true, reason: '' }); }
  }

  close(code?: number) {
    this.serverClose(code || 1000);
  }

  // The connection is lost without a close frame, as when a proxy in between restarts.
  drop() {
    this.readyState = 3;
    if (this.onerror) { this.onerror({}); }
    if (this.onclose) { this.onclose({ code: 1006, wasClean: false, reason: '' }); }
  }

  receive(message: any) {
    if (this.onmessage) { this.onmessage({ data: JSON.stringify(message) }); }
  }

  send(data: string) {
    this.sent.push(data);
  }

}

describe('WebSocketClientService', () => {
  const realWebSocket = window.WebSocket;
  let sessionService: SessionService;
  let service: WebSocketClientService;

  beforeEach(() => {
    sessionStorage.clear();
    FakeWebSocket.opened = [];
    (window as any).WebSocket = FakeWebSocket;
    sessionService = new SessionService();
    sessionService.setItem('token', 'old-token');
    service = new WebSocketClientService(new mockLoggerService() as any, sessionService);
    service.connectWebSocket('ws://localhost/rtl/api/ws', '1');
    FakeWebSocket.opened[0].open();
  });

  afterEach(() => {
    (window as any).WebSocket = realWebSocket;
    sessionService.ngOnDestroy();
    sessionStorage.clear();
  });

  it('opens the socket with the fixed rtl subprotocol and authenticates in the first message', () => {
    expect(FakeWebSocket.opened.length).toBe(1);
    expect(FakeWebSocket.opened[0].protocol).toBe('rtl');
    expect(FakeWebSocket.opened[0].sent.length).toBe(1);
    expect(JSON.parse(FakeWebSocket.opened[0].sent[0])).toEqual({ type: 'auth', token: 'old-token', nodeIndex: '1' });
  });

  it('reopens a socket the server closed, with the token handed to the tab since', fakeAsync(() => {
    FakeWebSocket.opened[0].serverClose(1008);
    tick(300);
    sessionService.setItem('token', 'new-token');
    tick();
    expect(FakeWebSocket.opened.length).toBe(2);
    expect(FakeWebSocket.opened[1].protocol).toBe('rtl');
    expect(FakeWebSocket.opened[1].sent).toEqual([]);
    FakeWebSocket.opened[1].open();
    expect(JSON.parse(FakeWebSocket.opened[1].sent[0])).toEqual({ type: 'auth', token: 'new-token', nodeIndex: '1' });
  }));

  it('reopens a socket the server closed when the new token arrives late', fakeAsync(() => {
    FakeWebSocket.opened[0].serverClose(1008);
    tick(5000);
    sessionService.setItem('token', 'new-token');
    tick();
    expect(FakeWebSocket.opened.length).toBe(2);
    expect(FakeWebSocket.opened[1].protocol).toBe('rtl');
    FakeWebSocket.opened[1].open();
    expect(JSON.parse(FakeWebSocket.opened[1].sent[0])).toEqual({ type: 'auth', token: 'new-token', nodeIndex: '1' });
  }));

  it('does not reopen a socket the server closed once the tab has logged out', fakeAsync(() => {
    FakeWebSocket.opened[0].serverClose(1008);
    sessionService.clearAll();
    sessionService.setItem('token', 'next-login-token');
    tick();
    expect(FakeWebSocket.opened.length).toBe(1);
  }));

  it('reopens a socket the server closed for the node selected since it opened', fakeAsync(() => {
    service.connectWebSocket('ws://localhost/rtl/api/ws', '2');
    FakeWebSocket.opened[0].serverClose(1008);
    sessionService.setItem('token', 'new-token');
    tick();
    expect(FakeWebSocket.opened.length).toBe(2);
    expect(FakeWebSocket.opened[1].protocol).toBe('rtl');
    FakeWebSocket.opened[1].open();
    expect(JSON.parse(FakeWebSocket.opened[1].sent[0])).toEqual({ type: 'auth', token: 'new-token', nodeIndex: '2' });
  }));

  it('does not reopen a socket the server closed when no new token arrives', fakeAsync(() => {
    FakeWebSocket.opened[0].serverClose(1008);
    tick(1000);
    expect(FakeWebSocket.opened.length).toBe(1);
  }));

  it('does not reopen a socket the tab closed itself', fakeAsync(() => {
    service.closeConnection();
    sessionService.setItem('token', 'new-token');
    tick(1000);
    expect(FakeWebSocket.opened.length).toBe(1);
  }));

  it('sends the latest node index if the node changes before the socket opens', () => {
    service.closeConnection();
    service.connectWebSocket('ws://localhost/rtl/api/ws', '1');
    service.connectWebSocket('ws://localhost/rtl/api/ws', '3');
    expect(FakeWebSocket.opened.length).toBe(2);
    expect(FakeWebSocket.opened[1].protocol).toBe('rtl');
    expect(FakeWebSocket.opened[1].sent).toEqual([]);
    FakeWebSocket.opened[1].open();
    expect(JSON.parse(FakeWebSocket.opened[1].sent[0])).toEqual({ type: 'auth', token: 'old-token', nodeIndex: '3' });
  });

  it('does not send the auth message if the socket was closed before opening', () => {
    service.closeConnection();
    service.connectWebSocket('ws://localhost/rtl/api/ws', '1');
    service.closeConnection();
    FakeWebSocket.opened[1].open();
    expect(FakeWebSocket.opened[1].sent).toEqual([]);
  });

  it('keeps passing on messages after the socket is lost, from the socket that replaces it', fakeAsync(() => {
    const received: any[] = [];
    const errors: any[] = [];
    [service.lndWSMessages, service.clWSMessages, service.eclWSMessages].forEach((messages) => {
      messages.subscribe({ next: (msg) => { if (msg) { received.push(msg); } }, error: (err) => errors.push(err) });
    });
    FakeWebSocket.opened[0].drop();
    tick(WS_RECONNECT_MIN_MS);
    expect(errors).toEqual([]);
    expect(FakeWebSocket.opened.length).toBe(2);
    FakeWebSocket.opened[1].open();
    FakeWebSocket.opened[1].receive({ source: 'ECL', type: 'payment-failed', id: 'abc' });
    FakeWebSocket.opened[1].receive({ source: 'LND', type: 'invoice' });
    FakeWebSocket.opened[1].receive({ source: 'CLN', data: {} });
    expect(received.map((msg) => msg.source)).toEqual(['ECL', 'LND', 'CLN']);
    expect(errors).toEqual([]);
  }));

  it('keeps passing on messages after the server reports an error on the socket', () => {
    const received: any[] = [];
    const errors: any[] = [];
    service.eclWSMessages.subscribe({ next: (msg) => { if (msg) { received.push(msg); } }, error: (err) => errors.push(err) });
    FakeWebSocket.opened[0].receive({ source: 'ECL', error: 'Node unreachable' });
    FakeWebSocket.opened[0].receive({ source: 'ECL', type: 'payment-sent', id: 'abc' });
    expect(errors).toEqual([]);
    expect(received.map((msg) => msg.type)).toEqual(['payment-sent']);
    expect(FakeWebSocket.opened.length).toBe(1);
  });

  it('reopens a socket that closed with a code other than 1008, with the token the tab holds', fakeAsync(() => {
    sessionService.setItem('token', 'current-token');
    FakeWebSocket.opened[0].serverClose(1001);
    tick(WS_RECONNECT_MIN_MS - 1);
    expect(FakeWebSocket.opened.length).toBe(1);
    tick(1);
    expect(FakeWebSocket.opened.length).toBe(2);
    expect(FakeWebSocket.opened[1].protocol).toBe('rtl');
    FakeWebSocket.opened[1].open();
    expect(JSON.parse(FakeWebSocket.opened[1].sent[0])).toEqual({ type: 'auth', token: 'current-token', nodeIndex: '1' });
  }));

  it('reopens a lost socket for the node selected while it was closed', fakeAsync(() => {
    FakeWebSocket.opened[0].drop();
    service.connectWebSocket('ws://localhost/rtl/api/ws', '2');
    expect(FakeWebSocket.opened.length).toBe(1);
    tick(WS_RECONNECT_MIN_MS);
    expect(FakeWebSocket.opened.length).toBe(2);
    FakeWebSocket.opened[1].open();
    expect(JSON.parse(FakeWebSocket.opened[1].sent[0])).toEqual({ type: 'auth', token: 'old-token', nodeIndex: '2' });
  }));

  it('waits 1 s, then twice as long after each failed attempt up to 60 s, and 1 s again once a socket has stayed open', fakeAsync(() => {
    const waits = [1000, 2000, 4000, 8000, 16000, 32000, 60000, 60000];
    FakeWebSocket.opened[0].drop();
    waits.forEach((wait, i) => {
      tick(wait - 1);
      expect(FakeWebSocket.opened.length).toBe(i + 1);
      tick(1);
      expect(FakeWebSocket.opened.length).toBe(i + 2);
      if (i < waits.length - 1) { FakeWebSocket.opened[i + 1].drop(); }
    });
    expect(WS_RECONNECT_MAX_MS).toBe(60000);
    const last = FakeWebSocket.opened[waits.length];
    last.open();
    tick(WS_RECONNECT_STABLE_MS);
    last.drop();
    tick(WS_RECONNECT_MIN_MS);
    expect(FakeWebSocket.opened.length).toBe(waits.length + 2);
  }));

  it('keeps the growing wait when a reopened socket is lost again before it has stayed open', fakeAsync(() => {
    FakeWebSocket.opened[0].drop();
    tick(1000);
    expect(FakeWebSocket.opened.length).toBe(2);
    FakeWebSocket.opened[1].open();
    tick(WS_RECONNECT_STABLE_MS - 1);
    FakeWebSocket.opened[1].drop();
    tick(1999);
    expect(FakeWebSocket.opened.length).toBe(2);
    tick(1);
    expect(FakeWebSocket.opened.length).toBe(3);
    FakeWebSocket.opened[2].open();
    tick(WS_RECONNECT_STABLE_MS);
    FakeWebSocket.opened[2].drop();
    tick(WS_RECONNECT_MIN_MS);
    expect(FakeWebSocket.opened.length).toBe(4);
  }));

  it('does not reopen a lost socket once the tab has logged out, and opens one at the next login', fakeAsync(() => {
    FakeWebSocket.opened[0].drop();
    sessionService.clearAll();
    tick(WS_RECONNECT_MAX_MS);
    expect(FakeWebSocket.opened.length).toBe(1);
    sessionService.setItem('token', 'next-login-token');
    service.connectWebSocket('ws://localhost/rtl/api/ws', '1');
    expect(FakeWebSocket.opened.length).toBe(2);
    FakeWebSocket.opened[1].open();
    expect(JSON.parse(FakeWebSocket.opened[1].sent[0])).toEqual({ type: 'auth', token: 'next-login-token', nodeIndex: '1' });
  }));

  it('opens a socket at the next login after the server closed it for a logout', fakeAsync(() => {
    FakeWebSocket.opened[0].serverClose(1008);
    sessionService.clearAll();
    tick();
    sessionService.setItem('token', 'next-login-token');
    service.connectWebSocket('ws://localhost/rtl/api/ws', '1');
    expect(FakeWebSocket.opened.length).toBe(2);
  }));

  it('does not reopen a lost socket once the tab has closed it', fakeAsync(() => {
    FakeWebSocket.opened[0].drop();
    service.closeConnection();
    tick(WS_RECONNECT_MAX_MS);
    expect(FakeWebSocket.opened.length).toBe(1);
  }));
});
