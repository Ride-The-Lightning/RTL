import { waitForAsync, ComponentFixture, TestBed } from '@angular/core/testing';
import { MatDialogRef, MAT_DIALOG_DATA } from '@angular/material/dialog';
import { By } from '@angular/platform-browser';
import { BrowserAnimationsModule } from '@angular/platform-browser/animations';
import { MatSlideToggle } from '@angular/material/slide-toggle';
import { EffectsModule } from '@ngrx/effects';
import { Store, StoreModule } from '@ngrx/store';
import { mockCLEffects, mockECLEffects, mockLNDEffects, mockMatDialogRef, mockRTLEffects, mockDataService } from '../../../../shared/test-helpers/mock-services';
import { SharedModule } from '../../../../shared/shared.module';
import { RTLEffects } from '../../../../store/rtl.effects';
import { CommonService } from '../../../../shared/services/common.service';
import { DataService } from '../../../../shared/services/data.service';
import { APICallStatusEnum, LNDActions } from '../../../../shared/services/consts-enums-functions';
import { setSelectedNodeSettings } from '../../../../store/rtl.actions';

import { RootReducer } from '../../../../store/rtl.reducers';
import { LNDReducer } from '../../../../lnd/store/lnd.reducers';
import { CLNReducer } from '../../../../cln/store/cln.reducers';
import { ECLReducer } from '../../../../eclair/store/ecl.reducers';
import { fetchChannels, saveNewChannel, setBalanceBlockchain, updateLNDAPICallStatus } from '../../../store/lnd.actions';
import { OpenChannelComponent } from './open-channel.component';

const configureModule = (dialogData: any) => TestBed.configureTestingModule({
  declarations: [OpenChannelComponent],
  imports: [
    BrowserAnimationsModule,
    SharedModule,
    StoreModule.forRoot({ root: RootReducer, lnd: LNDReducer, cln: CLNReducer, ecl: ECLReducer }),
    EffectsModule.forRoot([mockRTLEffects, mockLNDEffects, mockCLEffects, mockECLEffects])
  ],
  providers: [
    CommonService,
    { provide: MatDialogRef, useClass: mockMatDialogRef },
    { provide: MAT_DIALOG_DATA, useValue: dialogData },
    { provide: RTLEffects, useClass: mockRTLEffects },
    { provide: DataService, useClass: mockDataService }
  ]
}).
  compileComponents();

