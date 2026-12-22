import { waitForAsync, fakeAsync, tick, ComponentFixture, TestBed } from '@angular/core/testing';
import { MatDialogRef, MAT_DIALOG_DATA } from '@angular/material/dialog';
import { By } from '@angular/platform-browser';
import { MatSlideToggle } from '@angular/material/slide-toggle';
import { Store, StoreModule } from '@ngrx/store';
import { of } from 'rxjs';

import { RootReducer } from '../../../store/rtl.reducers';
import { LNDReducer } from '../../../lnd/store/lnd.reducers';
import { CLNReducer } from '../../../cln/store/cln.reducers';
import { ECLReducer } from '../../../eclair/store/ecl.reducers';
import { APICallStatusEnum, LNDActions } from '../../../shared/services/consts-enums-functions';
import { ConsoleLoggerService, LoggerService } from '../../../shared/services/logger.service';
import { CommonService } from '../../../shared/services/common.service';
import { DataService } from '../../../shared/services/data.service';

import { fetchGraphNode, fetchPendingChannels, newlyAddedPeer, saveNewChannel, saveNewPeer, setBalanceBlockchain, setInfo, updateLNDAPICallStatus } from '../../store/lnd.actions';
import { ConnectPeerComponent } from './connect-peer.component';
import { mockCLEffects, mockECLEffects, mockLNDEffects, mockLoggerService, mockMatDialogRef, mockRTLEffects, mockDataService } from '../../../shared/test-helpers/mock-services';
import { LNDEffects } from '../../store/lnd.effects';
import { SharedModule } from '../../../shared/shared.module';
import { EffectsModule } from '@ngrx/effects';
import { BrowserAnimationsModule } from '@angular/platform-browser/animations';

