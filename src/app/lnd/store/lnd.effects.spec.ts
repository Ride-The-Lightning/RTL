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
import { APICallStatusEnum, LNDActions, LNDWSEventTypeEnum, RTLActions, UI_MESSAGES } from '../../shared/services/consts-enums-functions';
import { closeAllDialogs, closeSpinner, logout, openSnackBar, setSelectedNode } from '../../store/rtl.actions';
import { InvoiceInformationComponent } from '../transactions/invoice-information-modal/invoice-information.component';

import { LNDEffects } from './lnd.effects';
import { backupChannels, cancelInvoice, channelLookup, closeChannel, detachPeer, fetchGraphNode, fetchInfoLND, getQueryRoutes, initWallet, invoiceLookup, paymentLookup, peerLookup, restoreChannels, saveNewPeer, sendPayment, updateInvoice, verifyChannel,
  fetchOffers, saveNewOffer, saveOfferInvoice, setOfferDisabled, fetchBalanceBlockchain, fetchChannels, fetchInvoices, fetchPendingChannels, getNewAddress, saveNewChannel, saveNewInvoice, setNewAddress, updateLNDAPICallStatus } from './lnd.actions';
import { allAPIsCallStatus } from './lnd.selector';
import { initLNDState } from './lnd.state';

describe('LND Effects: sendPayment', () => {
  let actions: ReplaySubject<any>;
  let effects: LNDEffects;
  let dispatchSpy: jasmine.Spy;
  let httpTestingController: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      imports: [BrowserAnimationsModule, SharedModule, RouterTestingModule, HttpClientTestingModule],
      providers: [
        LNDEffects, CommonService, HttpClient, WebSocketClientService,
        { provide: SessionService, useClass: mockSessionService },
        { provide: LoggerService, useClass: mockLoggerService },
        { provide: DataService, useClass: mockDataService },
        provideMockStore({ initialState: mockRTLStoreState, selectors: [{ selector: allAPIsCallStatus, value: initLNDState.apisCallStatus }] }),
        provideMockActions(() => actions)
      ]
    });
    effects = TestBed.inject(LNDEffects);
    dispatchSpy = spyOn(TestBed.inject(Store), 'dispatch');
    httpTestingController = TestBed.inject(HttpTestingController);
    actions = new ReplaySubject(1);
  });

  // Send one payment and fail it the way the server reports a no-route failure under a fee limit.
  const failWithNoRoute = (fromDialog: boolean, done: DoneFn, check: (dispatched: any[]) => void) => {
    actions.next(sendPayment({ payload: { uiMessage: UI_MESSAGES.SEND_PAYMENT, payment_request: 'lnbcrt100u1test', amp: false, fee_limit_sat: 500, fee_limit_type: 'default', fromDialog } }));
    const sub = effects.sendPayment.subscribe(() => {
      check(dispatchSpy.calls.allArgs().map(([action]) => action));
      done();
      setTimeout(() => sub.unsubscribe());
    });
    const req = httpTestingController.expectOne((request) => request.url.endsWith('/payments/send'));
    expect(req.request.body.fee_limit_type).toBeUndefined();
    expect(req.request.body.fee_limit_sat).toBe(500);
    req.flush({ message: 'Send Payment Error', error: 'No Route ', cheapest_route_fee_sat: 500000 }, { status: 500, statusText: 'Internal Server Error' });
  };

  it('should tell the Send Payment dialog what the cheapest route costs', (done) => {
    failWithNoRoute(true, done, (dispatched) => {
      const status = dispatched.find((action) => action.payload?.action === 'SendPayment' && action.payload?.status === 'ERROR');
      expect(status.payload.message).toBe('Payment not sent. Nothing was paid. The cheapest route LND found costs 500,000 Sats in fees, more than the default max fee of 500 Sats. ' +
        'If you\'re willing to pay that fee, raise the limit in Advanced Options and send again.');
    });
  });

  it('should tell Home > Pay what the cheapest route costs, and where to raise the limit', (done) => {
    failWithNoRoute(false, done, (dispatched) => {
      const alert = dispatched.find((action) => action.payload?.data?.alertTitle === 'Send Payment Failed');
      expect(alert.payload.data.message.message).toBe('Payment not sent. Nothing was paid. The cheapest route LND found costs 500,000 Sats in fees, more than the default max fee of 500 Sats. ' +
        'If you\'re willing to pay that fee, use Send Payment under Transactions > Payments and set a higher limit in Advanced Options.');
    });
  });

  // The server's answer when the payment was sent and its outcome is not known.
  const unknownStatus = { type: 'unknown', message: 'Payment Status Unknown', error: 'Payment status unknown. The payment may still complete. Check Payments before trying again.' };

  const endWithUnknownStatus = (payload: any, done: DoneFn, check: (dispatched: any[], result: any) => void) => {
    actions.next(sendPayment({ payload: { uiMessage: UI_MESSAGES.SEND_PAYMENT, payment_request: 'lnbcrt100u1test', amp: false, fee_limit_sat: 500, ...payload } }));
    const sub = effects.sendPayment.subscribe((result) => {
      const dispatched = dispatchSpy.calls.allArgs().map(([action]) => action);
      expect(dispatched.some((action) => action.type === LNDActions.FETCH_PAYMENTS_LND)).toBeTrue();
      expect(dispatched.some((action) => action.type === RTLActions.CLOSE_SPINNER)).toBeTrue();
      check(dispatched, result);
      done();
      setTimeout(() => sub.unsubscribe());
    });
    httpTestingController.expectOne((request) => request.url.endsWith('/payments/send')).
      flush(unknownStatus, { status: 500, statusText: 'Internal Server Error' });
  };

  it('should tell the Send Payment dialog that the payment may still complete', (done) => {
    endWithUnknownStatus({ fromDialog: true }, done, (dispatched) => {
      const status = dispatched.find((action) => action.payload?.action === 'SendPayment' && action.payload?.status === 'ERROR');
      expect(status.payload.message).toBe(unknownStatus.error);
    });
  });

  it('should not title an unknown payment status as a failed payment', (done) => {
    endWithUnknownStatus({ fromDialog: false }, done, (dispatched) => {
      const alert = dispatched.find((action) => action.payload?.data?.alertTitle);
      expect(alert.payload.data.alertTitle).toBe('Payment Status Unknown');
      expect(alert.payload.data.message.message).toBe(unknownStatus.error);
    });
  });

  it('should hand an unknown payment status to the rebalance dialog as unknown', (done) => {
    endWithUnknownStatus({ fromDialog: true, allow_self_payment: true }, done, (dispatched, result) => {
      expect(result).toEqual({ type: LNDActions.SEND_PAYMENT_STATUS_LND, payload: { type: 'unknown', error: unknownStatus.error } });
    });
  });

  afterEach(() => {
    httpTestingController.verify();
    TestBed.resetTestingModule();
  });
});

