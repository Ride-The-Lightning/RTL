import { Injectable, OnDestroy } from '@angular/core';
import { BehaviorSubject, Subject } from 'rxjs';
import { take, takeUntil } from 'rxjs/operators';
import { WebSocketSubject } from 'rxjs/webSocket';

import { LoggerService } from '../../shared/services/logger.service';
import { SessionService } from './session.service';

const WS_SUBPROTOCOL = 'rtl';
// The close code the server ends a socket with when its session or token is no longer valid.
const WS_CLOSE_SESSION_ENDED = 1008;
// The wait before reopening a socket that closed for any other reason: 1 s, doubling after each
// attempt up to 60 s, and back to 1 s once a socket has stayed open for 10 s.
export const WS_RECONNECT_MIN_MS = 1000;
export const WS_RECONNECT_MAX_MS = 60000;
export const WS_RECONNECT_STABLE_MS = 10000;

@Injectable()
export class WebSocketClientService implements OnDestroy {

  public clWSMessages: BehaviorSubject<any> = new BehaviorSubject(null);
  public eclWSMessages: BehaviorSubject<any> = new BehaviorSubject(null);
  public lndWSMessages: BehaviorSubject<any> = new BehaviorSubject(null);
  private wsUrl = '';
  private nodeIndex = '';
  private socket: WebSocketSubject<any> | null;
  private reconnectDelayMs = WS_RECONNECT_MIN_MS;
  private reconnectTimeout: any = null;
  private socketOpenedAt = 0;
  private unSubs: Array<Subject<void>> = [new Subject(), new Subject(), new Subject(), new Subject(), new Subject(), new Subject(), new Subject(), new Subject(), new Subject(), new Subject(), new Subject(), new Subject(), new Subject()];

  constructor(private logger: LoggerService, private sessionService: SessionService) { }

  connectWebSocket(finalWSUrl: string, nodeIndex: string) {
    // A node switch keeps the open socket (the server moves it to the new node), so keep the
    // node it names for when it reopens.
    this.wsUrl = finalWSUrl;
    this.nodeIndex = nodeIndex;
    if (!this.socket || this.socket.closed) {
      this.logger.info('Websocket Url: ' + this.wsUrl);
      const token = this.sessionService.getItem('token') || '';
      const socket: WebSocketSubject<any> = new WebSocketSubject({
        url: finalWSUrl,
        protocol: WS_SUBPROTOCOL,
        openObserver: {
          next: () => {
            if (this.socket === socket) {
              socket.next({ type: 'auth', token: token, nodeIndex: this.nodeIndex });
              this.socketOpenedAt = Date.now();
            }
          }
        },
        closeObserver: { next: (event: CloseEvent) => this.onSocketClose(socket, token, event) }
      });
      this.socket = socket;
      this.subscribeToMessages();
    }
  }

  // The server ends a socket with 1008 when its session or token has ended; it reopens with the
  // next token handed to the tab. A socket that closed for any other reason (a network error, a
  // proxy or server restart) reopens with the token the tab holds, after a growing wait.
  private onSocketClose(socket: WebSocketSubject<any>, token: string, event: CloseEvent) {
    if (this.socket !== socket) { return; }
    if (this.socketOpenedAt && (Date.now() - this.socketOpenedAt) >= WS_RECONNECT_STABLE_MS) { this.reconnectDelayMs = WS_RECONNECT_MIN_MS; }
    this.socketOpenedAt = 0;
    if (event && event.code === WS_CLOSE_SESSION_ENDED) {
      this.reopenWithNewToken(socket, token);
    } else {
      this.reopenAfterDelay(socket);
    }
  }

  private reopenAfterDelay(socket: WebSocketSubject<any>) {
    if (this.reconnectTimeout) { return; }
    const delay = this.reconnectDelayMs;
    this.reconnectDelayMs = Math.min(delay * 2, WS_RECONNECT_MAX_MS);
    this.reconnectTimeout = setTimeout(() => {
      this.reconnectTimeout = null;
      if (this.socket !== socket) { return; }
      // A logged-out tab opens a socket at its next login instead.
      this.socket = null;
      if (this.sessionService.getItem('token')) {
        this.logger.info('Reconnecting Web Socket.');
        this.connectWebSocket(this.wsUrl, this.nodeIndex);
      }
    }, delay);
  }

  // A password change, in this tab or another of the browser, ends the token the socket opened
  // with and the server closes it. Reopen it with the token handed to this tab, whenever that
  // arrives; a closed socket holds up no request, so it can wait.
  private reopenWithNewToken(socket: WebSocketSubject<any>, token: string) {
    if (this.socket !== socket) { return; }
    this.sessionService.nextToken(token).pipe(take(1)).subscribe((newToken) => {
      if (this.socket === socket) {
        // A logged-out tab opens a socket at its next login instead.
        this.socket = null;
        if (newToken) { this.connectWebSocket(this.wsUrl, this.nodeIndex); }
      }
    });
  }

  closeConnection() {
    if (this.reconnectTimeout) {
      clearTimeout(this.reconnectTimeout);
      this.reconnectTimeout = null;
    }
    this.reconnectDelayMs = WS_RECONNECT_MIN_MS;
    if (this.socket) {
      const socket = this.socket;
      this.socket = null;
      socket.complete();
    }
  }

  private subscribeToMessages() {
    this.socket?.pipe(takeUntil(this.unSubs[1])).subscribe({
      next: (msg) => {
        msg = (typeof msg === 'string') ? JSON.parse(msg) : msg;
        if (msg.error) {
          this.handleError(msg.error);
        } else {
          this.logger.info('Next Message from WS:' + JSON.stringify(msg));
          switch (msg.source) {
            case 'LND':
              this.lndWSMessages.next(msg);
              break;
            case 'CLN':
              this.clWSMessages.next(msg);
              break;
            case 'ECL':
              this.eclWSMessages.next(msg);
              break;
            default:
              break;
          }
        }
      },
      // The socket closes after an error, and its close reopens it.
      error: (err) => this.handleError(err),
      complete: () => { this.logger.info('Web Socket Closed'); }
    });
  }

  // The message streams outlive the socket: an error is logged and the streams carry on with the
  // messages of the socket that replaces it.
  private handleError(err) {
    this.logger.error(err);
  }

  ngOnDestroy() {
    this.closeConnection();
    this.clWSMessages.next(null);
    this.clWSMessages.complete();
    this.eclWSMessages.next(null);
    this.eclWSMessages.complete();
    this.lndWSMessages.next(null);
    this.lndWSMessages.complete();
  }

}