describe('ConnectPeerComponent', () => {
  let component: ConnectPeerComponent;
  let fixture: ComponentFixture<ConnectPeerComponent>;

  beforeEach(waitForAsync(() => {
    TestBed.configureTestingModule({
      declarations: [ConnectPeerComponent],
      imports: [
        BrowserAnimationsModule,
        SharedModule,
        StoreModule.forRoot({ root: RootReducer, lnd: LNDReducer, cln: CLNReducer, ecl: ECLReducer }),
        EffectsModule.forRoot([mockRTLEffects, mockLNDEffects, mockCLEffects, mockECLEffects])
      ],
      providers: [
        CommonService,
        { provide: LoggerService, useClass: ConsoleLoggerService },
        { provide: MatDialogRef, useClass: mockMatDialogRef },
        { provide: MAT_DIALOG_DATA, useValue: { message: {} } },
        { provide: LNDEffects, useClass: mockLNDEffects },
        { provide: DataService, useClass: mockDataService }
      ]
    }).
      compileComponents();
  }));

  beforeEach(() => {
    fixture = TestBed.createComponent(ConnectPeerComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  it('should clear and release the amount field while fund max is on', () => {
    component.channelFormGroup.controls.fundingAmount.setValue(250000);

    component.channelFormGroup.controls.fundMax.setValue(true);
    expect(component.channelFormGroup.controls.fundingAmount.value).toEqual('');
    expect(component.channelFormGroup.controls.fundingAmount.disabled).toBe(true);
    // An amount is no longer required, so the step is not held back by an empty field.
    expect(component.channelFormGroup.controls.fundingAmount.errors).toBeNull();

    component.channelFormGroup.controls.fundMax.setValue(false);
    expect(component.channelFormGroup.controls.fundingAmount.disabled).toBe(false);
    expect(component.channelFormGroup.controls.fundingAmount.errors?.required).toBeTruthy();
  });

  it('should open the channel with fund max and no funding amount when the toggle is on', () => {
    const dispatchSpy = spyOn(TestBed.inject(Store), 'dispatch');
    component.newlyAddedPeer = { pub_key: 'peer-pubkey' };
    component.channelFormGroup.controls.fundMax.setValue(true);

    component.onOpenChannel();

    const dispatched = dispatchSpy.calls.allArgs().map((args) => args[0]).find((action: any) => action.type === LNDActions.SAVE_NEW_CHANNEL_LND);
    expect(dispatched).toBeDefined();
    expect((<any>dispatched).payload.fundMax).toBe(true);
    expect((<any>dispatched).payload.fundingAmount).toBeNull();
  });

  it('should disable the fund max control when the wallet is all anchor reserve', () => {
    const store = TestBed.inject(Store);
    store.dispatch(setBalanceBlockchain({ payload: { total_balance: 40000, confirmed_balance: 40000, reserved_balance_anchor_chan: 40000 } }));
    expect(component.spendableBalance).toEqual(0);
    expect(component.channelFormGroup.controls.fundMax.disabled).toBe(true);

    store.dispatch(setBalanceBlockchain({ payload: { total_balance: 4745574, confirmed_balance: 4745574, reserved_balance_anchor_chan: 30000 } }));
    expect(component.spendableBalance).toEqual(4715574);
    expect(component.channelFormGroup.controls.fundMax.disabled).toBe(false);
  });

  it('should keep a typed amount when an unrelated LND action re-emits the balance', () => {
    const store = TestBed.inject(Store);
    store.dispatch(setBalanceBlockchain({ payload: { total_balance: 4745574, confirmed_balance: 4745574, reserved_balance_anchor_chan: 30000 } }));
    component.channelFormGroup.controls.fundingAmount.setValue(250000);

    // A failed open leaves the dialog open and dispatches an API status update; the balance
    // selector projects a fresh object off the whole LND state, so it re-emits on any action.
    store.dispatch(updateLNDAPICallStatus({ payload: { action: 'SaveNewChannel', status: APICallStatusEnum.ERROR, message: 'Insufficient funds' } }));

    expect(component.channelFormGroup.controls.fundingAmount.value).toEqual(250000);
    expect(component.channelFormGroup.controls.fundingAmount.disabled).toBe(false);
  });

  it('should keep a typed amount when a deposit makes the wallet spendable again', () => {
    const store = TestBed.inject(Store);
    store.dispatch(setBalanceBlockchain({ payload: { total_balance: 40000, confirmed_balance: 40000, reserved_balance_anchor_chan: 40000 } }));
    component.channelFormGroup.controls.fundingAmount.setValue(250000);

    // A deposit confirming while the stepper is open releases the toggle; the amount the user
    // typed against the manual path must survive it.
    store.dispatch(setBalanceBlockchain({ payload: { total_balance: 4745574, confirmed_balance: 4745574, reserved_balance_anchor_chan: 30000 } }));

    expect(component.channelFormGroup.controls.fundMax.disabled).toBe(false);
    expect(component.channelFormGroup.controls.fundingAmount.value).toEqual(250000);
  });

  it('should keep a typed amount when the wallet drops to all anchor reserve', () => {
    const store = TestBed.inject(Store);
    store.dispatch(setBalanceBlockchain({ payload: { total_balance: 4745574, confirmed_balance: 4745574, reserved_balance_anchor_chan: 30000 } }));
    component.channelFormGroup.controls.fundingAmount.setValue(250000);

    // The toggle is off here, so disabling it must not emit — the fund max handler would
    // clear the amount the user typed against the manual path.
    store.dispatch(setBalanceBlockchain({ payload: { total_balance: 40000, confirmed_balance: 40000, reserved_balance_anchor_chan: 40000 } }));

    expect(component.channelFormGroup.controls.fundMax.disabled).toBe(true);
    expect(component.channelFormGroup.controls.fundingAmount.value).toEqual(250000);
    expect(component.channelFormGroup.controls.fundingAmount.enabled).toBe(true);
  });

  it('should release the amount field when the wallet drops out while fund max is on', () => {
    const store = TestBed.inject(Store);
    store.dispatch(setBalanceBlockchain({ payload: { total_balance: 4745574, confirmed_balance: 4745574, reserved_balance_anchor_chan: 30000 } }));
    component.channelFormGroup.controls.fundMax.setValue(true);
    expect(component.channelFormGroup.controls.fundingAmount.disabled).toBe(true);

    store.dispatch(setBalanceBlockchain({ payload: { total_balance: 40000, confirmed_balance: 40000, reserved_balance_anchor_chan: 40000 } }));

    expect(component.channelFormGroup.controls.fundMax.value).toBe(false);
    expect(component.channelFormGroup.controls.fundMax.disabled).toBe(true);
    expect(component.channelFormGroup.controls.fundingAmount.disabled).toBe(false);
  });

  it('should label the peer step with the pubkey of a peer that has no alias', () => {
    component.peerFormGroup.controls.peerAddress.setValue('03' + 'ab'.repeat(32));
    component.newlyAddedPeer = { pub_key: '03' + 'ab'.repeat(32) };
    component.stepSelectionChanged({ selectedIndex: 1, previouslySelectedIndex: 0 });
    expect(component.peerFormLabel).toEqual('Peer Added: 03' + 'ab'.repeat(32));

    component.newlyAddedPeer = { pub_key: '03' + 'ab'.repeat(32), alias: 'carol' };
    component.stepSelectionChanged({ selectedIndex: 1, previouslySelectedIndex: 0 });
    expect(component.peerFormLabel).toEqual('Peer Added: carol');
  });

  it('should label the channel step from the form, without waiting for a step change', () => {
    // The channel step is entered once, before anything is filled in, and flgEditable then
    // blocks a return — so a label only written on selectionChange never shows a choice.
    component.stepSelectionChanged({ selectedIndex: 1, previouslySelectedIndex: 0 });
    expect(component.channelFormLabel).toEqual('Open Channel (Optional)');

    component.channelFormGroup.controls.fundMax.setValue(true);
    expect(component.channelFormLabel).toEqual('Opening Channel for the Entire Wallet Balance');

    component.channelFormGroup.controls.fundMax.setValue(false);
    component.channelFormGroup.controls.fundingAmount.setValue(250000);
    expect(component.channelFormLabel).toEqual('Opening Channel for 250000 Sats');
  });

  it('should not offer fund max while the only balance is unconfirmed', () => {
    const store = TestBed.inject(Store);
    // fund_max draws on coins meeting the node's min-confs policy, so an unconfirmed-only
    // wallet reads as funded but has nothing fund max can commit.
    store.dispatch(setBalanceBlockchain({ payload: { total_balance: 500000, confirmed_balance: 0, unconfirmed_balance: 500000, reserved_balance_anchor_chan: 0 } }));
    expect(component.spendableBalance).toEqual(0);
    expect(component.channelFormGroup.controls.fundMax.disabled).toBe(true);

    // Asking to spend unconfirmed output moves min-confs to 0, so those coins now count.
    component.channelFormGroup.controls.spendUnconfirmed.setValue(true);
    expect(component.spendableBalance).toEqual(500000);
    expect(component.channelFormGroup.controls.fundMax.disabled).toBe(false);

    component.channelFormGroup.controls.spendUnconfirmed.setValue(false);
    expect(component.channelFormGroup.controls.fundMax.disabled).toBe(true);
  });

  it('should offer fund max on LND 0.16.0 and above', () => {
    // fund_max landed in 0.16.0; the template hides the whole row behind this flag, so it is
    // the only thing keeping the control off a node that would reject it.
    TestBed.inject(Store).dispatch(setInfo({ payload: <any>{ version: '0.18.3-beta commit=v0.18.3-beta' } }));
    fixture.detectChanges();
    expect(component.isFundMaxAvailable).toBe(true);
    expect(fixture.debugElement.queryAll(By.directive(MatSlideToggle)).
      map((el) => el.componentInstance).some((toggle) => toggle.name === 'fundMax')).toBe(true);
  });

  it('should not offer fund max below LND 0.16.0', () => {
    TestBed.inject(Store).dispatch(setInfo({ payload: <any>{ version: '0.15.5-beta commit=v0.15.5-beta' } }));
    fixture.detectChanges();
    expect(component.isFundMaxAvailable).toBe(false);
    expect(fixture.debugElement.queryAll(By.directive(MatSlideToggle)).
      map((el) => el.componentInstance).some((toggle) => toggle.name === 'fundMax')).toBe(false);
  });

  it('should default the version gates to unavailable when node information is absent', () => {
    TestBed.inject(Store).dispatch(setInfo({ payload: <any>{ version: '0.18.3-beta' } }));
    fixture.detectChanges();
    expect(component.isFundMaxAvailable).toBe(true);

    // A throw here would land inside the subscriber and tear it down for the dialog's
    // lifetime, freezing the gate on and leaving the isPrivate re-seed dead.
    TestBed.inject(Store).dispatch(setInfo({ payload: <any>null }));
    fixture.detectChanges();
    expect(component.isFundMaxAvailable).toBe(false);
    expect(component.isTaprootAvailable).toBe(false);
    expect(component.channelFormGroup.controls.fundMax).toBeDefined();
  });

  it('should keep the private channel choice across an unrelated LND action', () => {
    const store = TestBed.inject(Store);
    const privateToggle = fixture.debugElement.queryAll(By.directive(MatSlideToggle)).
      find((el) => el.componentInstance.name === 'isPrivate');
    privateToggle.nativeElement.querySelector('button').click();
    fixture.detectChanges();
    const chosen = component.channelFormGroup.controls.isPrivate.value;

    // The node-info selector re-emits on every LND action, and re-seeding the node default
    // here would silently undo the choice before the user retries a failed open.
    store.dispatch(updateLNDAPICallStatus({ payload: { action: 'SaveNewChannel', status: APICallStatusEnum.ERROR, message: 'Insufficient funds' } }));

    expect(component.channelFormGroup.controls.isPrivate.value).toBe(chosen);
  });

  it('should name spend unconfirmed as the remedy only when unconfirmed coins would help', () => {
    const store = TestBed.inject(Store);
    store.dispatch(setBalanceBlockchain({ payload: { total_balance: 500000, confirmed_balance: 0, unconfirmed_balance: 500000, reserved_balance_anchor_chan: 0 } }));
    expect(component.unconfirmedWouldHelp).toBe(true);

    // Nothing releases the anchor reserve, so there is no remedy to name.
    store.dispatch(setBalanceBlockchain({ payload: { total_balance: 40000, confirmed_balance: 40000, unconfirmed_balance: 0, reserved_balance_anchor_chan: 40000 } }));
    expect(component.unconfirmedWouldHelp).toBe(false);
  });

  it('should not open the channel without an amount when fund max is off', () => {
    const dispatchSpy = spyOn(TestBed.inject(Store), 'dispatch');
    component.newlyAddedPeer = { pub_key: 'peer-pubkey' };
    component.channelFormGroup.controls.fundMax.setValue(false);
    component.channelFormGroup.controls.fundingAmount.setValue('');

    expect(component.onOpenChannel()).toBe(true);
    expect(dispatchSpy.calls.allArgs().map((args) => args[0]).find((action: any) => action.type === LNDActions.SAVE_NEW_CHANNEL_LND)).toBeUndefined();
  });

  afterEach(() => {
    TestBed.resetTestingModule();
  });
});

describe('ConnectPeerComponent: connecting a peer and opening a channel to it', () => {
  const PUBKEY = '03' + 'ab'.repeat(32);
  let component: ConnectPeerComponent;
  let fixture: ComponentFixture<ConnectPeerComponent>;
  let store: Store;
  let dispatchSpy: jasmine.Spy;

  beforeEach(waitForAsync(() => {
    TestBed.configureTestingModule({
      declarations: [ConnectPeerComponent],
      imports: [
        BrowserAnimationsModule,
        SharedModule,
        StoreModule.forRoot({ root: RootReducer, lnd: LNDReducer, cln: CLNReducer, ecl: ECLReducer }),
        EffectsModule.forRoot([mockRTLEffects, mockLNDEffects, mockCLEffects, mockECLEffects])
      ],
      providers: [
        CommonService,
        { provide: LoggerService, useClass: mockLoggerService },
        { provide: MatDialogRef, useClass: mockMatDialogRef },
        { provide: MAT_DIALOG_DATA, useValue: { message: {} } },
        { provide: LNDEffects, useClass: mockLNDEffects },
        { provide: DataService, useClass: mockDataService }
      ]
    }).
      compileComponents();
  }));

  const createComponent = (message: any = { balance: 1000000 }) => {
    TestBed.overrideProvider(MAT_DIALOG_DATA, { useValue: { message: message } });
    fixture = TestBed.createComponent(ConnectPeerComponent);
    component = fixture.componentInstance;
    store = TestBed.inject(Store);
    dispatchSpy = spyOn(store, 'dispatch').and.callThrough();
    fixture.detectChanges();
  };

  const dispatched = (type: string) => dispatchSpy.calls.allArgs().map((args) => args[0]).filter((action) => action.type === type);

  const graphHas = (node: any) => {
    (<any>TestBed.inject(LNDEffects)).setGraphNode = of({ node: node });
  };

  afterEach(() => {
    TestBed.resetTestingModule();
  });

  it('should start with the address of the peer the dialog was opened for', () => {
    createComponent({ balance: 1000000, peer: { pub_key: PUBKEY, address: '10.0.0.5:9735' } });
    expect(component.peerFormGroup.controls.peerAddress.value).toBe(PUBKEY + '@10.0.0.5:9735');
  });

  it('should start with the pubkey alone of a peer that has no address', () => {
    createComponent({ balance: 1000000, peer: { pub_key: PUBKEY } });
    expect(component.peerFormGroup.controls.peerAddress.value).toBe(PUBKEY);
  });

  it('should connect to a peer entered as pubkey@host', () => {
    createComponent();
    component.peerFormGroup.controls.peerAddress.setValue(PUBKEY + '@10.0.0.5:9735');
    component.onConnectPeer();

    expect(dispatched(LNDActions.SAVE_NEW_PEER_LND)).toEqual([saveNewPeer({ payload: { pubkey: PUBKEY, host: '10.0.0.5:9735', perm: false } })]);
    expect(dispatched(LNDActions.FETCH_GRAPH_NODE_LND)).toEqual([]);
  });

  it('should look up the address of a peer entered as a pubkey alone, and connect to its first one', fakeAsync(() => {
    createComponent();
    graphHas({ pub_key: PUBKEY, addresses: [{ network: 'tcp', addr: '10.0.0.5:9735' }, { network: 'tcp', addr: 'abcdefgh.onion:9735' }] });
    component.peerFormGroup.controls.peerAddress.setValue(PUBKEY);
    component.onConnectPeer();
    tick();

    expect(dispatched(LNDActions.FETCH_GRAPH_NODE_LND)).toEqual([fetchGraphNode({ payload: { pubkey: PUBKEY } })]);
    expect(dispatched(LNDActions.SAVE_NEW_PEER_LND)).toEqual([saveNewPeer({ payload: { pubkey: PUBKEY, host: '10.0.0.5:9735', perm: false } })]);
  }));

  it('should connect without a host to a peer the graph has no address for', fakeAsync(() => {
    createComponent();
    graphHas({ pub_key: PUBKEY, addresses: [] });
    component.peerFormGroup.controls.peerAddress.setValue(PUBKEY);
    component.onConnectPeer();
    tick();

    expect(dispatched(LNDActions.SAVE_NEW_PEER_LND)).toEqual([saveNewPeer({ payload: { pubkey: PUBKEY, host: '', perm: false } })]);
  }));

  it('should not connect without an address', () => {
    createComponent();
    component.peerFormGroup.controls.peerAddress.setValue('');

    expect(component.onConnectPeer()).toBe(true);
    expect(dispatched(LNDActions.SAVE_NEW_PEER_LND)).toEqual([]);
    expect(dispatched(LNDActions.FETCH_GRAPH_NODE_LND)).toEqual([]);
  });

  it('should move on to the channel step once the peer is connected', () => {
    createComponent();
    component.peerFormGroup.controls.peerAddress.setValue(PUBKEY + '@10.0.0.5:9735');
    store.dispatch(newlyAddedPeer({ payload: { peer: { pub_key: PUBKEY, alias: 'carol' }, balance: 1000000 } }));
    fixture.detectChanges();

    expect(component.newlyAddedPeer).toEqual({ pub_key: PUBKEY, alias: 'carol' });
    expect(component.flgEditable).toBe(false);
    expect(component.stepper.selectedIndex).toBe(1);
    expect(component.peerFormLabel).toBe('Peer Added: carol');
  });

  it('should stay on the peer step and show why the peer could not be connected', () => {
    createComponent();
    store.dispatch(updateLNDAPICallStatus({ payload: { action: 'SaveNewPeer', status: APICallStatusEnum.ERROR, message: 'Peer Connection Failed.' } }));
    fixture.detectChanges();

    expect(component.stepper.selectedIndex).toBe(0);
    expect(fixture.nativeElement.querySelector('.alert-danger').textContent).toContain('Peer Connection Failed.');
  });

  it('should show why the address of the peer could not be looked up', () => {
    createComponent();
    store.dispatch(updateLNDAPICallStatus({ payload: { action: 'FetchGraphNode', status: APICallStatusEnum.ERROR, message: 'Fetching Graph Node Failed.' } }));

    expect(component.peerConnectionError).toBe('Fetching Graph Node Failed.');
  });

  it('should clear the last connection error when the peer is connected again', () => {
    createComponent();
    component.peerConnectionError = 'Peer Connection Failed.';
    component.peerFormGroup.controls.peerAddress.setValue(PUBKEY + '@10.0.0.5:9735');
    component.onConnectPeer();

    expect(component.peerConnectionError).toBe('');
  });

  it('should open a channel to the connected peer with the entered amount and options', () => {
    createComponent();
    component.newlyAddedPeer = { pub_key: PUBKEY };
    component.channelFormGroup.controls.fundingAmount.setValue(250000);
    component.channelFormGroup.controls.isPrivate.setValue(true);
    component.channelFormGroup.controls.taprootChannel.setValue(true);
    component.channelFormGroup.controls.spendUnconfirmed.setValue(true);
    component.channelFormGroup.controls.selTransType.setValue('1');
    component.channelFormGroup.controls.transTypeValue.setValue(6);
    component.onOpenChannel();

    expect(dispatched(LNDActions.SAVE_NEW_CHANNEL_LND).map((action) => action.payload)).toEqual([
      { selectedPeerPubkey: PUBKEY, fundingAmount: 250000, fundMax: false, private: true, transType: '1', transTypeValue: 6, spendUnconfirmed: true, commitmentType: 5 }
    ]);
  });

  it('should open a channel of the default commitment type and fee priority when no option is chosen', () => {
    createComponent();
    component.newlyAddedPeer = { pub_key: PUBKEY };
    component.channelFormGroup.controls.fundingAmount.setValue(250000);
    component.onOpenChannel();

    expect(dispatched(LNDActions.SAVE_NEW_CHANNEL_LND)).toEqual([saveNewChannel({
      payload: { selectedPeerPubkey: PUBKEY, fundingAmount: 250000, fundMax: false, private: false, transType: '0', transTypeValue: '', spendUnconfirmed: false, commitmentType: null }
    })]);
  });

  it('should not open a channel for more than the wallet balance', () => {
    createComponent({ balance: 1000000 });
    component.newlyAddedPeer = { pub_key: PUBKEY };
    component.channelFormGroup.controls.fundingAmount.setValue(1000001);

    expect(component.onOpenChannel()).toBe(true);
    expect(component.channelFormGroup.controls.fundingAmount.errors?.max).toBeTruthy();
    expect(dispatched(LNDActions.SAVE_NEW_CHANNEL_LND)).toEqual([]);
  });

  it('should not open a channel with a confirmation target or a fee chosen and no value for it', () => {
    createComponent();
    component.newlyAddedPeer = { pub_key: PUBKEY };
    component.channelFormGroup.controls.fundingAmount.setValue(250000);

    component.channelFormGroup.controls.selTransType.setValue('1');
    expect(component.onOpenChannel()).toBe(true);
    component.channelFormGroup.controls.selTransType.setValue('2');
    expect(component.onOpenChannel()).toBe(true);

    expect(dispatched(LNDActions.SAVE_NEW_CHANNEL_LND)).toEqual([]);
  });

  it('should not open a channel with a fee below the minimum the mempool recommends', () => {
    createComponent();
    component.newlyAddedPeer = { pub_key: PUBKEY };
    component.channelFormGroup.controls.fundingAmount.setValue(250000);
    component.channelFormGroup.controls.selTransType.setValue('2');
    component.onSelTransTypeChanged({ value: '2' });
    component.channelFormGroup.controls.transTypeValue.setValue(9);

    expect(component.onOpenChannel()).toBe(true);
    expect(component.channelFormGroup.controls.transTypeValue.errors).toEqual({ minimum: true });
    expect(dispatched(LNDActions.SAVE_NEW_CHANNEL_LND)).toEqual([]);

    component.channelFormGroup.controls.transTypeValue.setValue(10);
    component.onOpenChannel();
    expect(dispatched(LNDActions.SAVE_NEW_CHANNEL_LND).map((action) => action.payload.transTypeValue)).toEqual([10]);
  });

  it('should stay open and show why the channel could not be opened', () => {
    createComponent();
    const closeSpy = spyOn(component.dialogRef, 'close');
    store.dispatch(updateLNDAPICallStatus({ payload: { action: 'SaveNewChannel', status: APICallStatusEnum.ERROR, message: 'Opening Channel Failed.' } }));

    expect(component.channelConnectionError).toBe('Opening Channel Failed.');
    expect(component.peerConnectionError).toBe('');
    expect(closeSpy).not.toHaveBeenCalled();
  });

  it('should clear the last channel error when the channel is opened again', () => {
    createComponent();
    component.newlyAddedPeer = { pub_key: PUBKEY };
    component.channelConnectionError = 'Opening Channel Failed.';
    component.channelFormGroup.controls.fundingAmount.setValue(250000);
    component.onOpenChannel();

    expect(component.channelConnectionError).toBe('');
  });

  it('should close once the channel is opened and the pending channels are fetched again', () => {
    createComponent();
    const closeSpy = spyOn(component.dialogRef, 'close');
    store.dispatch(fetchPendingChannels());

    expect(closeSpy).toHaveBeenCalled();
  });

  it('should close without a result when the channel is left for later', () => {
    createComponent();
    const closeSpy = spyOn(component.dialogRef, 'close');
    component.onClose();

    expect(closeSpy).toHaveBeenCalledOnceWith(false);
  });
});