// Issue #494: the recovery window has to reach the server for LND to rescan a restored wallet.
describe('LND Effects: initWallet', () => {
  let actions: ReplaySubject<any>;
  let effects: LNDEffects;
  let httpTestingController: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      imports: [BrowserAnimationsModule, SharedModule, RouterTestingModule, HttpClientTestingModule],
      providers: [
        LNDEffects, CommonService, HttpClient, WebSocketClientService,
        { provide: SessionService, useClass: mockSessionService },
        { provide: LoggerService, useClass: mockLoggerService },
        { provide: DataService, useClass: mockDataService },
        provideMockStore({ initialState: mockRTLStoreState, selectors: [{ selector: allAPIsCallStatus, value: initLNDState.apisCallStatus }] }),
        provideMockActions(() => actions)
      ]
    });
    effects = TestBed.inject(LNDEffects);
    httpTestingController = TestBed.inject(HttpTestingController);
    actions = new ReplaySubject(1);
  });

  const sentBody = (payload) => {
    actions.next(initWallet({ payload }));
    const sub = effects.initWallet.subscribe();
    const req = httpTestingController.expectOne((request) => request.url.endsWith('/wallet/initwallet'));
    req.flush('Successful');
    sub.unsubscribe();
    return req.request.body;
  };

  it('posts the recovery window of a restored wallet', () => {
    expect(sentBody({ pwd: 'cHdk', cipher: ['one', 'two'], recoveryWindow: 2500 })).
      toEqual({ wallet_password: 'cHdk', cipher_seed_mnemonic: ['one', 'two'], aezeed_passphrase: '', recovery_window: 2500 });
    expect(sentBody({ pwd: 'cHdk', cipher: ['one', 'two'], recoveryWindow: 0 }).recovery_window).toBe(0);
  });

  it('posts no recovery window for a newly generated seed', () => {
    expect(sentBody({ pwd: 'cHdk', cipher: ['one', 'two'] })).
      toEqual({ wallet_password: 'cHdk', cipher_seed_mnemonic: ['one', 'two'], aezeed_passphrase: '' });
  });

  afterEach(() => {
    httpTestingController.verify();
    TestBed.resetTestingModule();
  });
});

// A value that goes into the path of a request URL is one segment of it, whatever it contains.
describe('LND Effects: values in a request path', () => {
  let actions: ReplaySubject<any>;
  let effects: LNDEffects;
  let httpTestingController: HttpTestingController;
  const value = 'ab/../cd?e=f#g';

  beforeEach(() => {
    TestBed.configureTestingModule({
      imports: [BrowserAnimationsModule, SharedModule, RouterTestingModule, HttpClientTestingModule],
      providers: [
        LNDEffects, CommonService, HttpClient, WebSocketClientService,
        { provide: SessionService, useClass: mockSessionService },
        { provide: LoggerService, useClass: mockLoggerService },
        { provide: DataService, useClass: mockDataService },
        provideMockStore({ initialState: mockRTLStoreState, selectors: [{ selector: allAPIsCallStatus, value: initLNDState.apisCallStatus }] }),
        provideMockActions(() => actions)
      ]
    });
    effects = TestBed.inject(LNDEffects);
    httpTestingController = TestBed.inject(HttpTestingController);
    actions = new ReplaySubject(1);
  });

  // The URL the browser requests once the effect has run, relative URLs resolved as it resolves them.
  const requestedUrl = (action, effect: string) => {
    actions.next(action);
    const sub = effects[effect].subscribe();
    const req = httpTestingController.expectOne(() => true);
    req.flush({});
    sub.unsubscribe();
    return new URL(req.request.urlWithParams, 'http://localhost:3000/rtl/');
  };
  const requestedPath = (action, effect: string) => requestedUrl(action, effect).pathname;

  it('requests the node route with the looked up pubkey as its last segment', () => {
    expect(requestedPath(peerLookup({ payload: value }), 'peerLookup')).toBe('/rtl/api/lnd/network/node/' + encodeURIComponent(value));
    expect(requestedPath(fetchGraphNode({ payload: { pubkey: value } }), 'graphNodeFetch')).toBe('/rtl/api/lnd/network/node/' + encodeURIComponent(value));
  });

  it('requests the edge route with the looked up channel id as its last segment', () => {
    expect(requestedPath(channelLookup({ payload: { uiMessage: UI_MESSAGES.SEARCHING_CHANNEL, channelID: value } }), 'channelLookup')).
      toBe('/rtl/api/lnd/network/edge/' + encodeURIComponent(value));
  });

  it('requests the payment lookup route with the payment hash as its last segment', () => {
    expect(requestedPath(paymentLookup({ payload: value }), 'paymentLookup')).toBe('/rtl/api/lnd/payments/lookup/' + encodeURIComponent(value));
  });

  it('sends the payment hash or address of an invoice lookup as one query value', () => {
    const byHash = requestedUrl(invoiceLookup({ payload: { openSnackBar: false, paymentHash: 'ab&cd=ef#g==' } }), 'invoiceLookup');
    expect(byHash.pathname).toBe('/rtl/api/lnd/invoices/lookup');
    expect(Array.from(byHash.searchParams.entries())).toEqual([['payment_hash', 'ab&cd=ef#g==']]);
    const byAddress = requestedUrl(invoiceLookup({ payload: { openSnackBar: false, paymentAddress: 'ab&cd=ef#g==' } }), 'invoiceLookup');
    expect(Array.from(byAddress.searchParams.entries())).toEqual([['payment_addr', 'ab&cd=ef#g==']]);
  });

  it('requests the routes route with the destination pubkey and the amount as its last two segments', () => {
    expect(requestedPath(getQueryRoutes({ payload: { destPubkey: value, amount: 1000 } }), 'queryRoutesFetch')).
      toBe('/rtl/api/lnd/network/routes/' + encodeURIComponent(value) + '/1000');
  });

  it('requests the channel route with the closed channel point as its last segment, and its options as query values', () => {
    const url = requestedUrl(closeChannel({ payload: { channelPoint: value, forcibly: false, targetConf: 6 } }), 'closeChannel');
    expect(url.pathname).toBe('/rtl/api/lnd/channels/' + encodeURIComponent(value));
    expect(Array.from(url.searchParams.entries())).toEqual([['force', 'false'], ['target_conf', '6']]);
    const withFee = requestedUrl(closeChannel({ payload: { channelPoint: value, forcibly: false, satPerVByte: 12 } }), 'closeChannel');
    expect(Array.from(withFee.searchParams.entries())).toEqual([['force', 'false'], ['sat_per_vbyte', '12']]);
  });

  it('requests the peer route with the detached pubkey as its last segment', () => {
    expect(requestedPath(detachPeer({ payload: { pubkey: value } }), 'detachPeer')).toBe('/rtl/api/lnd/peers/' + encodeURIComponent(value));
  });

  it('requests the channel backup routes with the channel point as their last segment', () => {
    expect(requestedPath(backupChannels({ payload: { uiMessage: UI_MESSAGES.NO_SPINNER, channelPoint: value, showMessage: '' } }), 'backupChannels')).
      toBe('/rtl/api/lnd/channels/backup/' + encodeURIComponent(value));
    expect(requestedPath(verifyChannel({ payload: { channelPoint: value } }), 'verifyChannel')).toBe('/rtl/api/lnd/channels/backup/verify/' + encodeURIComponent(value));
    expect(requestedPath(restoreChannels({ payload: { channelPoint: value } }), 'restoreChannels')).toBe('/rtl/api/lnd/channels/backup/restore/' + encodeURIComponent(value));
  });

  afterEach(() => {
    httpTestingController.verify();
    TestBed.resetTestingModule();
  });
});

