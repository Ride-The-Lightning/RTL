import { waitForAsync, ComponentFixture, TestBed } from '@angular/core/testing';
import { MatDialogRef, MAT_DIALOG_DATA } from '@angular/material/dialog';
import { BrowserAnimationsModule } from '@angular/platform-browser/animations';
import { EffectsModule } from '@ngrx/effects';
import { Store, StoreModule } from '@ngrx/store';
import { SharedModule } from '../../../../shared/shared.module';

import { DataService } from '../../../../shared/services/data.service';
import { LoggerService } from '../../../../shared/services/logger.service';
import { APICallStatusEnum, ECLActions } from '../../../../shared/services/consts-enums-functions';
import { setSelectedNodeSettings } from '../../../../store/rtl.actions';
import { fetchChannels, saveNewChannel, updateECLAPICallStatus } from '../../../store/ecl.actions';
import { RootReducer } from '../../../../store/rtl.reducers';
import { LNDReducer } from '../../../../lnd/store/lnd.reducers';
import { CLNReducer } from '../../../../cln/store/cln.reducers';
import { ECLReducer } from '../../../../eclair/store/ecl.reducers';
import { mockCLEffects, mockDataService, mockECLEffects, mockLNDEffects, mockLoggerService, mockMatDialogRef, mockRTLEffects } from '../../../../shared/test-helpers/mock-services';
import { ECLOpenChannelComponent } from './open-channel.component';

describe('ECLOpenChannelComponent', () => {
  let component: ECLOpenChannelComponent;
  let fixture: ComponentFixture<ECLOpenChannelComponent>;

  beforeEach(waitForAsync(() => {
    TestBed.configureTestingModule({
      declarations: [ECLOpenChannelComponent],
      imports: [
        BrowserAnimationsModule,
        SharedModule,
        StoreModule.forRoot({ root: RootReducer, lnd: LNDReducer, cln: CLNReducer, ecl: ECLReducer }),
        EffectsModule.forRoot([mockRTLEffects, mockLNDEffects, mockCLEffects, mockECLEffects])
      ],
      providers: [
        { provide: DataService, useClass: mockDataService },
        { provide: MatDialogRef, useClass: mockMatDialogRef },
        { provide: MAT_DIALOG_DATA, useValue: { message: {} } }
      ]
    }).
      compileComponents();
  }));

  beforeEach(() => {
    fixture = TestBed.createComponent(ECLOpenChannelComponent);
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

describe('ECLOpenChannelComponent: choosing a peer and opening a channel', () => {
  const ALICE = { nodeId: '02' + 'aa'.repeat(32), alias: 'Alice' };
  const BOB = { nodeId: '03' + 'bb'.repeat(32), alias: 'bob' };
  const CAROL = { nodeId: '03' + 'cc'.repeat(32), alias: 'carol' };
  let component: ECLOpenChannelComponent;
  let fixture: ComponentFixture<ECLOpenChannelComponent>;
  let store: Store;
  let dispatchSpy: jasmine.Spy;

  beforeEach(waitForAsync(() => {
    TestBed.configureTestingModule({
      declarations: [ECLOpenChannelComponent],
      imports: [
        BrowserAnimationsModule,
        SharedModule,
        StoreModule.forRoot({ root: RootReducer, lnd: LNDReducer, cln: CLNReducer, ecl: ECLReducer }),
        EffectsModule.forRoot([mockRTLEffects, mockLNDEffects, mockCLEffects, mockECLEffects])
      ],
      providers: [
        { provide: LoggerService, useClass: mockLoggerService },
        { provide: DataService, useClass: mockDataService },
        { provide: MatDialogRef, useClass: mockMatDialogRef },
        { provide: MAT_DIALOG_DATA, useValue: { message: {} } }
      ]
    }).
      compileComponents();
  }));

  const createComponent = (message: any = {}) => {
    TestBed.overrideProvider(MAT_DIALOG_DATA, { useValue: { alertTitle: 'Open Channel', message: { information: {}, balance: 1000000, peers: [CAROL, BOB, ALICE], ...message } } });
    fixture = TestBed.createComponent(ECLOpenChannelComponent);
    component = fixture.componentInstance;
    store = TestBed.inject(Store);
    dispatchSpy = spyOn(store, 'dispatch').and.callThrough();
    fixture.detectChanges();
  };

  const newChannels = () => dispatchSpy.calls.allArgs().map((args) => args[0]).filter((action) => action.type === ECLActions.SAVE_NEW_CHANNEL_ECL);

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

    expect(component.selectedPubkey).toBe(BOB.nodeId);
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

  it('should open a public channel to the peer typed into the form, for the entered amount and no fee rate', async () => {
    createComponent();
    await fixture.whenStable();
    setInput('input[aria-label="Peers"]', 'ALICE', 'change');
    setInput('input[name="amount"]', '250000');
    fixture.nativeElement.querySelector('button[type="submit"]').click();

    expect(newChannels()).toEqual([saveNewChannel({ payload: { nodeId: ALICE.nodeId, amount: 250000, private: false } })]);
  });

  it('should open a channel to the peer the dialog was opened for', () => {
    createComponent({ peer: BOB });
    component.fundingAmount = 250000;
    component.onOpenChannel();

    expect(newChannels()[0].payload.nodeId).toBe(BOB.nodeId);
  });

  it('should open a private channel by default on a node set to open unannounced channels', () => {
    createComponent();
    store.dispatch(setSelectedNodeSettings({ payload: <any>{ index: 1, settings: { unannouncedChannels: true } } }));
    choosePeer(BOB);
    component.fundingAmount = 250000;
    component.onOpenChannel();

    expect(newChannels()[0].payload.private).toBe(true);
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

  it('should not open a channel with a fee rate below the minimum the mempool recommends', () => {
    createComponent();
    choosePeer(BOB);
    component.fundingAmount = 250000;
    component.onAdvancedPanelToggle(false);
    component.feeRate = 9;

    expect(component.onOpenChannel()).toBe(true);
    expect(newChannels()).toEqual([]);

    component.feeRate = 10;
    component.onOpenChannel();
    expect(newChannels()).toEqual([saveNewChannel({ payload: { nodeId: BOB.nodeId, amount: 250000, private: false, feeRate: 10 } })]);
  });

  it('should stay open and show why the channel could not be opened', () => {
    createComponent();
    const closeSpy = spyOn(component.dialogRef, 'close');
    store.dispatch(updateECLAPICallStatus({ payload: { action: 'SaveNewChannel', status: APICallStatusEnum.ERROR, message: 'Opening Channel Failed.' } }));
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
    component.feeRate = 12;
    component.channelConnectionError = 'Opening Channel Failed.';
    fixture.detectChanges();

    fixture.nativeElement.querySelector('button[type="reset"]').click();
    fixture.detectChanges();

    expect(component.selectedPeer.value).toBe('');
    expect(component.fundingAmount).toBeNull();
    expect(component.feeRate).toBeNull();
    expect(fixture.nativeElement.querySelector('.alert-danger')).toBeNull();
  });

  it('should show the fee rate in the title of the closed advanced options panel', () => {
    createComponent();
    component.feeRate = 12;
    component.onAdvancedPanelToggle(true);
    expect(component.advancedTitle).toBe('Advanced Options | Fee (Sats/vByte): 12');

    component.onAdvancedPanelToggle(false);
    expect(component.advancedTitle).toBe('Advanced Options');
  });
});
