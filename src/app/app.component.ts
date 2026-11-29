import { Component, OnInit, AfterViewInit, OnDestroy, ViewChild, Renderer2 } from '@angular/core';
import { Router, NavigationEnd } from '@angular/router';
import { Breakpoints, BreakpointObserver } from '@angular/cdk/layout';
import { Subject } from 'rxjs';
import { takeUntil, filter } from 'rxjs/operators';

import { Store } from '@ngrx/store';
import { Actions } from '@ngrx/effects';
import { UserIdleService } from 'angular-user-idle';
import * as sha256 from 'sha256';

import { LoggerService } from './shared/services/logger.service';
import { CommonService } from './shared/services/common.service';
import { SessionService } from './shared/services/session.service';
import { AlertTypeEnum, RTLActions, ScreenSizeEnum } from './shared/services/consts-enums-functions';
import { rootAppConfig, rootNodeData, rootSelectedNode } from './store/rtl.selector';
import { RTLConfiguration, GetInfoRoot } from './shared/models/RTLconfig';
import { closeAllDialogs, fetchRTLConfig, login, logout, openAlert } from './store/rtl.actions';
import { routeAnimation } from './shared/animation/route-animation';

import { RTLState } from './store/rtl.state';

@Component({
  standalone: false,
  selector: 'rtl-app',
  templateUrl: './app.component.html',
  styleUrls: ['./app.component.scss'],
  animations: [routeAnimation]
})
export class AppComponent implements OnInit, AfterViewInit, OnDestroy {

  @ViewChild('sideNavigation', { static: false }) sideNavigation: any;
  @ViewChild('sideNavContent', { static: false }) sideNavContent: any;
  public information: GetInfoRoot = {};
  public flgLoading: Array<Boolean | 'error'> = [true]; // 0: Info
  public flgSideNavOpened = true;
  public flgCopied = false;
  public selNode: Node | any;
  public appConfig: RTLConfiguration;
  public accessKey = '';
  public xSmallScreen = false;
  public smallScreen = false;
  public flgSidenavPinned = true;
  public flgLoggedIn = false;
  unSubs: Array<Subject<void>> = [new Subject(), new Subject(), new Subject(), new Subject(), new Subject(), new Subject(), new Subject(), new Subject()];

  constructor(
    private logger: LoggerService, private commonService: CommonService, private store: Store<RTLState>, private actions: Actions,
    private userIdle: UserIdleService, private router: Router, private sessionService: SessionService, private breakpointObserver: BreakpointObserver, private renderer: Renderer2
  ) { }

