import { waitForAsync, ComponentFixture, TestBed } from '@angular/core/testing';
import { MatDialogRef, MAT_DIALOG_DATA } from '@angular/material/dialog';
import { Store, StoreModule } from '@ngrx/store';

import { CommonService } from '../../../../shared/services/common.service';
import { APICallStatusEnum, CLNActions } from '../../../../shared/services/consts-enums-functions';
import { setSelectedNodeSettings } from '../../../../store/rtl.actions';
import { fetchChannels, saveNewChannel, updateCLNAPICallStatus } from '../../../store/cln.actions';
import { DataService } from '../../../../shared/services/data.service';
import { RootReducer } from '../../../../store/rtl.reducers';
import { LNDReducer } from '../../../../lnd/store/lnd.reducers';
import { CLNReducer } from '../../../../cln/store/cln.reducers';
import { ECLReducer } from '../../../../eclair/store/ecl.reducers';
import { CLNOpenChannelComponent } from './open-channel.component';
import { mockCLEffects, mockDataService, mockECLEffects, mockLNDEffects, mockMatDialogRef, mockRTLEffects } from '../../../../shared/test-helpers/mock-services';
import { EffectsModule } from '@ngrx/effects';
import { SharedModule } from '../../../../shared/shared.module';
import { BrowserAnimationsModule } from '@angular/platform-browser/animations';