// LND lists pubkeys in lower case. The peer the dialog goes on with is the one that was entered.
describe('LND Effects: saveNewPeer', () => {
  let actions: ReplaySubject<any>;
  let effects: LNDEffects;
  let httpTestingController: HttpTestingController;
  const keyOne = '02' + '1a'.repeat(32);
  const keyNew = '03' + 'ab'.repeat(32);
  const keyTwo = '02' + '2c'.repeat(32);

  beforeEach(() => {
    TestBed.configureTestingModule({
      imports: [BrowserAnimationsModule, SharedModule, RouterTestingModule, HttpClientTestingModule],
      providers: [
        LNDEffects, CommonService, HttpClient, WebSocketClientService,
        { provide: SessionService, useClass: mockSessionService },
        { provide: LoggerService, useClass: mockLoggerService },
        { provide: DataService, useClass: mockDataService },
        provideMockStore({ initialState: mockRTLStoreState, selectors: [{ selector: allAPIsCallStatus, value: initLNDState.apisCallStatus }] }),
        provideMockActions(() => actions)
      ]
    });
    effects = TestBed.inject(LNDEffects);
    httpTestingController = TestBed.inject(HttpTestingController);
    actions = new ReplaySubject(1);
  });

  const connect = (pubkey: string, peersAfterConnect: any[]) => {
    let emitted: any = null;
    actions.next(saveNewPeer({ payload: { pubkey: pubkey, host: '10.0.0.1:9735', perm: false } }));
    const sub = effects.saveNewPeer.subscribe((action) => { emitted = action; });
    const req = httpTestingController.expectOne(() => true);
    req.flush(peersAfterConnect);
    sub.unsubscribe();
    return { posted: req.request.body, emitted: emitted };
  };

  it('posts the pubkey in lower case', () => {
    expect(connect(keyNew.toUpperCase(), []).posted.pubkey).toBe(keyNew);
  });

  it('reports the entered peer as the newly added one, wherever it is in the list', () => {
    const peers = [{ pub_key: keyOne, alias: 'one' }, { pub_key: keyTwo, alias: 'two' }, { pub_key: keyNew, alias: 'new' }];
    expect(connect(keyNew, peers).emitted.payload.peer).toEqual({ pub_key: keyNew, alias: 'new' });
    expect(connect(keyNew.toUpperCase(), peers).emitted.payload.peer).toEqual({ pub_key: keyNew, alias: 'new' });
  });

  it('reports the entered pubkey when the list does not have the peer', () => {
    const peers = [{ pub_key: keyOne, alias: 'one' }, { pub_key: keyTwo, alias: 'two' }];
    expect(connect(keyNew.toUpperCase(), peers).emitted.payload.peer).toEqual({ pub_key: keyNew });
    expect(connect(keyNew, []).emitted.payload.peer).toEqual({ pub_key: keyNew });
  });
});

