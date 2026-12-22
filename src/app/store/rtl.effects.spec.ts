import { NgZone } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { RouterTestingModule } from '@angular/router/testing';
import { HttpClient } from '@angular/common/http';
import { Router } from '@angular/router';
import { HttpClientTestingModule, HttpTestingController } from '@angular/common/http/testing';
import { BrowserAnimationsModule } from '@angular/platform-browser/animations';
import { OverlayContainer } from '@angular/cdk/overlay';
import { MatDialogRef } from '@angular/material/dialog';
import { MatSnackBar } from '@angular/material/snack-bar';
import { ReplaySubject, throwError } from 'rxjs';
import { Store } from '@ngrx/store';
import { provideMockStore } from '@ngrx/store/testing';
import { provideMockActions } from '@ngrx/effects/testing';

import { SharedModule } from '../shared/shared.module';
import { mockActionsData, mockResponseData, mockRTLStoreState } from '../shared/test-helpers/test-data';
import { mockDataService, mockLoggerService, mockSessionService, mockMatDialogRef } from '../shared/test-helpers/mock-services';
import { ThemeOverlay } from '../shared/theme/overlay-container/theme-overlay';
import { CommonService } from '../shared/services/common.service';
import { SessionService } from '../shared/services/session.service';
import { LoggerService } from '../shared/services/logger.service';
import { DataService } from '../shared/services/data.service';
import { WebSocketClientService } from '../shared/services/web-socket.service';
import { ErrorMessageComponent } from '../shared/components/data-modal/error-message/error-message.component';
import { API_END_POINTS, APICallStatusEnum, AuthenticateWith, CURRENCY_UNITS, RTLActions, UI_MESSAGES } from '../shared/services/consts-enums-functions';

import { RTLEffects } from './rtl.effects';
import { RTLState } from './rtl.state';
import { updateRootAPICallStatus, openSpinner, closeSpinner, openAlert, resetRootStore, fetchRTLConfig, openSnackBar, fetchFile, login, isAuthorized, updateNodeSettings, setSelectedNodeSettings, closeAllDialogs, logout } from './rtl.actions';
import { rootAppConfig } from './rtl.selector';
import { resetLNDStore, fetchInfoLND, fetchPageSettings as fetchPageSettingsLND } from '../lnd/store/lnd.actions';
import { resetCLNStore, fetchInfoCLN, fetchPageSettings as fetchPageSettingsCLN } from '../cln/store/cln.actions';
import { resetECLStore, fetchInfoECL, fetchPageSettings as fetchPageSettingsECL } from '../eclair/store/ecl.actions';

