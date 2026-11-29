import { TestBed } from '@angular/core/testing';
import { RouterTestingModule } from '@angular/router/testing';
import { Router } from '@angular/router';
import { ReplaySubject } from 'rxjs';
import { Store } from '@ngrx/store';
import { provideMockStore } from '@ngrx/store/testing';
import { provideMockActions } from '@ngrx/effects/testing';
import { UserIdleService } from 'angular-user-idle';
import * as sha256 from 'sha256';

import { AppComponent } from './app.component';
import { mockRTLStoreState } from './shared/test-helpers/test-data';
import { mockLoggerService } from './shared/test-helpers/mock-services';
import { CommonService } from './shared/services/common.service';
import { SessionService } from './shared/services/session.service';
import { LoggerService } from './shared/services/logger.service';
import { RTLActions } from './shared/services/consts-enums-functions';
import { fetchRTLConfig, login } from './store/rtl.actions';
import { RTLState } from './store/rtl.state';

describe('AppComponent single sign-on entry', () => {
  const ACCESS_KEY = 'a'.repeat(128);
  const ssoSettings = { type: RTLActions.SET_APPLICATION_SETTINGS, payload: { SSO: { rtlSSO: 1 } } };
  const loginWithAccessKey = login({ payload: { password: sha256(ACCESS_KEY).toString(), defaultPassword: false } });
  let actions: ReplaySubject<any>;
  let component: AppComponent;
  let mockStore: Store<RTLState>;
  let router: Router;
  let session: { [key: string]: string };
  let addressBefore: string;

  const openAt = (query: string) => window.history.replaceState(window.history.state, '', window.location.pathname + query);
  const loginsDispatched = (dispatchSpy: jasmine.Spy) => dispatchSpy.calls.allArgs().filter((args) => args[0].type === RTLActions.LOGIN);

  beforeEach(() => {
    addressBefore = window.location.href;
    session = {};
    actions = new ReplaySubject(1);
    const idle = jasmine.createSpyObj('UserIdleService', ['startWatching', 'stopWatching', 'resetTimer', 'stopTimer', 'onTimerStart', 'onTimeout']);
    idle.onTimerStart.and.returnValue(new ReplaySubject(1));
    idle.onTimeout.and.returnValue(new ReplaySubject(1));
    TestBed.configureTestingModule({
      declarations: [AppComponent],
      imports: [RouterTestingModule],
      providers: [
        { provide: SessionService, useValue: { getItem: (key: string) => session[key], setItem: (key: string, value: string) => { session[key] = value; }, removeItem: (key: string) => { delete session[key]; } } },
        { provide: LoggerService, useClass: mockLoggerService },
        { provide: CommonService, useValue: { setScreenSize: () => { }, setContainerSize: () => { } } },
        { provide: UserIdleService, useValue: idle },
        provideMockStore({ initialState: mockRTLStoreState }),
        provideMockActions(() => actions)
      ]
    });
    // The component is driven through ngOnInit alone; its template is not under test.
    TestBed.overrideComponent(AppComponent, { set: { template: '', styleUrls: [], animations: [] } });
    mockStore = TestBed.inject(Store);
    router = TestBed.inject(Router);
    spyOn(router, 'navigate').and.stub();
  });

  afterEach(() => {
    component?.ngOnDestroy();
    window.history.replaceState(window.history.state, '', addressBefore);
  });

  const start = () => {
    component = TestBed.createComponent(AppComponent).componentInstance;
    component.ngOnInit();
  };

  it('should take the access key out of the address before the first request', () => {
    openAt('?access-key=' + ACCESS_KEY);
    let addressAtFirstFetch = '';
    (spyOn(mockStore, 'dispatch') as jasmine.Spy).and.callFake((action: any) => {
      if (action.type === fetchRTLConfig.type && !addressAtFirstFetch) { addressAtFirstFetch = window.location.href; }
    });

    start();

    expect(addressAtFirstFetch).not.toBe('');
    expect(addressAtFirstFetch).not.toContain(ACCESS_KEY);
    expect(window.location.href).not.toContain(ACCESS_KEY);
    // What is left still says the page was opened from a single sign-on link.
    expect(window.location.search).toBe('?access-key=');
  });

  it('should leave an address without an access key as it is', () => {
    openAt('?tab=1');
    const replaceStateSpy = spyOn(window.history, 'replaceState').and.callThrough();

    start();

    expect(replaceStateSpy).not.toHaveBeenCalled();
    expect(window.location.search).toBe('?tab=1');
  });

  it('should log in with the access key of the link in a tab that has no session', () => {
    openAt('?access-key=' + ACCESS_KEY);
    const dispatchSpy = spyOn(mockStore, 'dispatch').and.stub();
    start();

    actions.next(ssoSettings);

    expect(dispatchSpy).toHaveBeenCalledWith(loginWithAccessKey);
  });

  it('should log in with the access key of the link in a tab that is logged in already, keeping the token it held aside', () => {
    session.token = 'token-of-the-earlier-login';
    openAt('?access-key=' + ACCESS_KEY);
    const dispatchSpy = spyOn(mockStore, 'dispatch').and.stub();
    start();

    actions.next(ssoSettings);

    expect(dispatchSpy).toHaveBeenCalledWith(loginWithAccessKey);
    expect(session.token).toBeUndefined();
    expect(session.earlierToken).toBe('token-of-the-earlier-login');
  });

  it('should give a tab its token back when it is loaded again before the login was answered', () => {
    session.earlierToken = 'token-of-the-earlier-login';
    openAt('?access-key=');
    const tokenAtDispatch: { [type: string]: string } = {};
    (spyOn(mockStore, 'dispatch') as jasmine.Spy).and.callFake((action: any) => { tokenAtDispatch[action.type] = tokenAtDispatch[action.type] || session.token; });

    start();
    actions.next(ssoSettings);

    expect(tokenAtDispatch[fetchRTLConfig.type]).toBe('token-of-the-earlier-login');
    expect(session.token).toBe('token-of-the-earlier-login');
    expect(session.earlierToken).toBeUndefined();
    expect(RTLActions.LOGIN in tokenAtDispatch).toBeFalse();
    expect(router.navigate).not.toHaveBeenCalled();
  });

  it('should keep the token set aside earlier when the tab is opened from another link before it got it back', () => {
    session.earlierToken = 'token-of-the-earlier-login';
    openAt('?access-key=' + ACCESS_KEY);
    const dispatchSpy = spyOn(mockStore, 'dispatch').and.stub();
    start();

    actions.next(ssoSettings);

    expect(dispatchSpy).toHaveBeenCalledWith(loginWithAccessKey);
    expect(session.token).toBeUndefined();
    expect(session.earlierToken).toBe('token-of-the-earlier-login');
  });

  it('should drop a token set aside earlier in a tab that has a token', () => {
    session.token = 'token-of-a-later-login';
    session.earlierToken = 'token-of-the-earlier-login';
    openAt('');
    spyOn(mockStore, 'dispatch').and.stub();

    start();

    expect(session.token).toBe('token-of-a-later-login');
    expect(session.earlierToken).toBeUndefined();
  });

  it('should not use the token a tab held while the login with the access key of the link is due', () => {
    session.token = 'token-of-the-earlier-login';
    openAt('?access-key=' + ACCESS_KEY);
    const tokenAtDispatch: { [type: string]: string } = {};
    (spyOn(mockStore, 'dispatch') as jasmine.Spy).and.callFake((action: any) => { tokenAtDispatch[action.type] = session.token; });
    start();

    actions.next(ssoSettings);

    // The settings fetch sets the node up with the token it finds, and the login replaces it.
    expect(fetchRTLConfig.type in tokenAtDispatch).toBeTrue();
    expect(tokenAtDispatch[fetchRTLConfig.type]).toBeUndefined();
    expect(RTLActions.LOGIN in tokenAtDispatch).toBeTrue();
    expect(tokenAtDispatch[RTLActions.LOGIN]).toBeUndefined();
  });

  it('should leave a logged-in tab its token when the link carries an access key that is too short', () => {
    session.token = 'token-of-the-earlier-login';
    openAt('?access-key=short');
    const dispatchSpy = spyOn(mockStore, 'dispatch').and.stub();
    start();

    expect(session.token).toBe('token-of-the-earlier-login');
    actions.next(ssoSettings);

    expect(loginsDispatched(dispatchSpy).length).toBe(0);
    expect(router.navigate).not.toHaveBeenCalled();
  });

  it('should log in with an access key once, also when the settings arrive again', () => {
    session.token = 'token-of-the-earlier-login';
    openAt('?access-key=' + ACCESS_KEY);
    const dispatchSpy = spyOn(mockStore, 'dispatch').and.stub();
    start();

    actions.next(ssoSettings);
    actions.next(ssoSettings);

    expect(loginsDispatched(dispatchSpy).length).toBe(1);
  });

  it('should not log in again in a logged-in tab opened without an access key', () => {
    session.token = 'token-of-the-earlier-login';
    openAt('');
    const dispatchSpy = spyOn(mockStore, 'dispatch').and.stub();
    start();

    actions.next(ssoSettings);

    expect(loginsDispatched(dispatchSpy).length).toBe(0);
    expect(router.navigate).not.toHaveBeenCalled();
  });

  it('should give a logged-in tab its token back and set its node up when single sign-on is off', () => {
    session.token = 'token-of-a-password-login';
    openAt('?access-key=' + ACCESS_KEY);
    const dispatchSpy = spyOn(mockStore, 'dispatch').and.stub();
    start();
    dispatchSpy.calls.reset();

    actions.next({ type: RTLActions.SET_APPLICATION_SETTINGS, payload: { SSO: { rtlSSO: 0 } } });

    expect(session.token).toBe('token-of-a-password-login');
    expect(session.earlierToken).toBeUndefined();
    expect(dispatchSpy).toHaveBeenCalledOnceWith(fetchRTLConfig());
    expect(router.navigate).not.toHaveBeenCalled();
  });

  it('should show the error page for a link without an access key in a tab that has no session', () => {
    openAt('');
    const dispatchSpy = spyOn(mockStore, 'dispatch').and.stub();
    start();

    actions.next(ssoSettings);

    expect(loginsDispatched(dispatchSpy).length).toBe(0);
    expect(router.navigate).toHaveBeenCalledWith(['./error'], { state: { errorCode: '406', errorMessage: 'Access key too short. It should be at least 32 characters long.' } });
  });
});