describe('LND Effects: cancelInvoice', () => {
  const invoice = { r_hash: 'ab'.repeat(32), payment_request: 'lnbcrt10u1test', value: '1000', memo: 'test', state: 'OPEN' };
  let actions: ReplaySubject<any>;
  let effects: LNDEffects;
  let dispatchSpy: jasmine.Spy;
  let httpTestingController: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      imports: [BrowserAnimationsModule, SharedModule, RouterTestingModule, HttpClientTestingModule],
      providers: [
        LNDEffects, CommonService, HttpClient, WebSocketClientService,
        { provide: SessionService, useClass: mockSessionService },
        { provide: LoggerService, useClass: mockLoggerService },
        { provide: DataService, useClass: mockDataService },
        provideMockStore({ initialState: mockRTLStoreState, selectors: [{ selector: allAPIsCallStatus, value: initLNDState.apisCallStatus }] }),
        provideMockActions(() => actions)
      ]
    });
    effects = TestBed.inject(LNDEffects);
    dispatchSpy = spyOn(TestBed.inject(Store), 'dispatch');
    httpTestingController = TestBed.inject(HttpTestingController);
    actions = new ReplaySubject(1);
    actions.next(cancelInvoice({ payload: { invoice: invoice } }));
  });

  it('should post the payment hash of the invoice and mark the invoice as cancelled', () => {
    const emitted: any[] = [];
    const sub = effects.cancelInvoice.subscribe((action) => emitted.push(action));
    const req = httpTestingController.expectOne((request) => request.url.endsWith('/lnd/invoices/cancel'));
    expect(req.request.method).toBe('POST');
    expect(req.request.body).toEqual({ paymentHash: invoice.r_hash });
    req.flush({ r_hash: invoice.r_hash, state: 'CANCELED' });

    expect(emitted).toEqual([updateInvoice({ payload: { ...invoice, state: 'CANCELED' } })]);
    expect(dispatchSpy.calls.allArgs().map(([action]) => action.payload)).toContain('Invoice Cancelled Successfully.');
    sub.unsubscribe();
  });

  it('should leave the invoice as it is and say why when the node does not cancel it', () => {
    const emitted: any[] = [];
    const sub = effects.cancelInvoice.subscribe((action) => emitted.push(action));
    const req = httpTestingController.expectOne((request) => request.url.endsWith('/lnd/invoices/cancel'));
    req.flush({ message: 'Cancel Invoice Error', error: 'invoice already settled' }, { status: 500, statusText: 'Internal Server Error' });

    expect(emitted.map((action) => action.type)).toEqual(['VOID']);
    const alert = dispatchSpy.calls.allArgs().map(([action]) => action).find((action) => action.payload?.data?.alertTitle === 'Cancel Invoice Failed');
    expect(alert).toBeDefined();
    expect(alert.payload.data.message.message.trim()).toBe('Invoice Already Settled');
    sub.unsubscribe();
  });

  afterEach(() => {
    httpTestingController.verify();
    TestBed.resetTestingModule();
  });
});

describe('LND Effects: offers', () => {
  let actions: ReplaySubject<any>;
  let effects: LNDEffects;
  let dispatchSpy: jasmine.Spy;
  let httpTestingController: HttpTestingController;
  const OFFER = { offer: 'lno1abc', offer_hash: 'aa', disabled: false, decoded: true, description: 'Coffee' };

  beforeEach(() => {
    TestBed.configureTestingModule({
      imports: [BrowserAnimationsModule, SharedModule, RouterTestingModule, HttpClientTestingModule],
      providers: [
        LNDEffects, CommonService, HttpClient, WebSocketClientService,
        { provide: SessionService, useClass: mockSessionService },
        { provide: LoggerService, useClass: mockLoggerService },
        { provide: DataService, useClass: mockDataService },
        provideMockStore({ initialState: mockRTLStoreState, selectors: [{ selector: allAPIsCallStatus, value: initLNDState.apisCallStatus }] }),
        provideMockActions(() => actions)
      ]
    });
    effects = TestBed.inject(LNDEffects);
    dispatchSpy = spyOn(TestBed.inject(Store), 'dispatch');
    httpTestingController = TestBed.inject(HttpTestingController);
    actions = new ReplaySubject(1);
  });

  // Run one effect for one action, answer its request, and give back what the effect emitted,
  // what it dispatched on the way, and the request.
  const run = (action, effect: string, reply: any, options?: { status: number, statusText: string }) => {
    const emitted: any[] = [];
    actions.next(action);
    const sub = effects[effect].subscribe((result) => emitted.push(result));
    const req = httpTestingController.expectOne(() => true);
    if (options) { req.flush(reply, options); } else { req.flush(reply); }
    sub.unsubscribe();
    return { emitted, dispatched: dispatchSpy.calls.allArgs().map(([dispatchedAction]) => dispatchedAction), request: req.request };
  };
  const statusOf = (dispatched: any[], action: string) => dispatched.filter((item) => item.payload?.action === action).map((item) => item.payload.status);

  it('stores the offers the server lists', () => {
    const { emitted, dispatched, request } = run(fetchOffers(), 'offersFetch', { offers: [OFFER] });
    expect(request.method).toBe('GET');
    expect(request.url.endsWith('/offers')).toBeTrue();
    expect(emitted[0].payload).toEqual({ offers: [OFFER], unavailable: '' });
    expect(statusOf(dispatched, 'FetchOffers')).toEqual(['INITIATED', 'COMPLETED']);
  });

  it('stores why a node has no offers, as a finished call and not an error', () => {
    ['OFFERS_DISABLED', 'OFFERS_UNSUPPORTED'].forEach((code) => {
      dispatchSpy.calls.reset();
      const { emitted, dispatched } = run(fetchOffers(), 'offersFetch', { message: 'Fetching Offers Failed.', error: 'not available', code }, { status: 501, statusText: 'Not Implemented' });
      expect(emitted[0].payload).toEqual({ offers: [], unavailable: code });
      expect(statusOf(dispatched, 'FetchOffers')).toEqual(['INITIATED', 'COMPLETED']);
    });
  });

  it('reports any other failure to list offers as an error', () => {
    const { emitted, dispatched } = run(fetchOffers(), 'offersFetch', { message: 'Fetching Offers Failed.', error: 'connection refused' }, { status: 500, statusText: 'Internal Server Error' });
    expect(emitted[0].type).toBe('VOID');
    expect(statusOf(dispatched, 'FetchOffers')).toEqual(['INITIATED', 'ERROR']);
  });

  it('reports a 501 without a known code as an error', () => {
    const { emitted, dispatched } = run(fetchOffers(), 'offersFetch', { message: 'Fetching Offers Failed.', error: 'not implemented' }, { status: 501, statusText: 'Not Implemented' });
    expect(emitted[0].type).toBe('VOID');
    expect(statusOf(dispatched, 'FetchOffers')).toEqual(['INITIATED', 'ERROR']);
  });

  it('posts a new offer as entered and adds the created offer to the list', () => {
    const payload = { description: 'Coffee', amountMsat: 15000000, publicNodeId: true };
    const { emitted, dispatched, request } = run(saveNewOffer({ payload }), 'saveNewOffer', OFFER);
    expect(request.method).toBe('POST');
    expect(request.url.endsWith('/offers')).toBeTrue();
    expect(request.body).toEqual(payload);
    expect(emitted[0].payload).toEqual(OFFER);
    expect(statusOf(dispatched, 'SaveNewOffer')).toEqual(['INITIATED', 'COMPLETED']);
  });

  it('gives the create dialog the node\'s reason when the offer is refused', () => {
    const { emitted, dispatched } = run(saveNewOffer({ payload: {} }), 'saveNewOffer', { message: 'Create Offer Failed.', error: 'could not find any routes to self' }, { status: 500, statusText: 'Internal Server Error' });
    expect(emitted[0].type).toBe('VOID');
    const failed = dispatched.find((item) => item.payload?.action === 'SaveNewOffer' && item.payload?.status === 'ERROR');
    expect(failed.payload.message.toLowerCase()).toContain('could not find any routes to self');
  });

  it('posts the offer hash to the disable route and stores the state the server answers', () => {
    const { emitted, request } = run(setOfferDisabled({ payload: { offerHash: 'aa', disabled: true } }), 'setOfferDisabled', { offer_hash: 'aa', disabled: true });
    expect(request.method).toBe('POST');
    expect(request.url.endsWith('/offers/disable')).toBeTrue();
    expect(request.body).toEqual({ offerHash: 'aa' });
    expect(emitted[0].payload).toEqual({ offer_hash: 'aa', disabled: true });
  });

  it('posts the offer hash to the enable route', () => {
    const { emitted, request } = run(setOfferDisabled({ payload: { offerHash: 'aa', disabled: false } }), 'setOfferDisabled', { offer_hash: 'aa', disabled: false });
    expect(request.url.endsWith('/offers/enable')).toBeTrue();
    expect(emitted[0].payload).toEqual({ offer_hash: 'aa', disabled: false });
  });

  it('leaves the offer as it is and shows the error when the change fails', () => {
    const { emitted, dispatched } = run(setOfferDisabled({ payload: { offerHash: 'aa', disabled: true } }), 'setOfferDisabled', { message: 'Disable Offer Failed.', error: 'offer not found' }, { status: 404, statusText: 'Not Found' });
    expect(emitted[0].type).toBe('VOID');
    expect(dispatched.some((item) => item.payload?.data?.alertTitle === 'Disable Offer Failed')).toBeTrue();
  });

  afterEach(() => {
    httpTestingController.verify();
    TestBed.resetTestingModule();
  });
});

