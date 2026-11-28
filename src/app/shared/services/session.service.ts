import { Injectable, OnDestroy } from '@angular/core';
import { Subject, Observable, of } from 'rxjs';
import { filter, map, take, timeout } from 'rxjs/operators';

// How long a tab waits for the token another tab hands it before it gives up on it.
export const TOKEN_HANDOFF_WAIT_MS = 1000;

@Injectable()
export class SessionService implements OnDestroy {

  private sessionSub = new Subject<any>();
  private passwordChangedSub = new Subject<void>();
  // The tabs of a browser share its session cookie, but each keeps its own token. A password
  // change ends every earlier token, so the tab that made it hands the new one to the others.
  // The channel is per base path, as each RTL behind one origin has its own session.
  private tokenChannel = (typeof BroadcastChannel !== 'undefined') ? new BroadcastChannel('rtl-session-token:' + new URL(document.baseURI).pathname) : null;

  constructor() {
    if (this.tokenChannel) {
      this.tokenChannel.onmessage = (event) => {
        // Only a logged-in tab takes it; a logged-out one has a login of its own to do.
        // A token is handed over only after a password change, which also clears a reset still due.
        if (typeof event.data === 'string' && event.data !== '' && this.getItem('token')) {
          const passwordChangeWasDue = this.getItem('defaultPassword') === 'true';
          this.setItem('defaultPassword', false);
          this.setItem('token', event.data);
          if (passwordChangeWasDue) { this.passwordChangedSub.next(); }
        }
      };
    }
  }

  watchSession(): Observable<any> {
    return this.sessionSub.asObservable();
  }

  getItem(key) {
    return sessionStorage.getItem(key);
  }

  getAllItems() {
    return sessionStorage;
  }

  setItem(key: string, data: any) {
    sessionStorage.setItem(key, data);
    this.sessionSub.next(sessionStorage);
  }

  removeItem(key) {
    sessionStorage.removeItem(key);
    this.sessionSub.next(sessionStorage);
  }

  clearAll() {
    sessionStorage.clear();
    this.sessionSub.next(sessionStorage);
  }

  // Emits when another tab made the password change this tab was waiting for, once this tab
  // holds the token handed to it. Until then the tab has the login configuration only.
  passwordChangeCompleted(): Observable<void> {
    return this.passwordChangedSub.asObservable();
  }

  shareToken(token: string) {
    if (this.tokenChannel) { this.tokenChannel.postMessage(token); }
  }

  // The tab's token if it is no longer the given one, waiting briefly for one to be handed over;
  // null if none arrives.
  tokenReplacing(previousToken: string): Observable<string | null> {
    return this.nextToken(previousToken).pipe(timeout({ first: TOKEN_HANDOFF_WAIT_MS, with: () => of(null) }));
  }

  // The tab's token once it is no longer the given one, however long that takes; null if the tab
  // logs out first.
  nextToken(previousToken: string): Observable<string | null> {
    const current = this.getItem('token');
    if (current && current !== previousToken) { return of(current); }
    return this.watchSession().pipe(
      map(() => this.getItem('token')),
      filter((token) => token !== previousToken),
      take(1),
      map((token) => token || null));
  }

  ngOnDestroy() {
    if (this.tokenChannel) { this.tokenChannel.close(); }
  }

}