describe('RTL Root Effects', () => {
  let actions: ReplaySubject<any>;
  let effects: RTLEffects;
  let mockStore: Store<RTLState>;
  let snackBar: MatSnackBar;
  let router: Router;
  let container: any;
  let httpClient: HttpClient;
  let httpTestingController: HttpTestingController;

  beforeEach(() => {
    window.jasmine.DEFAULT_TIMEOUT_INTERVAL = 100000;
    TestBed.configureTestingModule({
      imports: [
        BrowserAnimationsModule,
        SharedModule,
        RouterTestingModule,
        HttpClientTestingModule
      ],
      providers: [
        RTLEffects, CommonService, HttpClient, WebSocketClientService,
        { provide: SessionService, useClass: mockSessionService },
        { provide: LoggerService, useClass: mockLoggerService },
        { provide: MatDialogRef, useClass: mockMatDialogRef },
        { provide: DataService, useClass: mockDataService },
        { provide: OverlayContainer, useClass: ThemeOverlay },
        provideMockStore({ initialState: mockRTLStoreState, selectors: [] }),
        provideMockActions(() => actions)
      ]
    });
    effects = TestBed.inject(RTLEffects);
    mockStore = TestBed.inject(Store);
    snackBar = TestBed.inject(MatSnackBar);
    router = TestBed.inject(Router);
    httpClient = TestBed.inject(HttpClient);
    httpTestingController = TestBed.inject(HttpTestingController);
    container = document.createElement('div');
    container.id = 'rtl-container';
    document.body.appendChild(container);
  });

  it('should be created', async () => {
    expect(effects).toBeTruthy();
  });

  it('should dispatch set selected node', (done) => {
    const storeDispatchSpy = spyOn(mockStore, 'dispatch').and.callThrough();
    actions = new ReplaySubject(1);
    const setSelectedNodeAction = {
      type: RTLActions.SET_SELECTED_NODE,
      payload: { uiMessage: UI_MESSAGES.UPDATE_SELECTED_NODE, prevLnNodeIndex: -1, currentLnNode: mockActionsData.setSelectedNode, isInitialSetup: false }
    };
    actions.next(setSelectedNodeAction);
    const sub = effects.setSelectedNode.subscribe((setSelectedNodeResponse) => {
      expect(setSelectedNodeResponse).toEqual({ type: RTLActions.VOID });
      expect(storeDispatchSpy.calls.all()[0].args[0]).toEqual(openSpinner({ payload: UI_MESSAGES.UPDATE_SELECTED_NODE }));
      expect(storeDispatchSpy.calls.all()[1].args[0]).toEqual(updateRootAPICallStatus({ payload: { action: 'UpdateSelNode', status: APICallStatusEnum.INITIATED } }));
      expect(storeDispatchSpy.calls.all()[2].args[0]).toEqual(updateRootAPICallStatus({ payload: { action: 'UpdateSelNode', status: APICallStatusEnum.COMPLETED } }));
      expect(storeDispatchSpy.calls.all()[3].args[0]).toEqual(closeSpinner({ payload: UI_MESSAGES.UPDATE_SELECTED_NODE }));
      expect(storeDispatchSpy.calls.all()[4].args[0]).toEqual(resetRootStore({ payload: mockActionsData.setSelectedNode }));
      expect(storeDispatchSpy.calls.all()[5].args[0]).toEqual(resetLNDStore());
      expect(storeDispatchSpy.calls.all()[6].args[0]).toEqual(resetCLNStore());
      expect(storeDispatchSpy.calls.all()[7].args[0]).toEqual(resetECLStore());
      expect(storeDispatchSpy.calls.all()[8].args[0]).toEqual(fetchPageSettingsLND());
      expect(storeDispatchSpy.calls.all()[9].args[0]).toEqual(fetchInfoLND({ payload: { loadPage: 'HOME' } }));
      expect(storeDispatchSpy).toHaveBeenCalledTimes(10);
      done();
      setTimeout(() => sub.unsubscribe());
    });
    const req = httpTestingController.expectOne(API_END_POINTS.CONF_API + '/updateSelNode/1/-1');
    const expectedResponse = mockResponseData.setSelectedNodeSuccess;
    req.flush(expectedResponse);
    expect(req.request.method).toEqual('POST');
  });

  it('should set selected node locally without calling the server when logged out', (done) => {
    const sessionService = TestBed.inject(SessionService);
    spyOn(sessionService, 'getItem').and.returnValue(null);
    const storeDispatchSpy = spyOn(mockStore, 'dispatch').and.callThrough();
    actions = new ReplaySubject(1);
    const setSelectedNodeAction = {
      type: RTLActions.SET_SELECTED_NODE,
      payload: { uiMessage: UI_MESSAGES.NO_SPINNER, prevLnNodeIndex: -1, currentLnNode: mockActionsData.setSelectedNode, isInitialSetup: true }
    };
    actions.next(setSelectedNodeAction);
    const sub = effects.setSelectedNode.subscribe((setSelectedNodeResponse) => {
      expect(setSelectedNodeResponse).toEqual({ type: RTLActions.VOID });
      httpTestingController.expectNone(API_END_POINTS.CONF_API + '/updateSelNode/1/-1');
      expect(storeDispatchSpy.calls.all()[0].args[0]).toEqual(openSpinner({ payload: UI_MESSAGES.NO_SPINNER }));
      expect(storeDispatchSpy.calls.all()[1].args[0]).toEqual(updateRootAPICallStatus({ payload: { action: 'UpdateSelNode', status: APICallStatusEnum.INITIATED } }));
      expect(storeDispatchSpy.calls.all()[2].args[0]).toEqual(updateRootAPICallStatus({ payload: { action: 'UpdateSelNode', status: APICallStatusEnum.COMPLETED } }));
      expect(storeDispatchSpy.calls.all()[3].args[0]).toEqual(closeSpinner({ payload: UI_MESSAGES.NO_SPINNER }));
      expect(storeDispatchSpy.calls.all()[4].args[0]).toEqual(resetRootStore({ payload: mockActionsData.setSelectedNode }));
      // The store's selNode must be a copy: the node handed in is an element of appConfig.nodes.
      expect((storeDispatchSpy.calls.all()[4].args[0] as any).payload).not.toBe(mockActionsData.setSelectedNode);
      expect(storeDispatchSpy.calls.all()[7].args[0]).toEqual(resetECLStore());
      // No token, so no node data is fetched: the reset actions are the last ones.
      expect(storeDispatchSpy).toHaveBeenCalledTimes(8);
      done();
      setTimeout(() => sub.unsubscribe());
    });
  });

  it('should throw error on dispatch set selected node', (done) => {
    const storeDispatchSpy = spyOn(mockStore, 'dispatch').and.callThrough();
    const httpClientSpy = spyOn(httpClient, 'post').and.returnValue(throwError(() => mockResponseData.error));
    actions = new ReplaySubject(1);
    const setSelectedNodeAction = {
      type: RTLActions.SET_SELECTED_NODE,
      payload: { uiMessage: UI_MESSAGES.UPDATE_SELECTED_NODE, prevLnNodeIndex: -1, currentLnNode: mockActionsData.setSelectedNode, isInitialSetup: false }
    };
    actions.next(setSelectedNodeAction);
    const sub = effects.setSelectedNode.subscribe((setSelectedNodeResponse: any) => {
      expect(setSelectedNodeResponse).toEqual({ type: RTLActions.VOID });
      expect(storeDispatchSpy.calls.all()[0].args[0]).toEqual(openSpinner({ payload: UI_MESSAGES.UPDATE_SELECTED_NODE }));
      expect(storeDispatchSpy.calls.all()[1].args[0]).toEqual(updateRootAPICallStatus({ payload: { action: 'UpdateSelNode', status: APICallStatusEnum.INITIATED } }));
      expect(storeDispatchSpy.calls.all()[2].args[0]).toEqual(closeSpinner({ payload: UI_MESSAGES.UPDATE_SELECTED_NODE }));
      expect(storeDispatchSpy.calls.all()[3].args[0]).toEqual(openAlert({ payload: { data: { type: 'ERROR', alertTitle: 'Update Selected Node Failed!', message: { code: '500', message: 'Request Failed. ', URL: API_END_POINTS.CONF_API + '/updateSelNode' }, component: ErrorMessageComponent } } }));
      expect(storeDispatchSpy.calls.all()[4].args[0]).toEqual(updateRootAPICallStatus({ payload: { action: 'UpdateSelNode', status: APICallStatusEnum.ERROR, statusCode: '500', message: 'Request Failed. ', URL: API_END_POINTS.CONF_API + '/updateSelNode' } }));
      expect(storeDispatchSpy).toHaveBeenCalledTimes(5);
      done();
      setTimeout(() => sub.unsubscribe());
    });
  });

  it('should refresh application settings after default password login', () => {
    const storeDispatchSpy = spyOn(mockStore, 'dispatch').and.callThrough();
    const routerNavigateSpy = spyOn(router, 'navigate').and.stub();

    effects.setLoggedInDetails(true, { token: 'test-token' });

    expect(storeDispatchSpy.calls.all()[0].args[0]).toEqual(fetchRTLConfig());
    expect(storeDispatchSpy.calls.all()[1].args[0]).toEqual(openSnackBar({ payload: 'Reset your password.' }));
    expect(routerNavigateSpy).toHaveBeenCalledWith(['/settings/auth']);
  });

  it('should store application settings when selected node index is missing from config', (done) => {
    const storeDispatchSpy = spyOn(mockStore, 'dispatch').and.callThrough();
    actions = new ReplaySubject(1);
    const appConfig = {
      ...mockRTLStoreState.root.appConfig,
      SSO: { rtlSSO: 0, logoutRedirectLink: '/rtl/login' },
      secret2FA: '',
      allowPasswordUpdate: true,
      disableAuth: false,
      selectedNodeIndex: 99
    };
    actions.next({ type: RTLActions.FETCH_APPLICATION_SETTINGS });
    const sub = effects.appConfigFetch.subscribe((appConfigResponse) => {
      expect(appConfigResponse).toEqual({ type: RTLActions.SET_APPLICATION_SETTINGS, payload: appConfig });
      const setSelectedNodeAction = storeDispatchSpy.calls.all().find((call) => (call.args[0] as any).type === RTLActions.SET_SELECTED_NODE)?.args[0] as any;
      expect(setSelectedNodeAction).toBeTruthy();
      expect(setSelectedNodeAction.payload.currentLnNode.index).toEqual(appConfig.nodes[0].index);
      done();
      setTimeout(() => sub.unsubscribe());
    });
    const req = httpTestingController.expectOne(API_END_POINTS.CONF_API);
    req.flush(appConfig);
    expect(req.request.method).toEqual('GET');
  });

  // Flushes the given config through appConfigFetch and returns the node it selected.
  const selectedNodeFor = (appConfig: any, done: (node: any, response: any) => void) => {
    const storeDispatchSpy = spyOn(mockStore, 'dispatch').and.callThrough();
    actions = new ReplaySubject(1);
    actions.next({ type: RTLActions.FETCH_APPLICATION_SETTINGS });
    const sub = effects.appConfigFetch.subscribe((response) => {
      const setSelectedNodeAction = storeDispatchSpy.calls.all().find((call) => (call.args[0] as any).type === RTLActions.SET_SELECTED_NODE)?.args[0] as any;
      done(setSelectedNodeAction?.payload.currentLnNode, response);
      setTimeout(() => sub.unsubscribe());
    });
    httpTestingController.expectOne(API_END_POINTS.CONF_API).flush(appConfig);
  };

  const twoNodeConfig = (indexes: any[], selectedNodeIndex: any) => {
    const base = mockRTLStoreState.root.appConfig;
    return {
      ...base, SSO: { rtlSSO: 0, logoutRedirectLink: '/rtl/login' }, secret2FA: '', allowPasswordUpdate: true, disableAuth: false, selectedNodeIndex,
      nodes: indexes.map((index, i) => ({ ...JSON.parse(JSON.stringify(base.nodes[0])), index, lnNode: 'Node ' + i }))
    };
  };

  it('should select the node whose index is 0 when it is the selected one', (done) => {
    selectedNodeFor(twoNodeConfig([1, 0], 0), (node, response) => {
      expect(node.lnNode).toEqual('Node 1');
      expect(response.type).toEqual(RTLActions.SET_APPLICATION_SETTINGS);
      done();
    });
  });

  it('should match the selected node when the config carries indexes as strings', (done) => {
    selectedNodeFor(twoNodeConfig(['1', '2'], '2'), (node, response) => {
      expect(node.lnNode).toEqual('Node 1');
      expect(response.type).toEqual(RTLActions.SET_APPLICATION_SETTINGS);
      done();
    });
  });

  it('should store application settings when a node has no settings object', (done) => {
    const appConfig = twoNodeConfig([1, 2], 1);
    delete (appConfig.nodes[1] as any).settings;
    selectedNodeFor(appConfig, (node, response) => {
      expect(node.lnNode).toEqual('Node 0');
      expect(response.type).toEqual(RTLActions.SET_APPLICATION_SETTINGS);
      expect((response as any).payload.nodes.length).toEqual(2);
      done();
    });
  });

  it('should give the selected node a settings object when the config has none for it', (done) => {
    const appConfig = twoNodeConfig([1, 2], 2);
    delete (appConfig.nodes[1] as any).settings;
    selectedNodeFor(appConfig, (node, response) => {
      expect(node.lnNode).toEqual('Node 1');
      expect(Array.isArray(node.settings.currencyUnits)).toBeTrue();
      expect(response.type).toEqual(RTLActions.SET_APPLICATION_SETTINGS);
      done();
    });
  });

  it('should initialize a node that arrives without a settings object', () => {
    const storeDispatchSpy = spyOn(mockStore, 'dispatch').and.callThrough();
    const node: any = { index: 1, lnNode: 'Node 1', lnImplementation: 'LND' };
    expect(() => effects.initializeNode(node, true)).not.toThrow();
    const reset = storeDispatchSpy.calls.all().find((call) => (call.args[0] as any).type === resetRootStore.type)?.args[0] as any;
    expect(Array.isArray(reset.payload.settings.currencyUnits)).toBeTrue();
  });

  it('should fetch application settings again after a failed fetch', (done) => {
    spyOn(effects, 'handleErrorWithAlert').and.stub();
    actions = new ReplaySubject(1);
    const emitted: any[] = [];
    const sub = effects.appConfigFetch.subscribe((response) => {
      emitted.push(response);
      if (emitted.length === 2) {
        expect(emitted[0].type).toEqual(RTLActions.VOID);
        expect(emitted[1].type).toEqual(RTLActions.SET_APPLICATION_SETTINGS);
        done();
        setTimeout(() => sub.unsubscribe());
      }
    });
    actions.next({ type: RTLActions.FETCH_APPLICATION_SETTINGS });
    httpTestingController.expectOne(API_END_POINTS.CONF_API).flush({ message: 'failed' }, { status: 500, statusText: 'Internal Server Error' });
    actions.next({ type: RTLActions.FETCH_APPLICATION_SETTINGS });
    httpTestingController.expectOne(API_END_POINTS.CONF_API).flush(twoNodeConfig([1, 2], 1));
  });

  it('should cancel a pending application settings fetch when a newer one starts, and close its spinner', (done) => {
    const storeDispatchSpy = spyOn(mockStore, 'dispatch').and.callThrough();
    actions = new ReplaySubject(1);
    const emitted: any[] = [];
    const sub = effects.appConfigFetch.subscribe((response) => {
      emitted.push(response);
      const closes = storeDispatchSpy.calls.all().filter((call) => (call.args[0] as any).type === RTLActions.CLOSE_SPINNER && (call.args[0] as any).payload === UI_MESSAGES.GET_RTL_CONFIG);
      // One close for the cancelled request; the answered one closes its own when it completes.
      expect(closes.length).toEqual(1);
      expect(emitted.length).toEqual(1);
      expect(response.type).toEqual(RTLActions.SET_APPLICATION_SETTINGS);
      done();
      setTimeout(() => sub.unsubscribe());
    });
    actions.next({ type: RTLActions.FETCH_APPLICATION_SETTINGS });
    actions.next({ type: RTLActions.FETCH_APPLICATION_SETTINGS });
    const requests = httpTestingController.match(API_END_POINTS.CONF_API);
    expect(requests.length).toEqual(2);
    expect(requests[0].cancelled).toBeTrue();
    requests[1].flush(twoNodeConfig([1, 2], 1));
  });

  it('should open snack bar', (done) => {
    const snackBarOpenSpy = spyOn(snackBar, 'open').and.callThrough();
    actions = new ReplaySubject(1);
    const openSnackBarAction = {
      type: RTLActions.OPEN_SNACK_BAR,
      payload: 'Testing the snackbar open effect...'
    };
    actions.next(openSnackBarAction);
    const sub = effects.openSnackBar.subscribe((openSnackBarResponse) => {
      expect(openSnackBarResponse).toBeUndefined();
      expect(snackBarOpenSpy).toHaveBeenCalledWith(openSnackBarAction.payload);
      expect(snackBarOpenSpy).toHaveBeenCalledTimes(1);
      done();
      setTimeout(() => sub.unsubscribe());
    });
  });

  // A value that goes into the query of a request URL is one value of it, whatever it contains.
  it('should send the channel point and the path of a backup file as one query value each', () => {
    const value = 'ab/../cd?e=f&g=h#i';
    actions = new ReplaySubject(1);
    actions.next(fetchFile({ payload: { channelPoint: value, path: value } }));
    const sub = effects.fetchFile.subscribe();
    const req = httpTestingController.expectOne(() => true);
    req.flush('');
    sub.unsubscribe();
    const url = new URL(req.request.urlWithParams, 'http://localhost:3000/rtl/');
    expect(url.pathname).toBe('/rtl/api/conf/file');
    expect(Array.from(url.searchParams.entries())).toEqual([['channel', value], ['path', value]]);
  });

  it('should hand the token returned by a password change to the other tabs', (done) => {
    const sessionService = TestBed.inject(SessionService);
    const shareTokenSpy = spyOn(sessionService, 'shareToken');
    actions = new ReplaySubject(1);
    actions.next({ type: RTLActions.RESET_PASSWORD, payload: { currPassword: 'old', newPassword: 'new' } });
    const sub = effects.resetPassword.subscribe((resetPasswordResponse) => {
      expect(resetPasswordResponse).toEqual({ type: RTLActions.RESET_PASSWORD_RES, payload: 'new-token' });
      expect(shareTokenSpy).toHaveBeenCalledOnceWith('new-token');
      done();
      setTimeout(() => sub.unsubscribe());
    });
    const req = httpTestingController.expectOne(API_END_POINTS.AUTHENTICATE_API + '/reset');
    req.flush({ token: 'new-token' });
  });

  it('should keep to the password page when the login reply asks for a password change', () => {
    const sessionService = TestBed.inject(SessionService);
    const setItemSpy = spyOn(sessionService, 'setItem').and.callThrough();
    const storeDispatchSpy = spyOn(mockStore, 'dispatch').and.callThrough();
    const routerNavigateSpy = spyOn(router, 'navigate').and.stub();

    // The login form did not recognise the password as one to change; the server did.
    effects.setLoggedInDetails(false, { token: 'limited-token', passwordChangeRequired: true });

    expect(setItemSpy).toHaveBeenCalledWith('defaultPassword', true);
    expect(storeDispatchSpy).toHaveBeenCalledWith(openSnackBar({ payload: 'Reset your password.' }));
    expect(routerNavigateSpy).toHaveBeenCalledWith(['/settings/auth']);
  });

  describe('a single sign-on login that is refused', () => {
    const ssoConfig = { ...mockRTLStoreState.root.appConfig, SSO: { rtlSSO: 1, logoutRedirectLink: '/services' } };
    const refuseLogin = () => {
      const req = httpTestingController.expectOne(API_END_POINTS.AUTHENTICATE_API);
      req.flush({ message: 'SSO Authentication Error', error: 'SSO Authentication Failed! Access key too short or does not match.' }, { status: 406, statusText: 'Not Acceptable' });
    };
    let storeDispatchSpy: jasmine.Spy;
    let routerNavigateSpy: jasmine.Spy;

    beforeEach(() => {
      (mockStore as any).overrideSelector(rootAppConfig, ssoConfig);
      storeDispatchSpy = spyOn(mockStore, 'dispatch').and.callThrough();
      routerNavigateSpy = spyOn(router, 'navigate').and.stub();
      actions = new ReplaySubject(1);
    });

    // An overridden selector keeps its result for every store made after this one.
    afterEach(() => { (mockStore as any).resetSelectors(); });

    it('should give a tab that was logged in already its token back, and set its node up', () => {
      const sessionService = TestBed.inject(SessionService);
      spyOn(sessionService, 'getItem').and.callFake((key: string) => (key === 'earlierToken' ? 'token-of-the-earlier-login' : null));
      const setItemSpy = spyOn(sessionService, 'setItem').and.callThrough();
      const removeItemSpy = spyOn(sessionService, 'removeItem').and.callThrough();
      actions.next(login({ payload: { password: 'hash-of-an-access-key', defaultPassword: false } }));
      const sub = effects.authLogin.subscribe();
      refuseLogin();

      expect(setItemSpy).toHaveBeenCalledWith('token', 'token-of-the-earlier-login');
      expect(removeItemSpy).toHaveBeenCalledWith('earlierToken');
      expect(routerNavigateSpy).not.toHaveBeenCalled();
      expect(storeDispatchSpy.calls.mostRecent().args[0]).toEqual(fetchRTLConfig());
      sub.unsubscribe();
    });

    it('should show the error page in a tab that was not logged in', () => {
      actions.next(login({ payload: { password: 'hash-of-an-access-key', defaultPassword: false } }));
      const sub = effects.authLogin.subscribe();
      refuseLogin();

      expect(routerNavigateSpy).toHaveBeenCalledWith(['/error'], { state: { errorCode: '406', errorMessage: 'SSO Authentication Failed! Access key too short or does not match.' } });
      expect(storeDispatchSpy).not.toHaveBeenCalledWith(fetchRTLConfig());
      sub.unsubscribe();
    });
  });

  it('should drop the token a tab had set aside once a login gives it a new one', () => {
    const removeItemSpy = spyOn(TestBed.inject(SessionService), 'removeItem').and.callThrough();
    spyOn(router, 'navigate').and.stub();

    effects.setLoggedInDetails(false, { token: 'test-token' });

    expect(removeItemSpy).toHaveBeenCalledWith('earlierToken');
  });

  it('should not ask for a password change after a login reply without one', () => {
    const sessionService = TestBed.inject(SessionService);
    const setItemSpy = spyOn(sessionService, 'setItem').and.callThrough();
    const routerNavigateSpy = spyOn(router, 'navigate').and.stub();

    effects.setLoggedInDetails(false, { token: 'test-token' });

    expect(setItemSpy).toHaveBeenCalledWith('defaultPassword', false);
    expect(routerNavigateSpy).not.toHaveBeenCalled();
  });

  it('should set selected node locally without calling the server while the password has to be changed', (done) => {
    const sessionService = TestBed.inject(SessionService);
    spyOn(sessionService, 'getItem').and.callFake((key: string) => (key === 'token' ? 'limited-token' : (key === 'defaultPassword' ? 'true' : null)));
    const storeDispatchSpy = spyOn(mockStore, 'dispatch').and.callThrough();
    actions = new ReplaySubject(1);
    actions.next({
      type: RTLActions.SET_SELECTED_NODE,
      payload: { uiMessage: UI_MESSAGES.NO_SPINNER, prevLnNodeIndex: -1, currentLnNode: mockActionsData.setSelectedNode, isInitialSetup: true }
    });
    const sub = effects.setSelectedNode.subscribe((setSelectedNodeResponse) => {
      expect(setSelectedNodeResponse).toEqual({ type: RTLActions.VOID });
      httpTestingController.expectNone(API_END_POINTS.CONF_API + '/updateSelNode/1/-1');
      expect(storeDispatchSpy.calls.all()[4].args[0]).toEqual(resetRootStore({ payload: mockActionsData.setSelectedNode }));
      expect(storeDispatchSpy.calls.all()[7].args[0]).toEqual(resetECLStore());
      // The token is good for the password change only, so no node data is fetched.
      expect(storeDispatchSpy).toHaveBeenCalledTimes(8);
      done();
      setTimeout(() => sub.unsubscribe());
    });
  });

  it('should fetch the application settings again after a password change that was required', (done) => {
    const sessionService = TestBed.inject(SessionService);
    spyOn(sessionService, 'getItem').and.callFake((key: string) => (key === 'defaultPassword' ? 'true' : 'limited-token'));
    const setItemSpy = spyOn(sessionService, 'setItem').and.callThrough();
    const storeDispatchSpy = spyOn(mockStore, 'dispatch').and.callThrough();
    actions = new ReplaySubject(1);
    actions.next({ type: RTLActions.RESET_PASSWORD, payload: { currPassword: 'old', newPassword: 'new' } });
    const sub = effects.resetPassword.subscribe((resetPasswordResponse) => {
      expect(resetPasswordResponse).toEqual({ type: RTLActions.RESET_PASSWORD_RES, payload: 'new-token' });
      expect(setItemSpy).toHaveBeenCalledWith('defaultPassword', false);
      expect(setItemSpy).toHaveBeenCalledWith('token', 'new-token');
      expect(storeDispatchSpy).toHaveBeenCalledWith(fetchRTLConfig());
      done();
      setTimeout(() => sub.unsubscribe());
    });
    httpTestingController.expectOne(API_END_POINTS.AUTHENTICATE_API + '/reset').flush({ token: 'new-token' });
  });

  it('should open the home page of the node after a password change that was required, and only then', (done) => {
    const sessionService = TestBed.inject(SessionService);
    const getItemSpy = spyOn(sessionService, 'getItem').and.callFake((key: string) => (key === 'defaultPassword' ? 'true' : 'limited-token'));
    const storeDispatchSpy = spyOn(mockStore, 'dispatch').and.callThrough();
    const appConfig = { ...mockRTLStoreState.root.appConfig, SSO: { rtlSSO: 0, logoutRedirectLink: '/rtl/login' }, selectedNodeIndex: 1 };
    const selectNodeActions = () => storeDispatchSpy.calls.all().map((call) => call.args[0] as any).filter((action) => action.type === RTLActions.SET_SELECTED_NODE);
    // The configuration is fetched three times: at the login, after the password change and once more later.
    const fetchConfig = (next: () => void) => {
      actions = new ReplaySubject(1);
      actions.next({ type: RTLActions.FETCH_APPLICATION_SETTINGS });
      const sub = effects.appConfigFetch.subscribe(() => {
        setTimeout(() => {
          sub.unsubscribe();
          next();
        });
      });
      httpTestingController.expectOne(API_END_POINTS.CONF_API).flush(appConfig);
    };
    fetchConfig(() => {
      actions = new ReplaySubject(1);
      actions.next({ type: RTLActions.RESET_PASSWORD, payload: { currPassword: 'old', newPassword: 'new' } });
      const sub = effects.resetPassword.subscribe(() => {
        setTimeout(() => {
          sub.unsubscribe();
          getItemSpy.and.callFake((key: string) => (key === 'defaultPassword' ? 'false' : 'new-token'));
          fetchConfig(() => fetchConfig(() => {
            // isInitialSetup false is what makes the node's info fetch open its home page.
            expect(selectNodeActions().map((action) => action.payload.isInitialSetup)).toEqual([true, false, true]);
            done();
          }));
        });
      });
      httpTestingController.expectOne(API_END_POINTS.AUTHENTICATE_API + '/reset').flush({ token: 'new-token' });
    });
  });

  it('should keep the page of a later settings fetch when the fetch after a required password change failed', (done) => {
    const sessionService = TestBed.inject(SessionService);
    const getItemSpy = spyOn(sessionService, 'getItem').and.callFake((key: string) => (key === 'defaultPassword' ? 'true' : 'limited-token'));
    const storeDispatchSpy = spyOn(mockStore, 'dispatch').and.callThrough();
    const appConfig = { ...mockRTLStoreState.root.appConfig, SSO: { rtlSSO: 0, logoutRedirectLink: '/rtl/login' }, selectedNodeIndex: 1 };
    actions = new ReplaySubject(1);
    actions.next({ type: RTLActions.RESET_PASSWORD, payload: { currPassword: 'old', newPassword: 'new' } });
    const resetSub = effects.resetPassword.subscribe(() => {
      setTimeout(() => {
        resetSub.unsubscribe();
        getItemSpy.and.callFake((key: string) => (key === 'defaultPassword' ? 'false' : 'new-token'));
        actions = new ReplaySubject(1);
        actions.next({ type: RTLActions.FETCH_APPLICATION_SETTINGS });
        const failedSub = effects.appConfigFetch.subscribe(() => {
          setTimeout(() => {
            failedSub.unsubscribe();
            actions = new ReplaySubject(1);
            actions.next({ type: RTLActions.FETCH_APPLICATION_SETTINGS });
            const sub = effects.appConfigFetch.subscribe(() => {
              const selectNodeActions = storeDispatchSpy.calls.all().map((call) => call.args[0] as any).filter((action) => action.type === RTLActions.SET_SELECTED_NODE);
              expect(selectNodeActions.map((action) => action.payload.isInitialSetup)).toEqual([true]);
              done();
              setTimeout(() => sub.unsubscribe());
            });
            httpTestingController.expectOne(API_END_POINTS.CONF_API).flush(appConfig);
          });
        });
        httpTestingController.expectOne(API_END_POINTS.CONF_API).flush('failed', { status: 500, statusText: 'Internal Server Error' });
      });
    });
    httpTestingController.expectOne(API_END_POINTS.AUTHENTICATE_API + '/reset').flush({ token: 'new-token' });
  });

  it('should set the node up and open its home page when the required password change was made in another tab', (done) => {
    const sessionService: any = TestBed.inject(SessionService);
    const storeDispatchSpy = spyOn(mockStore, 'dispatch').and.callThrough();
    const appConfig = { ...mockRTLStoreState.root.appConfig, SSO: { rtlSSO: 0, logoutRedirectLink: '/rtl/login' }, selectedNodeIndex: 1 };

    const fetched: any[] = [];
    const inAngularZone: boolean[] = [];
    const tabSub = effects.passwordChangedInAnotherTab.subscribe((action) => {
      fetched.push(action);
      inAngularZone.push(NgZone.isInAngularZone());
    });
    // The token arrives in a BroadcastChannel callback, which runs outside Angular's zone; what
    // the app fetches next has to run inside it, or the pages do not show what was fetched.
    TestBed.inject(NgZone).runOutsideAngular(() => sessionService.passwordChanged.next());
    tabSub.unsubscribe();

    expect(fetched).toEqual([fetchRTLConfig()]);
    expect(inAngularZone).toEqual([true]);
    actions = new ReplaySubject(1);
    actions.next({ type: RTLActions.FETCH_APPLICATION_SETTINGS });
    const sub = effects.appConfigFetch.subscribe(() => {
      const selectNodeAction = storeDispatchSpy.calls.all().map((call) => call.args[0] as any).find((action) => action.type === RTLActions.SET_SELECTED_NODE);
      expect(selectNodeAction.payload.isInitialSetup).toBeFalse();
      done();
      setTimeout(() => sub.unsubscribe());
    });
    httpTestingController.expectOne(API_END_POINTS.CONF_API).flush(appConfig);
  });

  it('should not fetch the application settings again after any other password change', (done) => {
    const storeDispatchSpy = spyOn(mockStore, 'dispatch').and.callThrough();
    actions = new ReplaySubject(1);
    actions.next({ type: RTLActions.RESET_PASSWORD, payload: { currPassword: 'old', newPassword: 'new' } });
    const sub = effects.resetPassword.subscribe(() => {
      expect(storeDispatchSpy).not.toHaveBeenCalledWith(fetchRTLConfig());
      done();
      setTimeout(() => sub.unsubscribe());
    });
    httpTestingController.expectOne(API_END_POINTS.AUTHENTICATE_API + '/reset').flush({ token: 'new-token' });
  });

  describe('critical auth, settings, node initialization, and 401 flows', () => {
    it('should authenticate with PASSWORD, NOAUTH, or JWT depending on login payload and reset all node stores', () => {
      const storeDispatchSpy = spyOn(mockStore, 'dispatch').and.callThrough();
      spyOn(router, 'navigate').and.stub();

      actions = new ReplaySubject(1);
      actions.next(login({ payload: { password: 'hashed-password', defaultPassword: false, twoFAToken: '654321' } }));
      let sub = effects.authLogin.subscribe();
      let req = httpTestingController.expectOne(API_END_POINTS.AUTHENTICATE_API);
      expect(req.request.body).toEqual({
        authenticateWith: AuthenticateWith.PASSWORD,
        authenticationValue: 'hashed-password',
        twoFAToken: '654321'
      });
      req.flush({ token: 'jwt-1' });
      sub.unsubscribe();
      expect(storeDispatchSpy).toHaveBeenCalledWith(resetLNDStore());
      expect(storeDispatchSpy).toHaveBeenCalledWith(resetCLNStore());
      expect(storeDispatchSpy).toHaveBeenCalledWith(resetECLStore());

      actions = new ReplaySubject(1);
      actions.next(login({ payload: { password: 'disabledAuth', defaultPassword: false } }));
      sub = effects.authLogin.subscribe();
      req = httpTestingController.expectOne(API_END_POINTS.AUTHENTICATE_API);
      expect(req.request.body).toEqual({
        authenticateWith: AuthenticateWith.NOAUTH,
        authenticationValue: 'disabledAuth',
        twoFAToken: ''
      });
      req.flush({ token: 'jwt-noauth' });
      sub.unsubscribe();

      actions = new ReplaySubject(1);
      actions.next(login({ payload: { password: '', defaultPassword: false } }));
      sub = effects.authLogin.subscribe();
      req = httpTestingController.expectOne(API_END_POINTS.AUTHENTICATE_API);
      expect(req.request.body.authenticateWith).toBe(AuthenticateWith.JWT);
      req.flush({ token: 'jwt-2' });
      sub.unsubscribe();
    });

    it('should navigate to ./login on a refused non-SSO login', () => {
      (mockStore as any).overrideSelector(rootAppConfig, { ...mockRTLStoreState.root.appConfig, SSO: { rtlSSO: 0, logoutRedirectLink: '/rtl/login' } });
      const routerNavigateSpy = spyOn(router, 'navigate').and.stub();
      actions = new ReplaySubject(1);
      actions.next(login({ payload: { password: 'wrong', defaultPassword: false } }));
      const sub = effects.authLogin.subscribe();
      httpTestingController.expectOne(API_END_POINTS.AUTHENTICATE_API).flush({ error: 'Invalid password' }, { status: 401, statusText: 'Unauthorized' });
      sub.unsubscribe();
      (mockStore as any).resetSelectors();

      expect(routerNavigateSpy).toHaveBeenCalledWith(['./login'], { state: { logoutReason: 'Invalid password' } });
    });

    it('should emit IS_AUTHORIZED_RES with response on success and ERROR on failure', () => {
      const emitted: any[] = [];
      actions = new ReplaySubject(1);
      const sub = effects.isAuthorized.subscribe((action) => emitted.push(action));

      actions.next(isAuthorized({ payload: 'hashed-pw' }));
      const okReq = httpTestingController.expectOne(API_END_POINTS.AUTHENTICATE_API);
      expect(okReq.request.body).toEqual({ authenticateWith: AuthenticateWith.PASSWORD, authenticationValue: 'hashed-pw' });
      okReq.flush({ token: 'ok-token' });

      actions.next(isAuthorized({ payload: '' }));
      const errReq = httpTestingController.expectOne(API_END_POINTS.AUTHENTICATE_API);
      expect(errReq.request.body.authenticateWith).toBe(AuthenticateWith.JWT);
      errReq.flush({ error: 'Denied' }, { status: 403, statusText: 'Forbidden' });
      sub.unsubscribe();

      expect(emitted).toEqual([
        { type: RTLActions.IS_AUTHORIZED_RES, payload: { token: 'ok-token' } },
        { type: RTLActions.IS_AUTHORIZED_RES, payload: 'ERROR' }
      ]);
    });

    it('should close dialogs and dispatch logout on 401 for non-Login actions, but not for Login', () => {
      const storeDispatchSpy = spyOn(mockStore, 'dispatch').and.callThrough();

      effects.handleErrorWithAlert('FetchRTLConfig', UI_MESSAGES.GET_RTL_CONFIG, 'Failed', API_END_POINTS.CONF_API, { status: 401, error: 'Token expired' });
      expect(storeDispatchSpy).toHaveBeenCalledWith(closeAllDialogs());
      expect(storeDispatchSpy).toHaveBeenCalledWith(logout({ payload: 'Authentication Failed: "Token expired"' }));

      storeDispatchSpy.calls.reset();
      effects.handleErrorWithoutAlert('Login', UI_MESSAGES.NO_SPINNER, { status: 401, error: 'Bad password' });
      expect(storeDispatchSpy).not.toHaveBeenCalledWith(closeAllDialogs());
      expect(storeDispatchSpy.calls.allArgs().some(([action]: any) => action.type === RTLActions.LOGOUT)).toBeFalse();
    });

    it('should map status 0 Unknown Error to status 400 CORS alert in handleErrorWithAlert', () => {
      const storeDispatchSpy = spyOn(mockStore, 'dispatch').and.callThrough();

      effects.handleErrorWithAlert('FetchRTLConfig', UI_MESSAGES.GET_RTL_CONFIG, 'Config Error', API_END_POINTS.CONF_API, { status: 0, statusText: 'Unknown Error', error: {} });

      const alertCall = storeDispatchSpy.calls.allArgs().map(([action]) => action as any).find((action) => action.type === RTLActions.OPEN_ALERT);
      expect(alertCall).toBeDefined();
      expect(alertCall.payload.data.message.code).toBe(400);
      expect(alertCall.payload.data.message.message.trim()).toBe('Unknown Error / Cors Origin Not Allowed');
    });

    it('should strip currencyUnits and disabled currencyUnit before posting updateNodeSettings, then restore currencyUnits', () => {
      const storeDispatchSpy = spyOn(mockStore, 'dispatch').and.callThrough();
      const nodePayload = JSON.parse(JSON.stringify(mockActionsData.setSelectedNode));
      nodePayload.settings.fiatConversion = false;
      nodePayload.settings.currencyUnit = 'EUR';
      nodePayload.settings.currencyUnits = ['Sats', 'BTC', 'EUR'];

      const emitted: any[] = [];
      actions = new ReplaySubject(1);
      actions.next(updateNodeSettings({ payload: nodePayload }));
      const sub = effects.updateNodeSettings.subscribe((action) => emitted.push(action));

      const req = httpTestingController.expectOne(API_END_POINTS.CONF_API + '/node');
      expect(req.request.body.settings.currencyUnits).toBeUndefined();
      expect(req.request.body.settings.currencyUnit).toBeUndefined();
      req.flush({ ...JSON.parse(JSON.stringify(mockActionsData.setSelectedNode)), settings: { ...mockActionsData.setSelectedNode.settings, currencyUnit: 'USD' } });
      sub.unsubscribe();

      const setNodeCall = storeDispatchSpy.calls.allArgs().map(([action]) => action as any).find((action) => action.type === setSelectedNodeSettings.type);
      expect(setNodeCall.payload.settings.currencyUnits).toEqual([...CURRENCY_UNITS, 'USD']);
      expect(emitted).toEqual([{ type: RTLActions.OPEN_SNACK_BAR, payload: 'Node settings updated successfully!' }]);
    });

    it('should initialize CLN and ECL nodes with their respective page settings and info actions', () => {
      const storeDispatchSpy = spyOn(mockStore, 'dispatch').and.callThrough();
      const wsSpy = spyOn(TestBed.inject(WebSocketClientService), 'connectWebSocket').and.stub();

      effects.initializeNode({ index: 2, lnNode: 'CLN Node', lnImplementation: 'CLN' } as any, false);
      expect(wsSpy).toHaveBeenCalledWith(jasmine.any(String), '2');
      expect(storeDispatchSpy).toHaveBeenCalledWith(fetchPageSettingsCLN());
      expect(storeDispatchSpy).toHaveBeenCalledWith(fetchInfoCLN({ payload: { loadPage: 'HOME' } }));

      storeDispatchSpy.calls.reset();
      effects.initializeNode({ index: 3, lnNode: 'ECL Node', lnImplementation: 'ECL' } as any, true);
      expect(wsSpy).toHaveBeenCalledWith(jasmine.any(String), '3');
      expect(storeDispatchSpy).toHaveBeenCalledWith(fetchPageSettingsECL());
      expect(storeDispatchSpy).toHaveBeenCalledWith(fetchInfoECL({ payload: { loadPage: '' } }));
    });
  });

  afterEach(() => {
    httpTestingController.verify();
  });
});
