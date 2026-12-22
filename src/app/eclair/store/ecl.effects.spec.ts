import { TestBed, fakeAsync, tick } from '@angular/core/testing';
import { RouterTestingModule } from '@angular/router/testing';
import { Router } from '@angular/router';
import { HttpClient, HttpRequest } from '@angular/common/http';
import { HttpClientTestingModule, HttpTestingController } from '@angular/common/http/testing';
import { BrowserAnimationsModule } from '@angular/platform-browser/animations';
import { ReplaySubject } from 'rxjs';
import { MockStore, provideMockStore } from '@ngrx/store/testing';
import { provideMockActions } from '@ngrx/effects/testing';

import { SharedModule } from '../../shared/shared.module';
import { mockRTLStoreState } from '../../shared/test-helpers/test-data';
import { mockDataService, mockLoggerService, mockSessionService } from '../../shared/test-helpers/mock-services';
import { CommonService } from '../../shared/services/common.service';
import { SessionService } from '../../shared/services/session.service';
import { LoggerService } from '../../shared/services/logger.service';
import { DataService } from '../../shared/services/data.service';
import { WebSocketClientService } from '../../shared/services/web-socket.service';
import { ECLActions, ECLWSEventTypeEnum, RTLActions, UI_MESSAGES } from '../../shared/services/consts-enums-functions';

import { ECLEffects, ECL_PAYMENT_STATUS_CHECK_DURATION_MS, ECL_PAYMENT_STATUS_CHECK_INTERVAL_MS } from './ecl.effects';
import {
  closeChannel, disconnectPeer, fetchChannels, fetchInfoECL, getQueryRoutes, invoiceLookup,
  peerLookup, saveNewPeer, sendPayment, setActiveChannels, setChannelsStatus, setInactiveChannels,
  setLightningBalance, setPendingChannels, updateChannel, updateChannelState, updateInvoice, updateRelayedPayment
} from './ecl.actions';
import { closeAllDialogs, logout, openSnackBar, setSelectedNode } from '../../store/rtl.actions';
import { allAPIsCallStatus } from './ecl.selector';
import { initECLState } from './ecl.state';