  ngOnInit() {
    this.router.events.subscribe((evt) => {
      if (!(evt instanceof NavigationEnd)) {
        return;
      }
      document.getElementsByTagName('mat-sidenav-content')[0].scrollTo(0, 0);
    });
    this.breakpointObserver.observe([Breakpoints.XSmall, Breakpoints.TabletPortrait, Breakpoints.Small, Breakpoints.Medium, Breakpoints.Large, Breakpoints.XLarge]).
      pipe(takeUntil(this.unSubs[0])).
      subscribe((matches) => {
        if (matches.breakpoints[Breakpoints.XSmall]) {
          this.commonService.setScreenSize(ScreenSizeEnum.XS);
          this.smallScreen = true;
        } else if (matches.breakpoints[Breakpoints.TabletPortrait]) {
          this.commonService.setScreenSize(ScreenSizeEnum.SM);
          this.smallScreen = true;
        } else if (matches.breakpoints[Breakpoints.Small] || matches.breakpoints[Breakpoints.Medium]) {
          this.commonService.setScreenSize(ScreenSizeEnum.MD);
          this.smallScreen = false;
        } else if (matches.breakpoints[Breakpoints.Large]) {
          this.commonService.setScreenSize(ScreenSizeEnum.LG);
          this.smallScreen = false;
        } else {
          this.commonService.setScreenSize(ScreenSizeEnum.XL);
          this.smallScreen = false;
        }
      });
    // Before the first request, so that none is sent from an address that carries the key.
    this.accessKey = this.takeAccessKey() || '';
    // A tab that is logged in already logs in with the key of the link as a new tab does.
    // Its token is set aside until then, so that its node is not set up with that token
    // while the login is on its way; the tab gets it back if the key is not used or refused.
    // It is kept in the session, so that a tab loaded again before then gets it back here.
    if (this.accessKey.trim().length >= 32) {
      if (this.sessionService.getItem('token')) {
        this.sessionService.setItem('earlierToken', this.sessionService.getItem('token'));
        this.sessionService.removeItem('token');
      }
    } else if (this.sessionService.getItem('earlierToken')) {
      if (!this.sessionService.getItem('token')) { this.sessionService.setItem('token', this.sessionService.getItem('earlierToken')); }
      this.sessionService.removeItem('earlierToken');
    }
    this.store.dispatch(fetchRTLConfig());
    this.store.select(rootSelectedNode).pipe(takeUntil(this.unSubs[1])).subscribe((selNode) => {
      if (!this.sessionService.getItem('token')) {
        this.flgLoggedIn = false;
        this.flgLoading[0] = false;
      } else {
        this.flgLoggedIn = true;
        this.userIdle.startWatching();
      }
      this.selNode = selNode;
    });
    this.store.select(rootAppConfig).pipe(takeUntil(this.unSubs[2])).subscribe((appConfig) => { this.appConfig = appConfig; });
    this.store.select(rootNodeData).pipe(takeUntil(this.unSubs[3])).subscribe((nodeData) => {
      this.information = nodeData;
      this.flgLoading[0] = !(this.information.identity_pubkey);
      this.logger.info(this.information);
    });
    if (this.sessionService.getItem('defaultPassword') === 'true') {
      this.flgSideNavOpened = false;
    }
    this.actions.pipe(
      takeUntil(this.unSubs[4]),
      filter((action) => action.type === RTLActions.SET_APPLICATION_SETTINGS || action.type === RTLActions.LOGIN || action.type === RTLActions.LOGOUT)).
      subscribe((action: (any)) => {
        if (action.type === RTLActions.SET_APPLICATION_SETTINGS) {
          // An access key is good for one login, and the settings arrive again after it.
          const accessKey = this.accessKey;
          // The token set aside in ngOnInit, if these are the first settings of a tab opened with a key.
          const earlierToken = accessKey ? this.sessionService.getItem('earlierToken') : '';
          this.accessKey = '';
          if (earlierToken && !+action.payload.SSO.rtlSSO) {
            // Without single sign-on an access key means nothing: the tab goes on with its session.
            this.sessionService.setItem('token', earlierToken);
            this.sessionService.removeItem('earlierToken');
            this.store.dispatch(fetchRTLConfig());
          } else if (!this.sessionService.getItem('token')) {
            if (!!action.payload.disableAuth) {
              this.store.dispatch(login({ payload: { password: 'disabledAuth', defaultPassword: false } }));
            } else if (+action.payload.SSO.rtlSSO) {
              if (!accessKey || accessKey.trim().length < 32) {
                this.router.navigate(['./error'], { state: { errorCode: '406', errorMessage: 'Access key too short. It should be at least 32 characters long.' } });
              } else {
                this.store.dispatch(login({ payload: { password: sha256(accessKey).toString(), defaultPassword: false } }));
              }
            } else {
              this.router.navigate(['./login'], { state: { logoutReason: 'Access key too short. It should be at least 32 characters long.' } });
            }
          }
        }
        if (action.type === RTLActions.LOGIN) {
          this.flgLoggedIn = true;
          this.userIdle.startWatching();
          this.userIdle.resetTimer();
          setTimeout(() => {
            this.commonService.setContainerSize(this.sideNavContent.elementRef.nativeElement.clientWidth, this.sideNavContent.elementRef.nativeElement.clientHeight);
          }, 1000);
        }
        if (action.type === RTLActions.LOGOUT) {
          this.flgLoggedIn = false;
          this.userIdle.stopWatching();
          this.userIdle.stopTimer();
        }
      });
    this.userIdle.onTimerStart().pipe(takeUntil(this.unSubs[5])).subscribe((count) => {
      this.logger.info('Counting Down: ' + (11 - count));
    });
    this.userIdle.onTimeout().pipe(takeUntil(this.unSubs[6])).subscribe(() => {
      this.logger.info('Time Out!');
      if (this.sessionService.getItem('token')) {
        this.flgLoggedIn = false;
        this.logger.warn('Time limit exceeded for session inactivity.');
        this.store.dispatch(closeAllDialogs());
        this.store.dispatch(openAlert({
          payload: {
            data: {
              type: AlertTypeEnum.WARNING,
              alertTitle: 'Logging out',
              titleMessage: 'Time limit exceeded for session inactivity.'
            }
          }
        }));
        this.store.dispatch(logout({ payload: 'Logging Out. Time limit exceeded for session inactivity.' }));
      }
    });
    if (this.sessionService.getItem('defaultPassword') === 'true') {
      this.flgSideNavOpened = false;
    }
  }

  // Reads the access key of a single sign-on link and takes it out of the address, in the
  // address bar and in the tab's history. The parameter stays, without a value: the page
  // opened after the login is chosen by it (initializeRemainingData in the LND, CLN and
  // Eclair effects).
  private takeAccessKey() {
    const url = window.location.href;
    if (!url.includes('access-key=')) { return null; }
    const keyStart = url.lastIndexOf('access-key=') + 11;
    const accessKey = url.substring(keyStart).trim();
    if (accessKey) { window.history.replaceState(window.history.state, '', url.substring(0, keyStart)); }
    return accessKey;
  }

  ngAfterViewInit() {
    if (this.smallScreen || !this.flgLoggedIn) {
      this.sideNavigation.close();
    }
    this.commonService.setContainerSize(this.sideNavContent.elementRef.nativeElement.clientWidth, this.sideNavContent.elementRef.nativeElement.clientHeight);
  }

  sideNavToggle() {
    this.flgSideNavOpened = !this.flgSideNavOpened;
    this.sideNavigation.toggle();
  }

  onNavigationClicked(event: any) {
    if (this.smallScreen) {
      this.flgSideNavOpened = !this.flgSideNavOpened;
      this.sideNavigation.close();
    }
  }

  backdropClicked() {
    if (!this.flgSidenavPinned || this.smallScreen) {
      this.flgSideNavOpened = !this.flgSideNavOpened;
      this.sideNavigation.close();
    }
  }

  copiedText(payload: string) {
    this.flgCopied = true;
    setTimeout(() => {
      this.flgCopied = false;
    }, 5000);
    this.logger.info('Copied Text: ' + payload);
  }

  ngOnDestroy() {
    this.unSubs.forEach((unsub) => {
      unsub.next();
      unsub.complete();
    });
  }

}
