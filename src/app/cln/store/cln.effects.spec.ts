import { TestBed, fakeAsync, tick } from '@angular/core/testing';
import { RouterTestingModule } from '@angular/router/testing';
import { Router } from '@angular/router';
import { HttpClient } from '@angular/common/http';
import { HttpClientTestingModule, HttpTestingController } from '@angular/common/http/testing';
import { BrowserAnimationsModule } from '@angular/platform-browser/animations';
import { ReplaySubject } from 'rxjs';
import { Store } from '@ngrx/store';
import { provideMockStore } from '@ngrx/store/testing';
import { provideMockActions } from '@ngrx/effects/testing';

import { SharedModule } from '../../shared/shared.module';
import { mockRTLStoreState } from '../../shared/test-helpers/test-data';
import { mockDataService, mockLoggerService, mockSessionService } from '../../shared/test-helpers/mock-services';
import { CommonService } from '../../shared/services/common.service';
import { SessionService } from '../../shared/services/session.service';
import { LoggerService } from '../../shared/services/logger.service';
import { DataService } from '../../shared/services/data.service';
import { WebSocketClientService } from '../../shared/services/web-socket.service';
import { CLNActions, CLNWSEventTypeEnum, RTLActions, UI_MESSAGES } from '../../shared/services/consts-enums-functions';
import { closeAllDialogs, logout, openSnackBar, setSelectedNode } from '../../store/rtl.actions';

import { CLNEffects } from './cln.effects';
import { addUpdateOfferBookmark, fetchChannels, fetchInfoCLN, fetchPayments, fetchUTXOBalances, saveNewPeer, sendPayment, sendPaymentStatus, updateInvoice } from './cln.actions';
import { allAPIsCallStatus } from './cln.selector';
import { initCLNState } from './cln.state';

// Core Lightning lists node ids in lower case. The peer the dialog goes on with is the one that was entered.
describe('CLN Effects: saveNewPeer', () => {
  let actions: ReplaySubject<any>;
  let effects: CLNEffects;
  let httpTestingController: HttpTestingController;
  const keyOne = '02' + '1a'.repeat(32);
  const keyNew = '03' + 'ab'.repeat(32);

  beforeEach(() => {
    TestBed.configureTestingModule({
      imports: [BrowserAnimationsModule, SharedModule, RouterTestingModule, HttpClientTestingModule],
      providers: [
        CLNEffects, CommonService, HttpClient, WebSocketClientService,
        { provide: SessionService, useClass: mockSessionService },
        { provide: LoggerService, useClass: mockLoggerService },
        { provide: DataService, useClass: mockDataService },
        provideMockStore({ initialState: mockRTLStoreState, selectors: [{ selector: allAPIsCallStatus, value: initCLNState.apisCallStatus }] }),
        provideMockActions(() => actions)
      ]
    });
    effects = TestBed.inject(CLNEffects);
    httpTestingController = TestBed.inject(HttpTestingController);
    actions = new ReplaySubject(1);
  });

  const connect = (id: string, peersAfterConnect: any[]) => {
    let emitted: any = null;
    actions.next(saveNewPeer({ payload: { id: id } }));
    const sub = effects.saveNewPeerCL.subscribe((action) => { emitted = action; });
    httpTestingController.expectOne(() => true).flush(peersAfterConnect);
    sub.unsubscribe();
    return emitted.payload.peer;
  };

  it('reports the entered peer as the newly added one, in whatever case it was entered', () => {
    const peers = [{ id: keyOne, alias: 'one' }, { id: keyNew, alias: 'new' }];
    expect(connect(keyNew, peers)).toEqual({ id: keyNew, alias: 'new' });
    expect(connect(keyNew.toUpperCase(), peers)).toEqual({ id: keyNew, alias: 'new' });
    expect(connect(keyNew.toUpperCase() + '@10.0.0.1:9735', peers)).toEqual({ id: keyNew, alias: 'new' });
  });

  it('reports the entered id when the list does not have the peer', () => {
    expect(connect(keyNew, [{ alias: 'no id' }, { id: keyOne, alias: 'one' }])).toEqual({ id: keyNew });
    expect(connect(keyNew.toUpperCase() + '@10.0.0.1:9735', [])).toEqual({ id: keyNew });
  });
});