describe('CLNOpenChannelComponent', () => {
  let component: CLNOpenChannelComponent;
  let fixture: ComponentFixture<CLNOpenChannelComponent>;

  beforeEach(waitForAsync(() => {
    TestBed.configureTestingModule({
      declarations: [CLNOpenChannelComponent],
      imports: [
        BrowserAnimationsModule,
        SharedModule,
        StoreModule.forRoot({ root: RootReducer, lnd: LNDReducer, cln: CLNReducer, ecl: ECLReducer }),
        EffectsModule.forRoot([mockRTLEffects, mockLNDEffects, mockCLEffects, mockECLEffects])
      ],
      providers: [
        CommonService,
        { provide: DataService, useClass: mockDataService },
        { provide: MatDialogRef, useClass: mockMatDialogRef },
        { provide: MAT_DIALOG_DATA, useValue: { message: {} } }
      ]
    }).
      compileComponents();
  }));

  beforeEach(() => {
    fixture = TestBed.createComponent(CLNOpenChannelComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  it('should send a custom fee rate in Sats/vByte as whole sats per 1000 vBytes', () => {
    const dispatch = spyOn(TestBed.inject(Store), 'dispatch');
    component.peer = <any>{ id: '02'.padEnd(66, 'a') };
    component.totalBalance = 1000000;
    component.fundingAmount = 100000;
    component.flgMinConf = false;
    component.selFeeRate = 'customperkb';
    component.customFeeRate = 16.1;
    component.onOpenChannel();
    const saved = dispatch.calls.allArgs().map((args) => <any>args[0]).filter((action) => action.type === CLNActions.SAVE_NEW_CHANNEL_CLN);
    expect(saved.length).toBe(1);
    expect(saved[0].payload.feeRate).toBe('16100perkb');
  });

  afterEach(() => {
    TestBed.resetTestingModule();
  });
});

describe('CLNOpenChannelComponent: choosing a peer and opening a channel', () => {
  const ALICE = { id: '02' + 'aa'.repeat(32), alias: 'Alice' };
  const BOB = { id: '03' + 'bb'.repeat(32), alias: 'bob' };
  const CAROL = { id: '03' + 'cc'.repeat(32), alias: 'carol' };
  const UTXOS = [{ txid: 'a'.repeat(64), output: 0, amount_msat: 300000000 }, { txid: 'b'.repeat(64), output: 1, amount_msat: 200000000 }];
  let component: CLNOpenChannelComponent;
  let fixture: ComponentFixture<CLNOpenChannelComponent>;
  let store: Store;
  let dispatchSpy: jasmine.Spy;

  beforeEach(waitForAsync(() => {
    TestBed.configureTestingModule({
      declarations: [CLNOpenChannelComponent],
      imports: [
        BrowserAnimationsModule,
        SharedModule,
        StoreModule.forRoot({ root: RootReducer, lnd: LNDReducer, cln: CLNReducer, ecl: ECLReducer }),
        EffectsModule.forRoot([mockRTLEffects, mockLNDEffects, mockCLEffects, mockECLEffects])
      ],
      providers: [
        CommonService,
        { provide: DataService, useClass: mockDataService },
        { provide: MatDialogRef, useClass: mockMatDialogRef },
        { provide: MAT_DIALOG_DATA, useValue: { message: {} } }
      ]
    }).
      compileComponents();
  }));

  const createComponent = (message: any = {}) => {
    TestBed.overrideProvider(MAT_DIALOG_DATA, { useValue: { alertTitle: 'Open Channel', message: { information: {}, balance: 1000000, utxos: UTXOS, peers: [CAROL, BOB, ALICE], ...message } } });
    fixture = TestBed.createComponent(CLNOpenChannelComponent);
    component = fixture.componentInstance;
    store = TestBed.inject(Store);
    dispatchSpy = spyOn(store, 'dispatch').and.callThrough();
    fixture.detectChanges();
  };

  const newChannels = () => dispatchSpy.calls.allArgs().map((args) => args[0]).filter((action) => action.type === CLNActions.SAVE_NEW_CHANNEL_CLN);

  const choosePeer = (peer: any) => {
    component.selectedPeer.setValue(peer);
    component.onSelectedPeerChanged();
  };

  const setInput = (selector: string, value: string, ...events: string[]) => {
    const input: HTMLInputElement = fixture.nativeElement.querySelector(selector);
    input.value = value;
    ['input', ...events].forEach((event) => input.dispatchEvent(new Event(event)));
  };

  afterEach(() => {
    TestBed.resetTestingModule();
  });

  it('should list the peers by alias, whatever its case, and narrow them as an alias is typed', () => {
    createComponent();
    let listed: any[] = [];
    component.filteredPeers.subscribe((peers) => { listed = peers; });
    expect(listed).toEqual([ALICE, BOB, CAROL]);

    component.selectedPeer.setValue('BO');
    expect(listed).toEqual([BOB]);

    component.selectedPeer.setValue('');
    expect(listed).toEqual([ALICE, BOB, CAROL]);
  });

  it('should take the node id of the peer picked from the list', () => {
    createComponent();
    choosePeer(BOB);

    expect(component.selectedPubkey).toBe(BOB.id);
    expect(component.selectedPeer.errors).toBeNull();
    expect(component.displayFn(BOB)).toBe('bob');
  });

  it('should mark an alias that is not a peer, or only the start of one, as not found', () => {
    createComponent();
    choosePeer('dave');
    expect(component.selectedPeer.errors).toEqual({ notfound: true });

    choosePeer('ali');
    expect(component.selectedPeer.errors).toEqual({ notfound: true });
    expect(component.selectedPubkey).toBeNull();
  });

  it('should open an announced channel to the peer typed into the form, for the entered amount', async () => {
    createComponent();
    await fixture.whenStable();
    setInput('input[aria-label="Peers"]', 'ALICE', 'change');
    setInput('input[name="amount"]', '250000');
    fixture.nativeElement.querySelector('button[type="submit"]').click();

    expect(newChannels()).toEqual([saveNewChannel({ payload: { peerId: ALICE.id, amount: '250000', announce: true, minconf: null, feeRate: '' } })]);
  });

  it('should open a channel to the peer the dialog was opened for', () => {
    createComponent({ peer: BOB });
    component.fundingAmount = 250000;
    component.onOpenChannel();

    expect(newChannels()[0].payload.peerId).toBe(BOB.id);
  });

  it('should open an unannounced channel by default on a node set to open unannounced channels', () => {
    createComponent();
    store.dispatch(setSelectedNodeSettings({ payload: <any>{ index: 1, settings: { unannouncedChannels: true } } }));
    choosePeer(BOB);
    component.fundingAmount = 250000;
    component.onOpenChannel();

    expect(newChannels()[0].payload.announce).toBe(false);
  });

  it('should open a channel at the chosen fee rate', () => {
    createComponent();
    choosePeer(BOB);
    component.fundingAmount = 250000;
    component.selFeeRate = 'urgent';
    component.onOpenChannel();

    expect(newChannels()[0].payload.feeRate).toBe('urgent');
  });

  it('should open a channel with the minimum confirmations chosen', () => {
    createComponent();
    choosePeer(BOB);
    component.fundingAmount = 250000;
    component.flgMinConf = true;
    component.minConfValue = 3;
    component.onOpenChannel();

    expect(newChannels()[0].payload.minconf).toBe(3);
  });

  it('should fund the channel from the selected UTXOs, for the entered amount', () => {
    createComponent();
    choosePeer(BOB);
    component.selUTXOs = [UTXOS[0]];
    component.onUTXOSelectionChange({});
    component.fundingAmount = 250000;
    component.onOpenChannel();

    expect(component.totalSelectedUTXOAmount).toBe(300000);
    expect(newChannels()[0].payload.amount).toBe('250000');
    expect(newChannels()[0].payload.utxos).toEqual([UTXOS[0].txid + ':0']);
  });

  it('should fund the channel with all of the selected UTXOs', () => {
    createComponent();
    choosePeer(BOB);
    component.selUTXOs = [...UTXOS];
    component.onUTXOSelectionChange({});
    component.flgUseAllBalance = true;
    component.onUTXOAllBalanceChange();
    expect(component.fundingAmount).toBe(500000);
    component.onOpenChannel();

    expect(newChannels()[0].payload.amount).toBe('all');
    expect(newChannels()[0].payload.utxos).toEqual([UTXOS[0].txid + ':0', UTXOS[1].txid + ':1']);
  });

  it('should follow the selection while all of the selected UTXOs fund the channel, and stop once none is left', () => {
    createComponent();
    component.selUTXOs = [...UTXOS];
    component.onUTXOSelectionChange({});
    component.flgUseAllBalance = true;
    component.onUTXOAllBalanceChange();

    component.selUTXOs = [UTXOS[1]];
    component.onUTXOSelectionChange({});
    expect(component.fundingAmount).toBe(200000);

    component.selUTXOs = [];
    component.onUTXOSelectionChange({});
    expect(component.flgUseAllBalance).toBe(false);
    expect(component.fundingAmount).toBeNull();
    expect(component.totalSelectedUTXOAmount).toBe(0);
  });

  it('should not open a channel without a peer, without an amount or for more than the wallet balance', () => {
    createComponent({ balance: 1000000 });
    component.fundingAmount = 250000;
    expect(component.onOpenChannel()).toBe(true);

    choosePeer(BOB);
    component.fundingAmount = null;
    expect(component.onOpenChannel()).toBe(true);
    component.fundingAmount = 1000001;
    expect(component.onOpenChannel()).toBe(true);

    expect(newChannels()).toEqual([]);
  });

  it('should not open a channel with minimum confirmations or a custom fee rate chosen and no value for it', () => {
    createComponent();
    choosePeer(BOB);
    component.fundingAmount = 250000;

    component.flgMinConf = true;
    expect(component.onOpenChannel()).toBe(true);
    component.flgMinConf = false;
    component.selFeeRate = 'customperkb';
    expect(component.onOpenChannel()).toBe(true);

    expect(newChannels()).toEqual([]);
  });

  it('should not open a channel with a custom fee rate below the minimum the mempool recommends', () => {
    createComponent();
    choosePeer(BOB);
    component.fundingAmount = 250000;
    component.onAdvancedPanelToggle(false);
    component.selFeeRate = 'customperkb';
    component.customFeeRate = 9;

    expect(component.onOpenChannel()).toBe(true);
    expect(newChannels()).toEqual([]);

    component.customFeeRate = 10;
    component.onOpenChannel();
    expect(newChannels().map((action) => action.payload.feeRate)).toEqual(['10000perkb']);
  });

  it('should stay open and show why the channel could not be opened', () => {
    createComponent();
    const closeSpy = spyOn(component.dialogRef, 'close');
    store.dispatch(updateCLNAPICallStatus({ payload: { action: 'SaveNewChannel', status: APICallStatusEnum.ERROR, message: 'Opening Channel Failed.' } }));
    fixture.detectChanges();

    expect(closeSpy).not.toHaveBeenCalled();
    expect(fixture.nativeElement.querySelector('.alert-danger').textContent).toContain('Opening Channel Failed.');
  });

  it('should close once the channel is opened and the channels are fetched again', () => {
    createComponent();
    const closeSpy = spyOn(component.dialogRef, 'close');
    store.dispatch(fetchChannels());

    expect(closeSpy).toHaveBeenCalled();
  });

  it('should clear the peer, the amount, the fee rate and the last error with Clear Fields', async () => {
    createComponent();
    await fixture.whenStable();
    choosePeer(BOB);
    component.fundingAmount = 250000;
    component.selFeeRate = 'urgent';
    component.channelConnectionError = 'Opening Channel Failed.';
    fixture.detectChanges();

    fixture.nativeElement.querySelector('button[type="reset"]').click();
    fixture.detectChanges();

    expect(component.selectedPeer.value).toBe('');
    expect(component.fundingAmount).toBeNull();
    expect(component.selFeeRate).toBe('');
    expect(fixture.nativeElement.querySelector('.alert-danger')).toBeNull();
  });

  it('should sum up the advanced options in the title of the closed panel', () => {
    createComponent();
    component.selFeeRate = 'customperkb';
    component.customFeeRate = 12;
    component.selUTXOs = [...UTXOS];
    component.onUTXOSelectionChange({});
    component.onAdvancedPanelToggle(true);
    expect(component.advancedTitle).toBe('Advanced Options | Fee Rate: 12 (Sats/vByte) | Total Selected: 2 | Selected UTXOs: 500,000 Sats');

    component.onAdvancedPanelToggle(false);
    expect(component.advancedTitle).toBe('Advanced Options');
  });
});