describe('OpenChannelComponent', () => {
  let component: OpenChannelComponent;
  let fixture: ComponentFixture<OpenChannelComponent>;

  beforeEach(waitForAsync(() => {
    configureModule({ message: { information: {} } });
  }));

  beforeEach(() => {
    fixture = TestBed.createComponent(OpenChannelComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  afterEach(() => {
    TestBed.resetTestingModule();
  });
});

describe('OpenChannelComponent fund max', () => {
  let component: OpenChannelComponent;
  let fixture: ComponentFixture<OpenChannelComponent>;
  let dispatchSpy: jasmine.Spy;

  // Each case needs its own dialog data, so the module is configured per test rather than
  // in a beforeEach — compileComponents() must be awaited or the fixture is built against
  // an uncompiled SharedModule, which only happens to work when another spec compiled it first.
  const buildComponent = async (version: string) => {
    await configureModule({ message: { information: { version: version }, balance: 500000 } });
    fixture = TestBed.createComponent(OpenChannelComponent);
    component = fixture.componentInstance;
    // callThrough so store-driven state (the blockchain balance) still updates.
    dispatchSpy = spyOn(TestBed.inject(Store), 'dispatch').and.callThrough();
    fixture.detectChanges();
  };

  const dispatchedNewChannel = () => dispatchSpy.calls.allArgs().map((args) => args[0]).find((action) => action.type === LNDActions.SAVE_NEW_CHANNEL_LND);

  afterEach(() => {
    TestBed.resetTestingModule();
  });

  // The template hides the whole toggle row behind this flag, so it is the only thing keeping
  // the control off a node that would reject fund_max.
  const fundMaxToggleRendered = () => fixture.debugElement.queryAll(By.directive(MatSlideToggle)).
    map((el) => el.componentInstance).some((toggle) => toggle.name === 'fundMax');

  it('should offer fund max on LND 0.16.0 and above', async () => {
    await buildComponent('0.18.3-beta commit=v0.18.3-beta');
    expect(component.isFundMaxAvailable).toBe(true);
    expect(fundMaxToggleRendered()).toBe(true);
  });

  it('should not offer fund max below LND 0.16.0', async () => {
    await buildComponent('0.15.5-beta commit=v0.15.5-beta');
    expect(component.isFundMaxAvailable).toBe(false);
    expect(fundMaxToggleRendered()).toBe(false);
  });

  it('should open the channel with fund max and no funding amount when the toggle is on', async () => {
    await buildComponent('0.18.3-beta');
    component.selectedPubkey = 'peer-pubkey';
    component.fundMax = true;
    component.onFundMaxChange();
    expect(component.fundingAmount).toBeNull();

    component.onOpenChannel();

    const dispatched = dispatchedNewChannel();
    expect(dispatched).toBeDefined();
    expect(dispatched.payload.fundMax).toBe(true);
    expect(dispatched.payload.fundingAmount).toBeNull();
    expect(dispatched.payload.selectedPeerPubkey).toEqual('peer-pubkey');
  });

  it('should still require an amount when fund max is off', async () => {
    await buildComponent('0.18.3-beta');
    component.selectedPubkey = 'peer-pubkey';
    component.fundMax = false;
    component.fundingAmount = null;

    expect(component.onOpenChannel()).toBe(true);
    expect(dispatchedNewChannel()).toBeUndefined();
  });

  it('should treat a wallet that is all anchor reserve as having nothing spendable', async () => {
    await buildComponent('0.18.3-beta');
    // A wallet can report a balance while every sat of it is the reserve LND keeps back.
    TestBed.inject(Store).dispatch(setBalanceBlockchain({ payload: { total_balance: 40000, confirmed_balance: 40000, reserved_balance_anchor_chan: 40000 } }));
    expect(component.spendableBalance).toEqual(0);

    TestBed.inject(Store).dispatch(setBalanceBlockchain({ payload: { total_balance: 4745574, confirmed_balance: 4745574, reserved_balance_anchor_chan: 30000 } }));
    expect(component.spendableBalance).toEqual(4715574);
  });

  it('should disable the fund max toggle when nothing is spendable', async () => {
    await buildComponent('0.18.3-beta');
    const fundMaxToggle = () => fixture.debugElement.queryAll(By.directive(MatSlideToggle)).
      map((el) => el.componentInstance).find((toggle) => toggle.name === 'fundMax');

    TestBed.inject(Store).dispatch(setBalanceBlockchain({ payload: { total_balance: 40000, confirmed_balance: 40000, reserved_balance_anchor_chan: 40000 } }));
    fixture.detectChanges();
    expect(fundMaxToggle().disabled).toBe(true);

    TestBed.inject(Store).dispatch(setBalanceBlockchain({ payload: { total_balance: 4745574, confirmed_balance: 4745574, reserved_balance_anchor_chan: 30000 } }));
    fixture.detectChanges();
    expect(fundMaxToggle().disabled).toBe(false);
  });

  it('should turn fund max back off when the spendable balance runs out', async () => {
    await buildComponent('0.18.3-beta');
    TestBed.inject(Store).dispatch(setBalanceBlockchain({ payload: { total_balance: 4745574, confirmed_balance: 4745574, reserved_balance_anchor_chan: 30000 } }));
    component.fundMax = true;
    component.onFundMaxChange();

    // The toggle only greys out, so left on it would still send fund_max for a wallet the
    // node cannot fund from.
    TestBed.inject(Store).dispatch(setBalanceBlockchain({ payload: { total_balance: 40000, confirmed_balance: 40000, reserved_balance_anchor_chan: 40000 } }));
    expect(component.fundMax).toBe(false);
  });

  it('should not offer fund max while the only balance is unconfirmed', async () => {
    await buildComponent('0.18.3-beta');
    const toggleByName = (name: string) => fixture.debugElement.queryAll(By.directive(MatSlideToggle)).
      map((el) => el.componentInstance).find((toggle) => toggle.name === name);
    const clickToggle = (name: string) => fixture.debugElement.queryAll(By.directive(MatSlideToggle)).
      find((el) => el.componentInstance.name === name).nativeElement.querySelector('button').click();

    // fund_max draws on coins meeting the node's min-confs policy, so an unconfirmed-only
    // wallet reads as funded but has nothing fund max can commit.
    TestBed.inject(Store).dispatch(setBalanceBlockchain({ payload: { total_balance: 500000, confirmed_balance: 0, unconfirmed_balance: 500000, reserved_balance_anchor_chan: 0 } }));
    fixture.detectChanges();
    expect(component.spendableBalance).toEqual(0);
    expect(toggleByName('fundMax').disabled).toBe(true);

    // Asking to spend unconfirmed output moves min-confs to 0, so those coins now count.
    clickToggle('spendUnconfirmed');
    fixture.detectChanges();
    expect(component.spendUnconfirmed).toBe(true);
    expect(component.spendableBalance).toEqual(500000);
    expect(toggleByName('fundMax').disabled).toBe(false);

    clickToggle('spendUnconfirmed');
    fixture.detectChanges();
    expect(component.spendUnconfirmed).toBe(false);
    expect(component.spendableBalance).toEqual(0);
    expect(component.fundMax).toBe(false);
    expect(toggleByName('fundMax').disabled).toBe(true);
  });

  it('should open the channel with the entered amount when fund max is off', async () => {
    await buildComponent('0.18.3-beta');
    component.selectedPubkey = 'peer-pubkey';
    component.fundMax = false;
    component.fundingAmount = 250000;

    component.onOpenChannel();

    const dispatched = dispatchedNewChannel();
    expect(dispatched).toBeDefined();
    expect(dispatched.payload.fundMax).toBe(false);
    expect(dispatched.payload.fundingAmount).toEqual(250000);
  });
});

describe('OpenChannelComponent: choosing a peer and opening a channel', () => {
  const ALICE = { pub_key: '02' + 'aa'.repeat(32), alias: 'Alice' };
  const BOB = { pub_key: '03' + 'bb'.repeat(32), alias: 'bob' };
  const CAROL = { pub_key: '03' + 'cc'.repeat(32), alias: 'carol' };
  let component: OpenChannelComponent;
  let fixture: ComponentFixture<OpenChannelComponent>;
  let store: Store;
  let dispatchSpy: jasmine.Spy;

  const buildComponent = async (message: any = {}) => {
    await configureModule({ alertTitle: 'Open Channel', message: { information: { version: '0.18.3-beta' }, balance: 1000000, peers: [CAROL, BOB, ALICE], ...message } });
    fixture = TestBed.createComponent(OpenChannelComponent);
    component = fixture.componentInstance;
    store = TestBed.inject(Store);
    dispatchSpy = spyOn(store, 'dispatch').and.callThrough();
    fixture.detectChanges();
  };

  const newChannels = () => dispatchSpy.calls.allArgs().map((args) => args[0]).filter((action) => action.type === LNDActions.SAVE_NEW_CHANNEL_LND);

  const choosePeer = (peer: any) => {
    component.selectedPeer.setValue(peer);
    component.onSelectedPeerChanged();
  };

  afterEach(() => {
    TestBed.resetTestingModule();
  });

  it('should list the peers by alias, whatever its case, and narrow them as an alias is typed', async () => {
    await buildComponent();
    let listed: any[] = [];
    component.filteredPeers.subscribe((peers) => { listed = peers; });
    expect(listed).toEqual([ALICE, BOB, CAROL]);

    component.selectedPeer.setValue('BO');
    expect(listed).toEqual([BOB]);

    component.selectedPeer.setValue('');
    expect(listed).toEqual([ALICE, BOB, CAROL]);
  });

  it('should take the pubkey of the peer picked from the list', async () => {
    await buildComponent();
    choosePeer(BOB);

    expect(component.selectedPubkey).toBe(BOB.pub_key);
    expect(component.selectedPeer.errors).toBeNull();
    expect(component.displayFn(BOB)).toBe('bob');
  });

  it('should find the peer whose alias was typed in full, whatever its case', async () => {
    await buildComponent();
    choosePeer('ALICE');

    expect(component.selectedPubkey).toBe(ALICE.pub_key);
    expect(component.selectedPeer.errors).toBeNull();
  });

  it('should mark an alias that is not a peer, or only the start of one, as not found', async () => {
    await buildComponent();
    choosePeer('dave');
    expect(component.selectedPeer.errors).toEqual({ notfound: true });

    choosePeer('ali');
    expect(component.selectedPeer.errors).toEqual({ notfound: true });
    expect(component.selectedPubkey).toBeNull();
  });

  it('should open a channel to the chosen peer with the entered amount', async () => {
    await buildComponent();
    choosePeer(BOB);
    component.fundingAmount = 250000;
    component.onOpenChannel();

    expect(newChannels()).toEqual([saveNewChannel({
      payload: { selectedPeerPubkey: BOB.pub_key, fundingAmount: 250000, fundMax: false, private: false, transType: '0', transTypeValue: '', spendUnconfirmed: false, commitmentType: null }
    })]);
  });

  it('should open a channel to the peer the dialog was opened for, from the form', async () => {
    await buildComponent({ peer: BOB });
    await fixture.whenStable();
    expect(fixture.nativeElement.querySelector('input[aria-label="Peers"]')).toBeNull();
    const amount: HTMLInputElement = fixture.nativeElement.querySelector('input[name="amnt"]');
    amount.value = '250000';
    amount.dispatchEvent(new Event('input'));
    fixture.nativeElement.querySelector('button[type="submit"]').click();

    expect(newChannels().map((action) => [action.payload.selectedPeerPubkey, action.payload.fundingAmount])).toEqual([[BOB.pub_key, 250000]]);
  });

  it('should not open a channel without a peer', async () => {
    await buildComponent();
    component.fundingAmount = 250000;

    expect(component.onOpenChannel()).toBe(true);
    expect(newChannels()).toEqual([]);
  });

  it('should not open a channel for more than the wallet balance', async () => {
    await buildComponent({ balance: 1000000 });
    choosePeer(BOB);
    component.fundingAmount = 1000001;

    expect(component.onOpenChannel()).toBe(true);
    expect(newChannels()).toEqual([]);
  });

  it('should not open a channel with a confirmation target or a fee chosen and no value for it', async () => {
    await buildComponent();
    choosePeer(BOB);
    component.fundingAmount = 250000;

    component.selTransType = '1';
    expect(component.onOpenChannel()).toBe(true);
    component.selTransType = '2';
    expect(component.onOpenChannel()).toBe(true);

    expect(newChannels()).toEqual([]);
  });

  it('should not open a channel with a fee below the minimum the mempool recommends', async () => {
    await buildComponent();
    choosePeer(BOB);
    component.fundingAmount = 250000;
    component.selTransType = '2';
    component.onSelTransTypeChanged({ value: '2' });
    component.transTypeValue = '9';

    expect(component.onOpenChannel()).toBe(true);
    expect(newChannels()).toEqual([]);

    component.transTypeValue = '10';
    component.onOpenChannel();
    expect(newChannels().map((action) => [action.payload.transType, action.payload.transTypeValue])).toEqual([['2', '10']]);
  });

  it('should open a taproot channel as commitment type 5', async () => {
    await buildComponent();
    choosePeer(BOB);
    component.fundingAmount = 250000;
    component.taprootChannel = true;
    component.onOpenChannel();

    expect(newChannels()[0].payload.commitmentType).toBe(5);
  });

  it('should open a private channel by default on a node set to open unannounced channels', async () => {
    await buildComponent();
    store.dispatch(setSelectedNodeSettings({ payload: <any>{ index: 1, settings: { unannouncedChannels: true } } }));
    choosePeer(BOB);
    component.fundingAmount = 250000;
    component.onOpenChannel();

    expect(newChannels()[0].payload.private).toBe(true);
  });

  it('should stay open and show why the channel could not be opened', async () => {
    await buildComponent();
    const closeSpy = spyOn(component.dialogRef, 'close');
    store.dispatch(updateLNDAPICallStatus({ payload: { action: 'SaveNewChannel', status: APICallStatusEnum.ERROR, message: 'Opening Channel Failed.' } }));
    fixture.detectChanges();

    expect(closeSpy).not.toHaveBeenCalled();
    expect(fixture.nativeElement.querySelector('.alert-danger').textContent).toContain('Opening Channel Failed.');
  });

  it('should clear the last error when another peer is chosen', async () => {
    await buildComponent();
    component.channelConnectionError = 'Opening Channel Failed.';
    choosePeer(ALICE);

    expect(component.channelConnectionError).toBe('');
  });

  it('should close once the channel is opened and the channels are fetched again', async () => {
    await buildComponent();
    const closeSpy = spyOn(component.dialogRef, 'close');
    store.dispatch(fetchChannels());

    expect(closeSpy).toHaveBeenCalled();
  });

  it('should clear the peer, the amount, the fee choice and the last error with Clear Fields', async () => {
    await buildComponent();
    await fixture.whenStable();
    choosePeer(BOB);
    component.fundingAmount = 250000;
    component.selTransType = '2';
    component.transTypeValue = '12';
    component.channelConnectionError = 'Opening Channel Failed.';
    fixture.detectChanges();

    fixture.nativeElement.querySelector('button[type="reset"]').click();
    fixture.detectChanges();

    expect(component.selectedPeer.value).toBe('');
    expect(component.fundingAmount).toBeNull();
    expect(component.selTransType).toBe('0');
    expect(component.transTypeValue).toBeFalsy();
    expect(fixture.nativeElement.querySelector('.alert-danger')).toBeNull();
  });

  it('should sum up the advanced options in the title of the closed panel', async () => {
    await buildComponent();
    component.selTransType = '2';
    component.transTypeValue = '12';
    component.taprootChannel = true;
    component.onAdvancedPanelToggle(true);
    expect(component.advancedTitle).toBe('Advanced Options | Fee (Sats/vByte): 12 | Taproot Channel: Yes | Spend Unconfirmed Output: No');

    component.onAdvancedPanelToggle(false);
    expect(component.advancedTitle).toBe('Advanced Options');
  });
});