describe('CLN Effects: infoFetch, sendPayment, WebSocket events, and 401 handling', () => {
  let actions: ReplaySubject<any>;
  let effects: CLNEffects;
  let dispatchSpy: jasmine.Spy;
  let routerNavigateSpy: jasmine.Spy;
  let httpTestingController: HttpTestingController;
  let wsService: WebSocketClientService;
  let sessionService: SessionService;

  beforeEach(() => {
    TestBed.configureTestingModule({
      imports: [BrowserAnimationsModule, SharedModule, RouterTestingModule, HttpClientTestingModule],
      providers: [
        CLNEffects, CommonService, HttpClient, WebSocketClientService,
        { provide: SessionService, useClass: mockSessionService },
        { provide: LoggerService, useClass: mockLoggerService },
        { provide: DataService, useClass: mockDataService },
        provideMockStore({ initialState: mockRTLStoreState, selectors: [{ selector: allAPIsCallStatus, value: initCLNState.apisCallStatus }] }),
        provideMockActions(() => actions)
      ]
    });
    effects = TestBed.inject(CLNEffects);
    dispatchSpy = spyOn(TestBed.inject(Store), 'dispatch').and.callThrough();
    routerNavigateSpy = spyOn(TestBed.inject(Router), 'navigate').and.stub();
    httpTestingController = TestBed.inject(HttpTestingController);
    wsService = TestBed.inject(WebSocketClientService);
    sessionService = TestBed.inject(SessionService);
    actions = new ReplaySubject(1);
  });

  afterEach(() => {
    effects.ngOnDestroy();
    httpTestingController.verify();
    TestBed.resetTestingModule();
  });

  it('should emit SET_INFO_CLN and initialize remaining data for Bitcoin and Liquid chains', () => {
    const setItemSpy = spyOn(sessionService, 'setItem').and.callThrough();
    const emitted: any[] = [];
    actions.next(fetchInfoCLN({ payload: { loadPage: 'HOME' } }));
    const sub = effects.infoFetchCL.subscribe((action) => emitted.push(action));

    httpTestingController.expectOne((req) => req.url.endsWith('/cln/getinfo')).flush({
      id: '02cln',
      alias: 'cln-alice',
      network: 'regtest',
      version: 'v24.08',
      chains: [{ chain: 'bitcoin', network: 'regtest' }]
    });
    sub.unsubscribe();

    expect(emitted.length).toBe(1);
    expect(emitted[0].type).toBe(CLNActions.SET_INFO_CLN);
    expect(setItemSpy).toHaveBeenCalledWith('clnUnlocked', 'true');
    expect(routerNavigateSpy).toHaveBeenCalledWith(['/cln/home']);
  });

  it('should reject non-Bitcoin/non-Liquid chains with LOGOUT and alert', fakeAsync(() => {
    const emitted: any[] = [];
    actions.next(fetchInfoCLN({ payload: { loadPage: 'HOME' } }));
    const sub = effects.infoFetchCL.subscribe((action) => emitted.push(action));

    httpTestingController.expectOne((req) => req.url.endsWith('/cln/getinfo')).flush({
      id: '02alt',
      network: 'mainnet',
      chains: [{ chain: 'dogecoin' }]
    });
    expect(emitted).toEqual([{ type: RTLActions.LOGOUT, payload: 'Sorry Not Sorry, RTL is Bitcoin Only!' }]);
    tick(500);
    expect(dispatchSpy.calls.allArgs().some(([action]) => action.type === RTLActions.OPEN_ALERT)).toBeTrue();
    sub.unsubscribe();
  }));

  it('should navigate to /error on 503 and cancel an in-flight infoFetchCL on node switch', () => {
    actions.next(fetchInfoCLN({ payload: { loadPage: 'HOME' } }));
    const sub = effects.infoFetchCL.subscribe();
    httpTestingController.expectOne((req) => req.url.endsWith('/cln/getinfo')).flush(
      { message: 'Service Unavailable' },
      { status: 503, statusText: 'Service Unavailable' }
    );
    expect(routerNavigateSpy).toHaveBeenCalledWith(['/error'], { state: { errorCode: 503, errorMessage: 'Unable to Connect to Core Lightning Server.' } });

    actions.next(fetchInfoCLN({ payload: { loadPage: 'HOME' } }));
    const inFlight = httpTestingController.expectOne((req) => req.url.endsWith('/cln/getinfo'));
    actions.next(setSelectedNode({ payload: { uiMessage: UI_MESSAGES.NO_SPINNER, prevLnNodeIndex: 1, currentLnNode: { index: 2 } as any, isInitialSetup: false } }));
    expect(inFlight.cancelled).toBeTrue();
    sub.unsubscribe();
  });

  it('should save offer bookmark and refresh state after sendPaymentCL succeeds', fakeAsync(() => {
    const bookmark = { bolt12: 'lno1test', title: 'Shop', amountMSat: 1000, lastUpdatedAt: '100' };
    actions.next(sendPayment({ payload: { uiMessage: UI_MESSAGES.SEND_PAYMENT, invoice: 'lnbcrt10u1', fromDialog: true } as any }));
    const sub = effects.sendPaymentCL.subscribe();

    httpTestingController.expectOne((req) => req.method === 'POST' && req.url.endsWith('/cln/payments')).flush({
      paymentResponse: { status: 'complete', payment_hash: 'h1' },
      saveToDBResponse: bookmark
    });

    expect(dispatchSpy).toHaveBeenCalledWith(addUpdateOfferBookmark({ payload: bookmark }));
    tick(1000);
    expect(dispatchSpy).toHaveBeenCalledWith(fetchChannels());
    expect(dispatchSpy).toHaveBeenCalledWith(fetchUTXOBalances());
    expect(dispatchSpy).toHaveBeenCalledWith(fetchPayments());
    expect(dispatchSpy).toHaveBeenCalledWith(openSnackBar({ payload: 'Payment Sent Successfully and Offer Saved to Database.' }));
    expect(dispatchSpy).toHaveBeenCalledWith(sendPaymentStatus({ payload: { status: 'complete', payment_hash: 'h1' } }));
    sub.unsubscribe();
  }));

  it('should open alert on sendPaymentCL error only when fromDialog is false', () => {
    actions.next(sendPayment({ payload: { uiMessage: UI_MESSAGES.SEND_PAYMENT, invoice: 'lnbcrt10u1', fromDialog: true } as any }));
    const sub = effects.sendPaymentCL.subscribe();
    httpTestingController.expectOne((req) => req.url.endsWith('/cln/payments')).flush({ error: 'no route' }, { status: 500, statusText: 'Error' });
    expect(dispatchSpy.calls.allArgs().some(([action]) => action.type === RTLActions.OPEN_ALERT)).toBeFalse();

    dispatchSpy.calls.reset();
    actions.next(sendPayment({ payload: { uiMessage: UI_MESSAGES.SEND_PAYMENT, invoice: 'lnbcrt10u1', fromDialog: false } as any }));
    httpTestingController.expectOne((req) => req.url.endsWith('/cln/payments')).flush({ error: 'no route' }, { status: 500, statusText: 'Error' });
    expect(dispatchSpy.calls.allArgs().some(([action]) => action.type === RTLActions.OPEN_ALERT)).toBeTrue();
    sub.unsubscribe();
  });

  it('should dispatch updateInvoice when a CLN WebSocket invoice_payment event arrives', () => {
    const payment = { label: 'inv-1', msat: 5000, preimage: 'abc' };
    wsService.clWSMessages.next({ data: { [CLNWSEventTypeEnum.INVOICE_PAYMENT]: payment } });
    expect(dispatchSpy).toHaveBeenCalledWith(updateInvoice({ payload: payment }));
  });

  it('should close all dialogs and logout on 401 in handleErrorWithAlert and handleErrorWithoutAlert', () => {
    effects.handleErrorWithAlert('FetchPeers', UI_MESSAGES.NO_SPINNER, 'Peers Failed', '/api/cln/peers', { status: 401, error: 'Expired' });
    expect(dispatchSpy).toHaveBeenCalledWith(closeAllDialogs());
    expect(dispatchSpy).toHaveBeenCalledWith(logout({ payload: 'Authentication Failed: "Expired"' }));

    dispatchSpy.calls.reset();
    effects.handleErrorWithoutAlert('FetchPeers', UI_MESSAGES.NO_SPINNER, 'Failed', { status: 401, error: 'Invalid' });
    expect(dispatchSpy).toHaveBeenCalledWith(closeAllDialogs());
    expect(dispatchSpy).toHaveBeenCalledWith(logout({ payload: 'Authentication Failed: "Invalid"' }));
  });
});