// A value that goes into a request URL is one path segment or one query value of it, whatever it contains.
describe('ECL Effects: values in a request URL', () => {
  let actions: ReplaySubject<any>;
  let effects: ECLEffects;
  let httpTestingController: HttpTestingController;
  const value = 'ab/../cd?e=f&g=h#i';

  beforeEach(() => {
    TestBed.configureTestingModule({
      imports: [BrowserAnimationsModule, SharedModule, RouterTestingModule, HttpClientTestingModule],
      providers: [
        ECLEffects, CommonService, HttpClient, WebSocketClientService,
        { provide: SessionService, useClass: mockSessionService },
        { provide: LoggerService, useClass: mockLoggerService },
        { provide: DataService, useClass: mockDataService },
        provideMockStore({ initialState: mockRTLStoreState, selectors: [{ selector: allAPIsCallStatus, value: initECLState.apisCallStatus }] }),
        provideMockActions(() => actions)
      ]
    });
    effects = TestBed.inject(ECLEffects);
    httpTestingController = TestBed.inject(HttpTestingController);
    actions = new ReplaySubject(1);
  });

  // The URL the browser requests once the effect has run, relative URLs resolved as it resolves them.
  const requestedUrl = (action, effect: string) => {
    actions.next(action);
    const sub = effects[effect].subscribe();
    const req = httpTestingController.expectOne(() => true);
    req.flush([]);
    sub.unsubscribe();
    return new URL(req.request.urlWithParams, 'http://localhost:3000/rtl/');
  };

  it('requests the nodes route with the looked up node id as its last segment', () => {
    expect(requestedUrl(peerLookup({ payload: value }), 'peerLookup').pathname).toBe('/rtl/api/ecl/network/nodes/' + encodeURIComponent(value));
  });

  it('requests the invoice route with the looked up payment hash as its last segment', () => {
    expect(requestedUrl(invoiceLookup({ payload: value }), 'invoiceLookup').pathname).toBe('/rtl/api/ecl/invoices/' + encodeURIComponent(value));
  });

  it('requests the peer route with the disconnected node id as its last segment', () => {
    expect(requestedUrl(disconnectPeer({ payload: { nodeId: value } }), 'detachPeer').pathname).toBe('/rtl/api/ecl/peers/' + encodeURIComponent(value));
  });

  it('sends the node id or URI of a new peer as one query value', () => {
    const byNodeId = requestedUrl(saveNewPeer({ payload: { id: value } }), 'saveNewPeer');
    expect(byNodeId.pathname).toBe('/rtl/api/ecl/peers');
    expect(Array.from(byNodeId.searchParams.entries())).toEqual([['nodeId', value]]);
    const byUri = requestedUrl(saveNewPeer({ payload: { id: value + '@host:9735' } }), 'saveNewPeer');
    expect(Array.from(byUri.searchParams.entries())).toEqual([['uri', value + '@host:9735']]);
  });

  it('sends the destination of a route query as one query value', () => {
    const url = requestedUrl(getQueryRoutes({ payload: { nodeId: value, amount: 1000 } }), 'queryRoutesFetch');
    expect(Array.from(url.searchParams.entries())).toEqual([['nodeId', value], ['amountMsat', '1000']]);
  });

  it('sends the id of a closed channel as one query value', () => {
    const url = requestedUrl(closeChannel({ payload: { channelId: value, force: false } }), 'closeChannel');
    expect(url.pathname).toBe('/rtl/api/ecl/channels');
    expect(Array.from(url.searchParams.entries())).toEqual([['channelId', value], ['force', 'false']]);
  });

  it('sends the channel or node ids of a relay fee update as one query value', () => {
    ['channelId', 'channelIds', 'nodeId', 'nodeIds'].forEach((key) => {
      const url = requestedUrl(updateChannel({ payload: { baseFeeMsat: 1000, feeRate: 100, [key]: value } }), 'updateChannel');
      expect(url.pathname).toBe('/rtl/api/ecl/channels/updateRelayFee');
      expect(Array.from(url.searchParams.entries())).toEqual([['feeBaseMsat', '1000'], ['feeProportionalMillionths', '100'], [key, value]]);
    });
  });

  afterEach(() => {
    httpTestingController.verify();
    TestBed.resetTestingModule();
  });
});

// Eclair lists node ids in lower case. The peer the dialog goes on with is the one that was entered.
describe('ECL Effects: saveNewPeer', () => {
  let actions: ReplaySubject<any>;
  let effects: ECLEffects;
  let httpTestingController: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      imports: [BrowserAnimationsModule, SharedModule, RouterTestingModule, HttpClientTestingModule],
      providers: [
        ECLEffects, CommonService, HttpClient, WebSocketClientService,
        { provide: SessionService, useClass: mockSessionService },
        { provide: LoggerService, useClass: mockLoggerService },
        { provide: DataService, useClass: mockDataService },
        provideMockStore({ initialState: mockRTLStoreState, selectors: [{ selector: allAPIsCallStatus, value: initECLState.apisCallStatus }] }),
        provideMockActions(() => actions)
      ]
    });
    effects = TestBed.inject(ECLEffects);
    httpTestingController = TestBed.inject(HttpTestingController);
    actions = new ReplaySubject(1);
  });

  const keyOne = '02' + '1a'.repeat(32);
  const keyNew = '03' + 'ab'.repeat(32);
  const peers = [{ nodeId: keyOne, alias: 'one' }, { nodeId: keyNew, alias: 'new' }];

  const connect = (id: string, peersAfterConnect: any[] = peers) => {
    let emitted: any = null;
    actions.next(saveNewPeer({ payload: { id: id } }));
    const sub = effects.saveNewPeer.subscribe((action) => { emitted = action; });
    httpTestingController.expectOne(() => true).flush(peersAfterConnect);
    sub.unsubscribe();
    return emitted.payload.peer;
  };

  it('reports the entered peer as the newly added one, in whatever case it was entered', () => {
    expect(connect(keyNew)).toEqual({ nodeId: keyNew, alias: 'new' });
    expect(connect(keyNew.toUpperCase())).toEqual({ nodeId: keyNew, alias: 'new' });
    expect(connect(keyNew.toUpperCase() + '@10.0.0.1:9735')).toEqual({ nodeId: keyNew, alias: 'new' });
  });

  it('reports the entered node id when the list does not have the peer', () => {
    expect(connect(keyNew, [{ nodeId: keyOne, alias: 'one' }])).toEqual({ nodeId: keyNew });
    expect(connect(keyNew.toUpperCase() + '@10.0.0.1:9735', [])).toEqual({ nodeId: keyNew });
  });
});

