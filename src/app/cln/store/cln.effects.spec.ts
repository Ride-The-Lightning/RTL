import { TestBed, fakeAsync, tick } from '@angular/core/testing';
import { RouterTestingModule } from '@angular/router/testing';
import { Router } from '@angular/router';
import { HttpClient } from '@angular/common/http';
import { HttpClientTestingModule, HttpTestingController } from '@angular/common/http/testing';
import { BrowserAnimationsModule } from '@angular/platform-browser/animations';
import { Observable, ReplaySubject, Subscription } from 'rxjs';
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
import { APICallStatusEnum, CLNActions, CLNWSEventTypeEnum, RTLActions, UI_MESSAGES } from '../../shared/services/consts-enums-functions';
import { closeAllDialogs, closeSpinner, logout, openSnackBar, setSelectedNode } from '../../store/rtl.actions';
import { CLNInvoiceInformationComponent } from '../transactions/invoices/invoice-information-modal/invoice-information.component';

import { CLNEffects } from './cln.effects';
import { addUpdateOfferBookmark, closeChannel, detachPeer, fetchChannels, fetchInfoCLN, fetchPayments, fetchUTXOBalances, getNewAddress, removeChannel, removePeer, saveNewChannel, saveNewInvoice, saveNewPeer, sendPayment,
  sendPaymentStatus, setNewAddress, updateCLNAPICallStatus, updateInvoice } from './cln.actions';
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

  // The server's answer when the payment was sent and its outcome is not known.
  it('should say that a payment with an unknown status may still complete, not that it failed', () => {
    const error = 'Payment status unknown. The payment may still complete. Check Payments before trying again.';
    const sub = effects.sendPaymentCL.subscribe();
    [true, false].forEach((fromDialog) => {
      dispatchSpy.calls.reset();
      actions.next(sendPayment({ payload: { uiMessage: UI_MESSAGES.SEND_PAYMENT, invoice: 'lnbcrt10u1', fromDialog } as any }));
      httpTestingController.expectOne((req) => req.url.endsWith('/cln/payments')).
        flush({ type: 'unknown', message: 'Payment Status Unknown', error: error }, { status: 500, statusText: 'Error' });
      const dispatched = dispatchSpy.calls.allArgs().map(([action]) => action);
      expect(dispatchSpy).toHaveBeenCalledWith(fetchPayments());
      expect(dispatched.find((action) => action.payload?.action === 'SendPayment' && action.payload?.status === 'ERROR').payload.message).toBe(error);
      const alert = dispatched.find((action) => action.type === RTLActions.OPEN_ALERT);
      expect(alert?.payload.data.alertTitle).toBe(fromDialog ? undefined : 'Payment Status Unknown');
      expect(alert?.payload.data.message.message).toBe(fromDialog ? undefined : error);
    });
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

describe('CLN Effects: a new invoice, a channel opened and closed, a peer disconnected and a new address', () => {
  const PEER_ID = '03' + 'ab'.repeat(32);
  const CHANNEL = { id: PEER_ID, channelId: 'c'.repeat(64), force: false };
  const NEW_INVOICE = { label: 'ulbl1abc', amount_msat: 25000000, description: 'Coffee', expiry: 3600, exposeprivatechannels: true };
  const NEW_CHANNEL = { peerId: PEER_ID, amount: '250000', announce: true, feeRate: '12000perkb', minconf: null };
  let actions: ReplaySubject<any>;
  let effects: CLNEffects;
  let dispatchSpy: jasmine.Spy;
  let httpTestingController: HttpTestingController;
  let subscription: Subscription;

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
    dispatchSpy = spyOn(TestBed.inject(Store), 'dispatch');
    httpTestingController = TestBed.inject(HttpTestingController);
    actions = new ReplaySubject(1);
  });

  afterEach(() => {
    subscription?.unsubscribe();
    effects.ngOnDestroy();
    httpTestingController.verify();
    TestBed.resetTestingModule();
  });

  const run = (effect: Observable<any>, action: any) => {
    const emitted: any[] = [];
    actions.next(action);
    subscription = effect.subscribe((result) => emitted.push(result));
    return { emitted: emitted, request: httpTestingController.expectOne(() => true) };
  };

  const dispatched = () => dispatchSpy.calls.allArgs().map(([action]) => action);

  const failure = (action: string) => dispatched().find((dispatchedAction) => dispatchedAction.type === CLNActions.UPDATE_API_CALL_STATUS_CLN &&
    dispatchedAction.payload.action === action && dispatchedAction.payload.status === APICallStatusEnum.ERROR);

  const alerts = () => dispatched().filter((action) => action.type === RTLActions.OPEN_ALERT).map((action) => action.payload.data);

  const refuse = (request: any, reason: string) => request.flush({ message: 'Error', error: reason }, { status: 500, statusText: 'Internal Server Error' });

  it('posts a new invoice as entered', () => {
    const { request } = run(effects.saveNewInvoiceCL, saveNewInvoice({ payload: NEW_INVOICE }));

    expect(request.request.method).toBe('POST');
    expect(request.request.url.endsWith('/cln/invoices')).toBeTrue();
    expect(request.request.body).toEqual(NEW_INVOICE);
    request.flush({});
  });

  it('adds the new invoice to the list as unpaid, with what was entered, and then shows it', fakeAsync(() => {
    const { emitted, request } = run(effects.saveNewInvoiceCL, saveNewInvoice({ payload: NEW_INVOICE }));
    const enteredAt = Math.round(Date.now() / 1000);
    request.flush({ payment_hash: 'cd'.repeat(32), bolt11: 'lnbcrt250u1test', expires_at: 1 });

    expect(emitted.length).toBe(1);
    expect(emitted[0].type).toBe(CLNActions.ADD_INVOICE_CLN);
    expect(emitted[0].payload).toEqual(jasmine.objectContaining({ bolt11: 'lnbcrt250u1test', label: 'ulbl1abc', amount_msat: 25000000, description: 'Coffee', status: 'unpaid' }));
    expect(emitted[0].payload.expires_at - enteredAt).toBeGreaterThanOrEqual(3600);
    expect(emitted[0].payload.expires_at - enteredAt).toBeLessThan(3605);
    expect(dispatched()).toContain(updateCLNAPICallStatus({ payload: { action: 'SaveNewInvoice', status: APICallStatusEnum.COMPLETED } }));
    expect(dispatched()).toContain(closeSpinner({ payload: UI_MESSAGES.ADD_INVOICE }));
    expect(alerts().length).toBe(0);

    tick(200);
    expect(alerts()).toEqual([{ invoice: emitted[0].payload, newlyAdded: true, component: CLNInvoiceInformationComponent }]);
  }));

  it('gives the dialog the reason of the node when the invoice is refused, without an alert', fakeAsync(() => {
    const { emitted, request } = run(effects.saveNewInvoiceCL, saveNewInvoice({ payload: NEW_INVOICE }));
    refuse(request, 'Duplicate label');
    tick(200);

    expect(emitted).toEqual([{ type: RTLActions.VOID }]);
    expect(failure('SaveNewInvoice').payload.message.trim()).toBe('Duplicate Label');
    expect(dispatched()).toContain(closeSpinner({ payload: UI_MESSAGES.ADD_INVOICE }));
    expect(alerts().length).toBe(0);
  }));

  it('posts the peer, amount, fee rate and announcement of a new channel, and nothing that was not chosen', () => {
    const { request } = run(effects.openNewChannelCL, saveNewChannel({ payload: NEW_CHANNEL }));

    expect(request.request.method).toBe('POST');
    expect(request.request.url.endsWith('/cln/channels')).toBeTrue();
    expect(request.request.body).toEqual({ id: PEER_ID, amount: '250000', feerate: '12000perkb', announce: true });
    request.flush({});
  });

  it('leaves the fee rate out of a new channel when none was chosen', () => {
    const { request } = run(effects.openNewChannelCL, saveNewChannel({ payload: { ...NEW_CHANNEL, feeRate: '' } }));

    expect(request.request.body).toEqual({ id: PEER_ID, amount: '250000', announce: true });
    request.flush({});
  });

  it('posts the confirmations, the coins and the liquidity lease chosen for a new channel', () => {
    const { request } = run(effects.openNewChannelCL, saveNewChannel({
      payload: { ...NEW_CHANNEL, amount: 'all', minconf: 3, utxos: ['e'.repeat(64) + ':0', 'f'.repeat(64) + ':1'], requestAmount: '100000', compactLease: '029a002d000000004c4b40' }
    }));

    expect(request.request.body).toEqual({
      id: PEER_ID, amount: 'all', feerate: '12000perkb', announce: true, minconf: 3, utxos: ['e'.repeat(64) + ':0', 'f'.repeat(64) + ':1'], request_amt: '100000', compact_lease: '029a002d000000004c4b40'
    });
    request.flush({});
  });

  it('fetches the channels and the balances again and says so, once a channel is opened', () => {
    const { emitted, request } = run(effects.openNewChannelCL, saveNewChannel({ payload: NEW_CHANNEL }));
    request.flush({ txid: 'e'.repeat(64), channel_id: 'c'.repeat(64) });

    expect(emitted).toEqual([fetchChannels()]);
    expect(dispatched()).toContain(updateCLNAPICallStatus({ payload: { action: 'SaveNewChannel', status: APICallStatusEnum.COMPLETED } }));
    expect(dispatched()).toContain(closeSpinner({ payload: UI_MESSAGES.OPEN_CHANNEL }));
    expect(dispatched()).toContain(openSnackBar({ payload: 'Channel Added Successfully!' }));
    expect(dispatched()).toContain(fetchUTXOBalances());
  });

  it('gives the dialog the reason of the node when the channel is not opened, without an alert', () => {
    const { emitted, request } = run(effects.openNewChannelCL, saveNewChannel({ payload: NEW_CHANNEL }));
    refuse(request, 'Could not afford 250000sat');

    expect(emitted).toEqual([{ type: RTLActions.VOID }]);
    expect(failure('SaveNewChannel').payload.message.trim()).toBe('Could Not Afford 250000sat');
    expect(dispatched()).not.toContain(openSnackBar({ payload: 'Channel Added Successfully!' }));
    expect(dispatched()).not.toContain(fetchUTXOBalances());
    expect(alerts().length).toBe(0);
  });

  it('asks the node to close a channel with the peer, and to close it alone only when forced', () => {
    const cooperative = run(effects.closeChannelCL, closeChannel({ payload: CHANNEL }));
    expect(cooperative.request.request.method).toBe('POST');
    expect(cooperative.request.request.url.endsWith('/cln/channels/close')).toBeTrue();
    expect(cooperative.request.request.body).toEqual({ id: CHANNEL.channelId, unilateraltimeout: null });
    cooperative.request.flush({});
    subscription.unsubscribe();

    const forced = run(effects.closeChannelCL, closeChannel({ payload: { ...CHANNEL, force: true } }));
    expect(forced.request.request.body).toEqual({ id: CHANNEL.channelId, unilateraltimeout: 1 });
    forced.request.flush({});
  });

  it('removes a closed channel from the list, fetches the channels and the balances again and says so', () => {
    const { emitted, request } = run(effects.closeChannelCL, closeChannel({ payload: CHANNEL }));
    request.flush({ type: 'mutual', txid: 'e'.repeat(64) });

    expect(emitted).toEqual([removeChannel({ payload: CHANNEL })]);
    expect(dispatched()).toContain(closeSpinner({ payload: UI_MESSAGES.CLOSE_CHANNEL }));
    expect(dispatched()).toContain(fetchChannels());
    expect(dispatched()).toContain(fetchUTXOBalances());
    expect(dispatched()).toContain(openSnackBar({ payload: 'Channel Closed Successfully!' }));
  });

  it('keeps a channel in the list and shows an alert with the reason of the node when it is not closed', () => {
    const { emitted, request } = run(effects.closeChannelCL, closeChannel({ payload: { ...CHANNEL, force: true } }));
    refuse(request, 'Peer has no active channel');

    expect(emitted).toEqual([{ type: RTLActions.VOID }]);
    expect(alerts().map((alert) => alert.alertTitle)).toEqual(['Unable to Close Channel. Try again later.']);
    expect(alerts()[0].message.message.trim()).toBe('Peer Has No Active Channel');
    expect(dispatched()).toContain(closeSpinner({ payload: UI_MESSAGES.FORCE_CLOSE_CHANNEL }));
    expect(dispatched()).not.toContain(fetchChannels());
  });

  it('removes a peer from the list and says so, once it is disconnected', () => {
    const { emitted, request } = run(effects.detachPeerCL, detachPeer({ payload: { id: PEER_ID, force: false } }));
    expect(request.request.method).toBe('POST');
    expect(request.request.url.endsWith('/cln/peers/disconnect')).toBeTrue();
    expect(request.request.body).toEqual({ id: PEER_ID, force: false });
    request.flush({});

    expect(emitted).toEqual([removePeer({ payload: { id: PEER_ID } })]);
    expect(dispatched()).toContain(openSnackBar({ payload: 'Peer Disconnected Successfully!' }));
  });

  it('keeps a peer in the list and shows an alert when it is not disconnected', () => {
    const { emitted, request } = run(effects.detachPeerCL, detachPeer({ payload: { id: PEER_ID, force: false } }));
    refuse(request, 'Peer has (at least one) channel in state CHANNELD_NORMAL');

    expect(emitted).toEqual([{ type: RTLActions.VOID }]);
    expect(alerts().map((alert) => alert.alertTitle)).toEqual(['Unable to Detach Peer. Try again later.']);
    expect(dispatched()).not.toContain(openSnackBar({ payload: 'Peer Disconnected Successfully!' }));
  });

  it('requests a new address of the chosen type, and hands the address of that type to the page that asked', () => {
    const { emitted, request } = run(effects.getNewAddressCL, getNewAddress({ payload: { addressId: '4', addressCode: 'p2tr', addressTp: 'Taproot (P2TR)', addressDetails: 'Pay to taproot pubkey' } }));
    expect(request.request.method).toBe('POST');
    expect(request.request.url.endsWith('/cln/onchain/newaddr')).toBeTrue();
    expect(request.request.body).toEqual({ addresstype: 'p2tr' });
    request.flush({ bech32: 'bcrt1qotheraddress', p2tr: 'bcrt1pnewaddress' });
    expect(emitted).toEqual([setNewAddress({ payload: 'bcrt1pnewaddress' })]);

    const handed: any[] = [];
    actions.next(emitted[0]);
    subscription.add(effects.setNewAddressCL.subscribe((address) => handed.push(address)));
    expect(handed).toEqual(['bcrt1pnewaddress']);
  });

  it('shows an alert when the node gives no new address', () => {
    const { emitted, request } = run(effects.getNewAddressCL, getNewAddress({ payload: { addressId: '0', addressCode: 'bech32', addressTp: 'Bech32 (P2WKH)', addressDetails: 'Pay to witness key hash' } }));
    refuse(request, 'Keys exhausted');

    expect(emitted).toEqual([{ type: RTLActions.VOID }]);
    expect(alerts().map((alert) => alert.alertTitle)).toEqual(['Generate New Address Failed']);
  });
});