// The invoice of an offer exists only once it is paid, so it arrives as a new invoice and
// without a payment request.
describe('LND Effects: an invoice update from the node', () => {
  let dispatchSpy: jasmine.Spy;
  let wsService: WebSocketClientService;
  const offerInvoice = (state: string) => ({
    r_hash: 'cd'.repeat(32), payment_request: '', value: '21000', amt_paid_sat: state === 'SETTLED' ? '21000' : '0', memo: 'beans', state,
    bolt12_detail: { offer_hash: 'aa'.repeat(32), invreq_payer_id: '03' + 'ef'.repeat(32), quantity: '0', payer_note: '' }
  });

  beforeEach(() => {
    TestBed.configureTestingModule({
      imports: [BrowserAnimationsModule, SharedModule, RouterTestingModule, HttpClientTestingModule],
      providers: [
        LNDEffects, CommonService, HttpClient, WebSocketClientService,
        { provide: SessionService, useClass: mockSessionService },
        { provide: LoggerService, useClass: mockLoggerService },
        { provide: DataService, useClass: mockDataService },
        provideMockStore({ initialState: mockRTLStoreState, selectors: [{ selector: allAPIsCallStatus, value: initLNDState.apisCallStatus }] }),
        provideMockActions(() => new ReplaySubject(1))
      ]
    });
    TestBed.inject(LNDEffects);
    wsService = TestBed.inject(WebSocketClientService);
    dispatchSpy = spyOn(TestBed.inject(Store), 'dispatch');
  });

  const receive = (result: any) => {
    dispatchSpy.calls.reset();
    wsService.lndWSMessages.next({ type: 'invoice', source: 'LND', result });
    return dispatchSpy.calls.allArgs().map(([action]) => action);
  };

  it('saves an offer\'s settled invoice and says the offer was paid', () => {
    const dispatched = receive(offerInvoice('SETTLED'));
    expect(dispatched.find((action) => action.type === saveOfferInvoice.type).payload).toEqual(offerInvoice('SETTLED'));
    expect(dispatched.find((action) => action.type === RTLActions.OPEN_SNACK_BAR).payload).toBe('Offer paid: beans (21,000 Sats).');
    expect(dispatched.some((action) => action.type === updateInvoice.type)).toBeFalse();
  });

  it('saves an offer\'s invoice that is not settled yet without saying it was paid', () => {
    const dispatched = receive(offerInvoice('OPEN'));
    expect(dispatched.find((action) => action.type === saveOfferInvoice.type).payload).toEqual(offerInvoice('OPEN'));
    expect(dispatched.some((action) => action.type === RTLActions.OPEN_SNACK_BAR)).toBeFalse();
  });

  it('updates an invoice that has a payment request as before', () => {
    const invoice = { r_hash: 'ab'.repeat(32), payment_request: 'lnbcrt10u1test', value: '1000', state: 'SETTLED' };
    const dispatched = receive(invoice);
    expect(dispatched.map((action) => action.type)).toEqual([updateInvoice.type]);
    expect(dispatched[0].payload).toEqual(invoice);
  });

  it('ignores an invoice with neither a payment request nor an offer', () => {
    expect(receive({ r_hash: 'ab'.repeat(32), payment_request: '', value: '1000', state: 'SETTLED' })).toEqual([]);
  });

  afterEach(() => {
    TestBed.resetTestingModule();
  });
});