// Eclair accepts a payment with an id and reports its outcome afterwards, over the websocket. When
// no event has reported it by 'Payment Submitted!', the payment's status is checked.
describe('ECL Effects: sendPayment outcome', () => {
  let actions: ReplaySubject<any>;
  let effects: ECLEffects;
  let httpTestingController: HttpTestingController;
  let wsService: WebSocketClientService;
  let dispatchSpy: jasmine.Spy;
  const invoice = 'lnbcrt10u1pexample';
  const paymentHash = 'ab'.repeat(32);
  const paymentId = '11111111-2222-3333-4444-555555555555';
  const isSentInfoCheck = (req: HttpRequest<any>) => req.method === 'POST' && req.url.endsWith('/ecl/payments/getsentinfos');
  const pending = [[{ id: paymentId, parentId: paymentId, paymentHash: paymentHash, status: { type: 'pending' } }]];

  beforeEach(() => {
    TestBed.configureTestingModule({
      imports: [BrowserAnimationsModule, SharedModule, RouterTestingModule, HttpClientTestingModule],
      providers: [
        ECLEffects, CommonService, HttpClient, WebSocketClientService,
        { provide: SessionService, useClass: mockSessionService },
        { provide: LoggerService, useClass: mockLoggerService },
        { provide: DataService, useClass: mockDataService },
        provideMockStore({ initialState: mockRTLStoreState, selectors: [{ selector: allAPIsCallStatus, value: initECLState.apisCallStatus }] }),
        provideMockActions(() => actions)
      ]
    });
    effects = TestBed.inject(ECLEffects);
    httpTestingController = TestBed.inject(HttpTestingController);
    wsService = TestBed.inject(WebSocketClientService);
    dispatchSpy = spyOn(TestBed.inject(MockStore), 'dispatch').and.callThrough();
    actions = new ReplaySubject(1);
  });

  afterEach(() => {
    httpTestingController.verify();
    TestBed.resetTestingModule();
  });

  const snackBarMessages = () => dispatchSpy.calls.allArgs().map((args) => args[0]).filter((action) => action.type === openSnackBar({ payload: '' }).type).map((action) => action.payload);

  // Sends the payment and has the node accept it with paymentId.
  const pay = (payload: any) => {
    actions.next(sendPayment({ payload: payload }));
    const sub = effects.sendPayment.subscribe();
    const payReq = httpTestingController.expectOne((req) => req.method === 'POST' && req.url.endsWith('/ecl/payments'));
    payReq.flush(paymentId);
    sub.unsubscribe();
    return payReq.request.body;
  };

  it('sends the node the invoice without the payment hash', fakeAsync(() => {
    expect(pay({ invoice: invoice, amountMsat: 1000, fromDialog: true, paymentHash: paymentHash })).toEqual({ invoice: invoice, amountMsat: 1000, fromDialog: true });
    wsService.eclWSMessages.next({ source: 'ECL', type: 'payment-sent', id: paymentId, paymentHash: paymentHash });
    tick(3000);
  }));

  it('shows the failure of a payment that fails after it was submitted', fakeAsync(() => {
    pay({ invoice: invoice, fromDialog: true, paymentHash: paymentHash });
    tick(3000);
    expect(snackBarMessages()).toEqual(['Payment Submitted!']);
    const firstCheck = httpTestingController.expectOne(isSentInfoCheck);
    expect(firstCheck.request.body).toEqual({ payments: paymentHash });
    firstCheck.flush(pending);
    const failed = [[
      { id: 'aaaaaaaa-0000-0000-0000-000000000000', parentId: 'aaaaaaaa-0000-0000-0000-000000000000', paymentHash: paymentHash, status: { type: 'sent' } },
      { id: 'bbbbbbbb-0000-0000-0000-000000000000', parentId: paymentId, paymentHash: paymentHash, status: { type: 'failed', failures: [{ failureType: 'LOCAL', failureMessage: 'route not found' }] } }
    ]];
    tick(ECL_PAYMENT_STATUS_CHECK_INTERVAL_MS);
    httpTestingController.expectOne(isSentInfoCheck).flush(failed);
    expect(snackBarMessages()).toEqual(['Payment Submitted!']);
    tick(ECL_PAYMENT_STATUS_CHECK_INTERVAL_MS);
    httpTestingController.expectOne(isSentInfoCheck).flush(failed);
    expect(snackBarMessages()).toEqual(['Payment Submitted!', 'Payment Failed: route not found']);
    tick(ECL_PAYMENT_STATUS_CHECK_DURATION_MS);
    httpTestingController.expectNone(isSentInfoCheck);
  }));

  it('shows a payment sent after it was submitted', fakeAsync(() => {
    pay({ invoice: invoice, fromDialog: false, paymentHash: paymentHash });
    tick(3000);
    httpTestingController.expectOne(isSentInfoCheck).flush([[{ id: paymentId, parentId: paymentId, paymentHash: paymentHash, status: { type: 'sent' } }]]);
    expect(snackBarMessages()).toEqual(['Payment Submitted!', 'Payment Sent: with payment hash ' + paymentHash]);
    tick(ECL_PAYMENT_STATUS_CHECK_DURATION_MS);
    httpTestingController.expectNone(isSentInfoCheck);
  }));

  it('says nothing more of a payment still pending when the checks run out', fakeAsync(() => {
    pay({ invoice: invoice, fromDialog: true, paymentHash: paymentHash });
    let checks = 0;
    const flushPending = (req: any) => {
      if (!req.cancelled) {
        checks = checks + 1;
        req.flush(pending);
      }
    };
    for (let elapsed = 0; elapsed <= 3000 + ECL_PAYMENT_STATUS_CHECK_DURATION_MS; elapsed = elapsed + 1000) {
      tick(1000);
      httpTestingController.match(isSentInfoCheck).forEach(flushPending);
    }
    expect(checks).toBeGreaterThan(1);
    expect(checks).toBeLessThanOrEqual((ECL_PAYMENT_STATUS_CHECK_DURATION_MS / ECL_PAYMENT_STATUS_CHECK_INTERVAL_MS) + 1);
    tick(ECL_PAYMENT_STATUS_CHECK_DURATION_MS);
    httpTestingController.expectNone(isSentInfoCheck);
    expect(snackBarMessages()).toEqual(['Payment Submitted!']);
  }));

  it('keeps checking when a check fails', fakeAsync(() => {
    pay({ invoice: invoice, fromDialog: true, paymentHash: paymentHash });
    tick(3000);
    httpTestingController.expectOne(isSentInfoCheck).flush({ message: 'Unable to connect' }, { status: 503, statusText: 'Service Unavailable' });
    tick(ECL_PAYMENT_STATUS_CHECK_INTERVAL_MS);
    httpTestingController.expectOne(isSentInfoCheck).flush([[{ id: paymentId, parentId: paymentId, status: { type: 'failed', failures: [] } }]]);
    tick(ECL_PAYMENT_STATUS_CHECK_INTERVAL_MS);
    httpTestingController.expectOne(isSentInfoCheck).flush([[{ id: paymentId, parentId: paymentId, status: { type: 'failed', failures: [] } }]]);
    expect(snackBarMessages()).toEqual(['Payment Submitted!', 'Payment Failed']);
  }));

  it('stops checking once a websocket event reports the outcome, and shows it once', fakeAsync(() => {
    pay({ invoice: invoice, fromDialog: true, paymentHash: paymentHash });
    tick(3000);
    httpTestingController.expectOne(isSentInfoCheck).flush(pending);
    wsService.eclWSMessages.next({ source: 'ECL', type: 'payment-failed', id: paymentId, failures: [{ t: 'route not found' }] });
    tick(ECL_PAYMENT_STATUS_CHECK_DURATION_MS);
    httpTestingController.expectNone(isSentInfoCheck);
    expect(snackBarMessages()).toEqual(['Payment Submitted!', 'Payment Failed: route not found']);
  }));

  it('does not show the outcome again when a websocket event follows the check that found it', fakeAsync(() => {
    pay({ invoice: invoice, fromDialog: true, paymentHash: paymentHash });
    tick(3000);
    httpTestingController.expectOne(isSentInfoCheck).flush([[{ id: paymentId, parentId: paymentId, status: { type: 'failed', failures: [{ failureMessage: 'route not found' }] } }]]);
    tick(ECL_PAYMENT_STATUS_CHECK_INTERVAL_MS);
    httpTestingController.expectOne(isSentInfoCheck).flush([[{ id: paymentId, parentId: paymentId, status: { type: 'failed', failures: [{ failureMessage: 'route not found' }] } }]]);
    expect(snackBarMessages()).toEqual(['Payment Submitted!', 'Payment Failed: route not found']);
    wsService.eclWSMessages.next({ source: 'ECL', type: 'payment-failed', id: paymentId, failures: [{ t: 'route not found' }] });
    expect(snackBarMessages()).toEqual(['Payment Submitted!', 'Payment Failed: route not found']);
  }));

  it('does not check a payment whose outcome a websocket event reported in time', fakeAsync(() => {
    pay({ invoice: invoice, fromDialog: true, paymentHash: paymentHash });
    wsService.eclWSMessages.next({ source: 'ECL', type: 'payment-sent', id: paymentId, paymentHash: paymentHash });
    tick(3000 + ECL_PAYMENT_STATUS_CHECK_DURATION_MS);
    httpTestingController.expectNone(isSentInfoCheck);
    expect(snackBarMessages()).toEqual(['Payment Sent: with payment hash ' + paymentHash]);
  }));

  // Eclair lists a failed part a moment before the part that retries it.
  it('does not show a failure while a failed part of the payment is being retried', fakeAsync(() => {
    const failedPart = { id: 'aaaaaaaa-0000-0000-0000-000000000000', parentId: paymentId, paymentHash: paymentHash, status: { type: 'failed', failures: [{ failureType: 'Remote', failureMessage: 'TemporaryChannelFailure' }] } };
    const retryId = 'bbbbbbbb-0000-0000-0000-000000000000';
    pay({ invoice: invoice, fromDialog: true, paymentHash: paymentHash });
    tick(3000);
    httpTestingController.expectOne(isSentInfoCheck).flush([[failedPart]]);
    expect(snackBarMessages()).toEqual(['Payment Submitted!']);
    tick(ECL_PAYMENT_STATUS_CHECK_INTERVAL_MS);
    httpTestingController.expectOne(isSentInfoCheck).flush([[failedPart, { ...failedPart, id: retryId }]]);
    expect(snackBarMessages()).toEqual(['Payment Submitted!']);
    tick(ECL_PAYMENT_STATUS_CHECK_INTERVAL_MS);
    httpTestingController.expectOne(isSentInfoCheck).flush([[failedPart, { id: retryId, parentId: paymentId, paymentHash: paymentHash, status: { type: 'sent' } }]]);
    expect(snackBarMessages()).toEqual(['Payment Submitted!', 'Payment Sent: with payment hash ' + paymentHash]);
    tick(ECL_PAYMENT_STATUS_CHECK_DURATION_MS);
    httpTestingController.expectNone(isSentInfoCheck);
  }));

  it('decodes the invoice for its payment hash when the payment carries none', fakeAsync(() => {
    pay({ invoice: invoice, fromDialog: true });
    tick(3000);
    const decodeReq = httpTestingController.expectOne((req) => req.method === 'GET' && req.url.endsWith('/ecl/payments/decode/' + encodeURIComponent(invoice)));
    decodeReq.flush({ paymentHash: paymentHash });
    tick();
    const check = httpTestingController.expectOne(isSentInfoCheck);
    expect(check.request.body).toEqual({ payments: paymentHash });
    check.flush([[{ id: paymentId, parentId: paymentId, status: { type: 'sent' } }]]);
    expect(snackBarMessages()).toEqual(['Payment Submitted!', 'Payment Sent: with payment hash ' + paymentHash]);
  }));
});

describe('ECL Effects: infoFetch, channel categorization, WebSocket events, and 401 handling', () => {
  let actions: ReplaySubject<any>;
  let effects: ECLEffects;
  let httpTestingController: HttpTestingController;
  let wsService: WebSocketClientService;
  let sessionService: SessionService;
  let dispatchSpy: jasmine.Spy;
  let routerNavigateSpy: jasmine.Spy;

  beforeEach(() => {
    TestBed.configureTestingModule({
      imports: [BrowserAnimationsModule, SharedModule, RouterTestingModule, HttpClientTestingModule],
      providers: [
        ECLEffects, CommonService, HttpClient, WebSocketClientService,
        { provide: SessionService, useClass: mockSessionService },
        { provide: LoggerService, useClass: mockLoggerService },
        { provide: DataService, useClass: mockDataService },
        provideMockStore({ initialState: mockRTLStoreState, selectors: [{ selector: allAPIsCallStatus, value: initECLState.apisCallStatus }] }),
        provideMockActions(() => actions)
      ]
    });
    effects = TestBed.inject(ECLEffects);
    httpTestingController = TestBed.inject(HttpTestingController);
    wsService = TestBed.inject(WebSocketClientService);
    sessionService = TestBed.inject(SessionService);
    dispatchSpy = spyOn(TestBed.inject(MockStore), 'dispatch').and.callThrough();
    routerNavigateSpy = spyOn(TestBed.inject(Router), 'navigate').and.stub();
    actions = new ReplaySubject(1);
  });

  afterEach(() => {
    effects.ngOnDestroy();
    httpTestingController.verify();
    TestBed.resetTestingModule();
  });

  it('should emit SET_INFO_ECL, set eclUnlocked, navigate home, handle 503, and cancel on node switch', () => {
    const setItemSpy = spyOn(sessionService, 'setItem').and.callThrough();
    const emitted: any[] = [];
    actions.next(fetchInfoECL({ payload: { loadPage: 'HOME' } }));
    const sub = effects.infoFetchECL.subscribe((action) => emitted.push(action));

    httpTestingController.expectOne((req) => req.url.endsWith('/ecl/getinfo')).flush({
      nodeId: '02ecl',
      alias: 'ecl-alice',
      network: 'regtest',
      version: '0.10.0'
    });
    expect(emitted.length).toBe(1);
    expect(emitted[0].type).toBe(ECLActions.SET_INFO_ECL);
    expect(setItemSpy).toHaveBeenCalledWith('eclUnlocked', 'true');
    expect(routerNavigateSpy).toHaveBeenCalledWith(['/ecl/home']);

    actions.next(fetchInfoECL({ payload: { loadPage: 'HOME' } }));
    httpTestingController.expectOne((req) => req.url.endsWith('/ecl/getinfo')).flush(
      { message: 'Service Unavailable' },
      { status: 503, statusText: 'Service Unavailable' }
    );
    expect(routerNavigateSpy).toHaveBeenCalledWith(['/error'], { state: { errorCode: 503, errorMessage: 'Unable to Connect to Eclair Server.' } });

    actions.next(fetchInfoECL({ payload: { loadPage: 'HOME' } }));
    const inFlight = httpTestingController.expectOne((req) => req.url.endsWith('/ecl/getinfo'));
    actions.next(setSelectedNode({ payload: { uiMessage: UI_MESSAGES.NO_SPINNER, prevLnNodeIndex: 1, currentLnNode: { index: 2 } as any, isInitialSetup: false } }));
    expect(inFlight.cancelled).toBeTrue();
    sub.unsubscribe();
  });

  it('should categorize channels into active/pending/inactive, sort active by balancedness, and compute balances', () => {
    actions.next(fetchChannels());
    const sub = effects.channelsFetch.subscribe();

    httpTestingController.expectOne((req) => req.url.endsWith('/ecl/channels')).flush([
      { channelId: 'c-unbal', state: 'NORMAL', toLocal: 90000, toRemote: 10000 },
      { channelId: 'c-bal', state: 'NORMAL', toLocal: 50000, toRemote: 50000 },
      { channelId: 'c-wait', state: 'WAIT_FOR_FUNDING_CONFIRMED', toLocal: 25000, toRemote: 0 },
      { channelId: 'c-off', state: 'OFFLINE', toLocal: 15000, toRemote: 5000 }
    ]);
    sub.unsubscribe();

    const dispatched = dispatchSpy.calls.allArgs().map(([action]) => action);
    const activeAction = dispatched.find((a) => a.type === setActiveChannels.type);
    const pendingAction = dispatched.find((a) => a.type === setPendingChannels.type);
    const inactiveAction = dispatched.find((a) => a.type === setInactiveChannels.type);
    const balanceAction = dispatched.find((a) => a.type === setLightningBalance.type);
    const statusAction = dispatched.find((a) => a.type === setChannelsStatus.type);

    expect(activeAction.payload.map((c: any) => c.channelId)).toEqual(['c-bal', 'c-unbal']);
    expect(activeAction.payload[0].balancedness).toBe(1);
    expect(activeAction.payload[1].balancedness).toBe(0.2);
    expect(pendingAction.payload.map((c: any) => c.state)).toEqual(['WAIT FOR FUNDING CONFIRMED']);
    expect(inactiveAction.payload.map((c: any) => c.channelId)).toEqual(['c-off']);
    expect(balanceAction.payload).toEqual({ localBalance: 140000, remoteBalance: 60000 });
    expect(statusAction.payload).toEqual({
      active: { channels: 2, capacity: 140000 },
      pending: { channels: 1, capacity: 25000 },
      inactive: { channels: 1, capacity: 15000 }
    });
  });

  it('should dispatch updateInvoice, updateRelayedPayment, and updateChannelState from WebSocket events', () => {
    const receivedEvent = { type: ECLWSEventTypeEnum.PAYMENT_RECEIVED, paymentHash: 'h1', parts: [{ amount: 2000000, timestamp: 1700000000000 }] };
    wsService.eclWSMessages.next(receivedEvent);
    expect(dispatchSpy).toHaveBeenCalledWith(updateInvoice({ payload: receivedEvent }));

    wsService.eclWSMessages.next({
      source: 'ECL',
      type: ECLWSEventTypeEnum.PAYMENT_RELAYED,
      fromChannelId: 'c1',
      toChannelId: 'c2',
      amountIn: 5000000,
      amountOut: 4990000,
      timestamp: { unix: 1700000000 }
    });
    expect(dispatchSpy).toHaveBeenCalledWith(updateRelayedPayment({
      payload: {
        type: ECLWSEventTypeEnum.PAYMENT_RELAYED,
        fromChannelId: 'c1',
        toChannelId: 'c2',
        amountIn: 5000,
        amountOut: 4990,
        timestamp: 1700000000000
      } as any
    }));

    const stateEvent = { type: ECLWSEventTypeEnum.CHANNEL_STATE_CHANGED, channelId: 'c1', remoteNodeId: '02aaa', currentState: 'WAIT_FOR_CHANNEL_READY' };
    wsService.eclWSMessages.next(stateEvent);
    expect(dispatchSpy).toHaveBeenCalledWith(updateChannelState({ payload: stateEvent }));
  });

  it('should close all dialogs and logout on 401 in handleErrorWithAlert and handleErrorWithoutAlert', () => {
    effects.handleErrorWithAlert('FetchPeers', UI_MESSAGES.NO_SPINNER, 'Peers Failed', '/api/ecl/peers', { status: 401, error: 'Expired' });
    expect(dispatchSpy).toHaveBeenCalledWith(closeAllDialogs());
    expect(dispatchSpy).toHaveBeenCalledWith(logout({ payload: 'Authentication Failed: "Expired"' }));

    dispatchSpy.calls.reset();
    effects.handleErrorWithoutAlert('FetchPeers', UI_MESSAGES.NO_SPINNER, 'Failed', { status: 401, error: 'Invalid' });
    expect(dispatchSpy).toHaveBeenCalledWith(closeAllDialogs());
    expect(dispatchSpy).toHaveBeenCalledWith(logout({ payload: 'Authentication Failed: "Invalid"' }));
  });
});