describe('LND Effects: infoFetch, WebSocket events, and 401 handling', () => {
  let actions: ReplaySubject<any>;
  let effects: LNDEffects;
  let dispatchSpy: jasmine.Spy;
  let routerNavigateSpy: jasmine.Spy;
  let httpTestingController: HttpTestingController;
  let wsService: WebSocketClientService;
  let sessionService: SessionService;

  beforeEach(() => {
    TestBed.configureTestingModule({
      imports: [BrowserAnimationsModule, SharedModule, RouterTestingModule, HttpClientTestingModule],
      providers: [
        LNDEffects, CommonService, HttpClient, WebSocketClientService,
        { provide: SessionService, useClass: mockSessionService },
        { provide: LoggerService, useClass: mockLoggerService },
        { provide: DataService, useClass: mockDataService },
        provideMockStore({ initialState: mockRTLStoreState, selectors: [{ selector: allAPIsCallStatus, value: initLNDState.apisCallStatus }] }),
        provideMockActions(() => actions)
      ]
    });
    effects = TestBed.inject(LNDEffects);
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

  it('should emit SET_INFO_LND, set lndUnlocked, and navigate home for a Bitcoin LND node', () => {
    const setItemSpy = spyOn(sessionService, 'setItem').and.callThrough();
    const emitted: any[] = [];
    actions.next(fetchInfoLND({ payload: { loadPage: 'HOME' } }));
    const sub = effects.infoFetch.subscribe((action) => emitted.push(action));

    httpTestingController.expectOne((req) => req.url.endsWith('/lnd/getinfo')).flush({
      identity_pubkey: '02aaa',
      alias: 'alice',
      version: '0.18.3-beta commit=abc',
      chains: [{ chain: 'bitcoin', network: 'regtest' }]
    });
    sub.unsubscribe();

    expect(emitted.length).toBe(1);
    expect(emitted[0].type).toBe(LNDActions.SET_INFO_LND);
    expect(emitted[0].payload.lnImplementation).toBe('LND');
    expect(setItemSpy).toHaveBeenCalledWith('lndUnlocked', 'true');
    expect(routerNavigateSpy).toHaveBeenCalledWith(['/lnd/home']);
  });

  it('should reject non-Bitcoin chains with an alert and LOGOUT action', () => {
    const emitted: any[] = [];
    actions.next(fetchInfoLND({ payload: { loadPage: 'HOME' } }));
    const sub = effects.infoFetch.subscribe((action) => emitted.push(action));

    httpTestingController.expectOne((req) => req.url.endsWith('/lnd/getinfo')).flush({
      identity_pubkey: '02aaa',
      chains: [{ chain: 'litecoin', network: 'mainnet' }]
    });
    sub.unsubscribe();

    expect(emitted).toEqual([{ type: RTLActions.LOGOUT }]);
    expect(dispatchSpy.calls.allArgs().some(([action]) => action.type === RTLActions.OPEN_ALERT)).toBeTrue();
  });

  it('should redirect to /lnd/wallet when identity_pubkey is missing or wallet is locked', () => {
    const removeItemSpy = spyOn(sessionService, 'removeItem').and.callThrough();
    const emitted: any[] = [];
    actions.next(fetchInfoLND({ payload: { loadPage: 'HOME' } }));
    const sub = effects.infoFetch.subscribe((action) => emitted.push(action));

    httpTestingController.expectOne((req) => req.url.endsWith('/lnd/getinfo')).flush({});
    expect(emitted).toEqual([{ type: LNDActions.SET_INFO_LND, payload: {} }]);
    expect(removeItemSpy).toHaveBeenCalledWith('lndUnlocked');
    expect(routerNavigateSpy).toHaveBeenCalledWith(['/lnd/wallet']);

    routerNavigateSpy.calls.reset();
    actions.next(fetchInfoLND({ payload: { loadPage: 'HOME' } }));
    httpTestingController.expectOne((req) => req.url.endsWith('/lnd/getinfo')).flush(
      { message: 'GetInfo Error', error: 'wallet locked, unlock it to enable full RPC access' },
      { status: 500, statusText: 'Internal Server Error' }
    );
    sub.unsubscribe();

    expect(routerNavigateSpy).toHaveBeenCalledWith(['/lnd/wallet']);
  });

  it('should retry fetchInfoLND after 2000ms when LND reports starting up', fakeAsync(() => {
    actions.next(fetchInfoLND({ payload: { loadPage: 'HOME' } }));
    const sub = effects.infoFetch.subscribe();
    httpTestingController.expectOne((req) => req.url.endsWith('/lnd/getinfo')).flush(
      { message: 'GetInfo Error', error: 'the RPC server is in the process of starting up' },
      { status: 500, statusText: 'Internal Server Error' }
    );
    tick(1999);
    expect(dispatchSpy.calls.allArgs().some(([action]) => action.type === LNDActions.FETCH_INFO_LND)).toBeFalse();
    tick(1);
    expect(dispatchSpy).toHaveBeenCalledWith(fetchInfoLND({ payload: { loadPage: 'HOME' } }));
    sub.unsubscribe();
  }));

  it('should navigate to /error on 503 and cancel an in-flight infoFetch on node switch', () => {
    actions.next(fetchInfoLND({ payload: { loadPage: 'HOME' } }));
    const sub = effects.infoFetch.subscribe();
    httpTestingController.expectOne((req) => req.url.endsWith('/lnd/getinfo')).flush(
      { message: 'Service Unavailable' },
      { status: 503, statusText: 'Service Unavailable' }
    );
    expect(routerNavigateSpy).toHaveBeenCalledWith(['/error'], { state: { errorCode: 503, errorMessage: 'Unable to Connect to LND Server.' } });

    actions.next(fetchInfoLND({ payload: { loadPage: 'HOME' } }));
    const inFlight = httpTestingController.expectOne((req) => req.url.endsWith('/lnd/getinfo'));
    actions.next(setSelectedNode({ payload: { uiMessage: UI_MESSAGES.NO_SPINNER, prevLnNodeIndex: 1, currentLnNode: { index: 2 } as any, isInitialSetup: false } }));
    expect(inFlight.cancelled).toBeTrue();
    sub.unsubscribe();
  });

  it('should dispatch updateInvoice when an LND WebSocket invoice event arrives', () => {
    const invoice = { payment_request: 'lnbcrt10u1ws', state: 'SETTLED' };
    wsService.lndWSMessages.next({ type: LNDWSEventTypeEnum.INVOICE, result: invoice });
    expect(dispatchSpy).toHaveBeenCalledWith(updateInvoice({ payload: invoice }));
  });

  it('should close all dialogs and logout on 401 in handleErrorWithAlert and handleErrorWithoutAlert', () => {
    effects.handleErrorWithAlert('FetchPeers', UI_MESSAGES.NO_SPINNER, 'Peers Failed', '/api/lnd/peers', { status: 401, error: 'Expired' });
    expect(dispatchSpy).toHaveBeenCalledWith(closeAllDialogs());
    expect(dispatchSpy).toHaveBeenCalledWith(logout({ payload: 'Authentication Failed: "Expired"' }));

    dispatchSpy.calls.reset();
    effects.handleErrorWithoutAlert('FetchPeers', UI_MESSAGES.NO_SPINNER, 'Failed', { status: 401, error: 'Invalid' });
    expect(dispatchSpy).toHaveBeenCalledWith(closeAllDialogs());
    expect(dispatchSpy).toHaveBeenCalledWith(logout({ payload: 'Authentication Failed: "Invalid"' }));
  });
});

describe('LND Effects: a new invoice, a channel opened and closed, a peer disconnected and a new address', () => {
  const PUBKEY = '03' + 'ab'.repeat(32);
  const CHANNEL_POINT = 'a'.repeat(64) + ':0';
  const NEW_INVOICE = { uiMessage: UI_MESSAGES.ADD_INVOICE, memo: 'Coffee', value: 25000, private: true, expiry: 3600, is_amp: false, pageSize: 10, openModal: true };
  const NEW_CHANNEL = { selectedPeerPubkey: PUBKEY, fundingAmount: 250000, fundMax: false, private: true, transType: '1', transTypeValue: '6', spendUnconfirmed: false, commitmentType: 5 };
  let actions: ReplaySubject<any>;
  let effects: LNDEffects;
  let dispatchSpy: jasmine.Spy;
  let httpTestingController: HttpTestingController;
  let subscription: Subscription;

  beforeEach(() => {
    TestBed.configureTestingModule({
      imports: [BrowserAnimationsModule, SharedModule, RouterTestingModule, HttpClientTestingModule],
      providers: [
        LNDEffects, CommonService, HttpClient, WebSocketClientService,
        { provide: SessionService, useClass: mockSessionService },
        { provide: LoggerService, useClass: mockLoggerService },
        { provide: DataService, useClass: mockDataService },
        provideMockStore({ initialState: mockRTLStoreState, selectors: [{ selector: allAPIsCallStatus, value: initLNDState.apisCallStatus }] }),
        provideMockActions(() => actions)
      ]
    });
    effects = TestBed.inject(LNDEffects);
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

  const failure = (action: string) => dispatched().find((dispatchedAction) => dispatchedAction.type === LNDActions.UPDATE_API_CALL_STATUS_LND &&
    dispatchedAction.payload.action === action && dispatchedAction.payload.status === APICallStatusEnum.ERROR);

  const alertTitles = () => dispatched().filter((action) => action.type === RTLActions.OPEN_ALERT).map((action) => action.payload.data.alertTitle);

  const refuse = (request: any, reason: string) => request.flush({ message: 'Error', error: reason }, { status: 500, statusText: 'Internal Server Error' });

  it('posts a new invoice as entered, without what only the dialog needs', () => {
    const { request } = run(effects.saveNewInvoice, saveNewInvoice({ payload: NEW_INVOICE }));

    expect(request.request.method).toBe('POST');
    expect(request.request.url.endsWith('/lnd/invoices')).toBeTrue();
    expect(request.request.body).toEqual({ memo: 'Coffee', value: 25000, private: true, expiry: 3600, is_amp: false });
    request.flush({});
  });

  it('fetches the invoices again and then shows the invoice that was added', fakeAsync(() => {
    const { emitted, request } = run(effects.saveNewInvoice, saveNewInvoice({ payload: NEW_INVOICE }));
    request.flush({ r_hash: 'cd'.repeat(32), payment_request: 'lnbcrt250u1test', add_index: '7' });

    expect(emitted).toEqual([closeSpinner({ payload: UI_MESSAGES.ADD_INVOICE })]);
    expect(dispatched()).toContain(updateLNDAPICallStatus({ payload: { action: 'SaveNewInvoice', status: APICallStatusEnum.COMPLETED } }));
    expect(dispatched()).toContain(fetchInvoices({ payload: { num_max_invoices: 10, reversed: true } }));
    expect(alertTitles().length).toBe(0);

    tick(200);
    const shown = dispatched().filter((action) => action.type === RTLActions.OPEN_ALERT).map((action) => action.payload.data);
    expect(shown.length).toBe(1);
    expect(shown[0].component).toBe(InvoiceInformationComponent);
    expect(shown[0].newlyAdded).toBeTrue();
    expect(shown[0].invoice).toEqual(jasmine.objectContaining({ payment_request: 'lnbcrt250u1test', memo: 'Coffee', value: 25000, expiry: 3600, private: true, is_amp: false }));
  }));

  it('reports the payment request alone of an invoice that is not to be shown', fakeAsync(() => {
    const { emitted, request } = run(effects.saveNewInvoice, saveNewInvoice({ payload: { ...NEW_INVOICE, openModal: false } }));
    request.flush({ r_hash: 'cd'.repeat(32), payment_request: 'lnbcrt250u1test', add_index: '7' });
    tick(200);

    expect(emitted).toEqual([{ type: LNDActions.NEWLY_SAVED_INVOICE_LND, payload: { paymentRequest: 'lnbcrt250u1test' } }]);
    expect(alertTitles().length).toBe(0);
  }));

  it('gives the dialog the reason of the node when the invoice is refused, without an alert', () => {
    const { emitted, request } = run(effects.saveNewInvoice, saveNewInvoice({ payload: NEW_INVOICE }));
    refuse(request, 'invoice amount too large');

    expect(emitted).toEqual([{ type: RTLActions.VOID }]);
    expect(failure('SaveNewInvoice').payload.message.trim()).toBe('Invoice Amount Too Large');
    expect(dispatched()).toContain(closeSpinner({ payload: UI_MESSAGES.ADD_INVOICE }));
    expect(alertTitles().length).toBe(0);
  });

  it('posts the funding amount of a new channel, and no fund_max', () => {
    const { request } = run(effects.openNewChannel, saveNewChannel({ payload: NEW_CHANNEL }));

    expect(request.request.method).toBe('POST');
    expect(request.request.url.endsWith('/lnd/channels')).toBeTrue();
    expect(request.request.body).toEqual({ node_pubkey: PUBKEY, local_funding_amount: 250000, private: true, trans_type: '1', trans_type_value: '6', spend_unconfirmed: false, commitment_type: 5 });
    request.flush({});
  });

  it('posts fund_max in place of a funding amount for a channel of the entire wallet balance', () => {
    const { request } = run(effects.openNewChannel, saveNewChannel({ payload: { ...NEW_CHANNEL, fundingAmount: null, fundMax: true } }));

    expect(request.request.body.fund_max).toBeTrue();
    expect('local_funding_amount' in request.request.body).toBeFalse();
    request.flush({});
  });

  it('fetches the balance, the channels and the pending channels again, and backs the channels up, once a channel is opened', () => {
    const { emitted, request } = run(effects.openNewChannel, saveNewChannel({ payload: NEW_CHANNEL }));
    request.flush({ funding_txid_str: 'e'.repeat(64), output_index: 0 });

    expect(emitted).toEqual([fetchPendingChannels()]);
    expect(dispatched()).toContain(updateLNDAPICallStatus({ payload: { action: 'SaveNewChannel', status: APICallStatusEnum.COMPLETED } }));
    expect(dispatched()).toContain(closeSpinner({ payload: UI_MESSAGES.OPEN_CHANNEL }));
    expect(dispatched()).toContain(fetchBalanceBlockchain());
    expect(dispatched()).toContain(fetchChannels());
    expect(dispatched()).toContain(backupChannels({ payload: { uiMessage: UI_MESSAGES.NO_SPINNER, channelPoint: 'ALL', showMessage: 'Channel Added Successfully!' } }));
  });

  it('gives the dialog the reason of the node when the channel is not opened, without an alert', () => {
    const { emitted, request } = run(effects.openNewChannel, saveNewChannel({ payload: NEW_CHANNEL }));
    refuse(request, 'not enough witness outputs to create funding transaction');

    expect(emitted).toEqual([{ type: RTLActions.VOID }]);
    expect(failure('SaveNewChannel').payload.message.trim()).toBe('Not Enough Witness Outputs To Create Funding Transaction');
    expect(dispatched()).not.toContain(fetchChannels());
    expect(alertTitles().length).toBe(0);
  });

  it('fetches the channels again and backs them up with what the node answered, once a channel is closed', () => {
    const { emitted, request } = run(effects.closeChannel, closeChannel({ payload: { channelPoint: CHANNEL_POINT, forcibly: false } }));
    expect(request.request.method).toBe('DELETE');
    request.flush({ message: 'Channel Closed' });

    expect(emitted).toEqual([{ type: RTLActions.VOID }]);
    expect(dispatched()).toContain(closeSpinner({ payload: UI_MESSAGES.CLOSE_CHANNEL }));
    expect(dispatched()).toContain(fetchChannels());
    expect(dispatched()).toContain(fetchPendingChannels());
    expect(dispatched()).toContain(backupChannels({ payload: { uiMessage: UI_MESSAGES.NO_SPINNER, channelPoint: 'ALL', showMessage: 'Channel Closed' } }));
  });

  it('shows an alert with the reason of the node when a channel is not closed', () => {
    const { emitted, request } = run(effects.closeChannel, closeChannel({ payload: { channelPoint: CHANNEL_POINT, forcibly: true } }));
    refuse(request, 'channel not found');

    expect(emitted).toEqual([{ type: RTLActions.VOID }]);
    expect(alertTitles()).toEqual(['Unable to Close Channel. Try again later.']);
    expect(dispatched()).toContain(closeSpinner({ payload: UI_MESSAGES.FORCE_CLOSE_CHANNEL }));
    expect(dispatched()).not.toContain(fetchChannels());
  });

  it('removes a peer from the list and says so, once it is disconnected', () => {
    const { emitted, request } = run(effects.detachPeer, detachPeer({ payload: { pubkey: PUBKEY } }));
    expect(request.request.method).toBe('DELETE');
    request.flush({});

    expect(emitted).toEqual([{ type: LNDActions.REMOVE_PEER_LND, payload: { pubkey: PUBKEY } }]);
    expect(dispatched()).toContain(openSnackBar({ payload: 'Peer Disconnected Successfully.' }));
  });

  it('keeps a peer in the list and shows an alert when it is not disconnected', () => {
    const { emitted, request } = run(effects.detachPeer, detachPeer({ payload: { pubkey: PUBKEY } }));
    refuse(request, 'cannot disconnect from peer, all active channels with the peer need to be closed first');

    expect(emitted).toEqual([{ type: RTLActions.VOID }]);
    expect(alertTitles()).toEqual(['Unable to Detach Peer. Try again later.']);
  });

  it('requests a new address of the chosen type, and hands the address to the page that asked', () => {
    const { emitted, request } = run(effects.getNewAddress, getNewAddress({ payload: { addressId: '4', addressCode: 'p2tr', addressTp: 'Taproot (P2TR)', addressDetails: 'Pay to taproot pubkey' } }));
    expect(request.request.method).toBe('GET');
    expect(request.request.url.endsWith('/lnd/newaddress?type=4')).toBeTrue();
    request.flush({ address: 'bcrt1pnewaddress' });
    expect(emitted).toEqual([setNewAddress({ payload: 'bcrt1pnewaddress' })]);

    const handed: any[] = [];
    actions.next(emitted[0]);
    subscription.add(effects.setNewAddress.subscribe((address) => handed.push(address)));
    expect(handed).toEqual(['bcrt1pnewaddress']);
  });

  it('shows an alert when the node gives no new address', () => {
    const { emitted, request } = run(effects.getNewAddress, getNewAddress({ payload: { addressId: '0', addressCode: 'bech32', addressTp: 'Bech32 (P2WKH)', addressDetails: 'Pay to witness key hash' } }));
    refuse(request, 'wallet locked');

    expect(emitted).toEqual([{ type: RTLActions.VOID }]);
    expect(alertTitles()).toEqual(['Generate New Address Failed']);
  });
});
