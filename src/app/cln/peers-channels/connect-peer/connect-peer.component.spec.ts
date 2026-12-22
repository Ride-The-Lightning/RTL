import { waitForAsync, ComponentFixture, TestBed } from '@angular/core/testing';
import { MatDialogRef, MAT_DIALOG_DATA } from '@angular/material/dialog';
import { Store, StoreModule } from '@ngrx/store';

import { RootReducer } from '../../../store/rtl.reducers';
import { LNDReducer } from '../../../lnd/store/lnd.reducers';
import { CLNReducer } from '../../../cln/store/cln.reducers';
import { ECLReducer } from '../../../eclair/store/ecl.reducers';
import { SharedModule } from '../../../shared/shared.module';
import { LoggerService } from '../../../shared/services/logger.service';
import { CommonService } from '../../../shared/services/common.service';
import { DataService } from '../../../shared/services/data.service';
import { APICallStatusEnum, CLNActions } from '../../../shared/services/consts-enums-functions';
import { fetchChannels, newlyAddedPeer, saveNewPeer, updateCLNAPICallStatus } from '../../store/cln.actions';

import { CLNConnectPeerComponent } from './connect-peer.component';
import { mockCLEffects, mockDataService, mockECLEffects, mockLNDEffects, mockLoggerService, mockMatDialogRef, mockRTLEffects } from '../../../shared/test-helpers/mock-services';
import { EffectsModule } from '@ngrx/effects';
import { BrowserAnimationsModule } from '@angular/platform-browser/animations';

describe('CLNConnectPeerComponent', () => {
  let component: CLNConnectPeerComponent;
  let fixture: ComponentFixture<CLNConnectPeerComponent>;

  beforeEach(waitForAsync(() => {
    TestBed.configureTestingModule({
      declarations: [CLNConnectPeerComponent],
      imports: [
        BrowserAnimationsModule,
        SharedModule,
        StoreModule.forRoot({ root: RootReducer, lnd: LNDReducer, cln: CLNReducer, ecl: ECLReducer }),
        EffectsModule.forRoot([mockRTLEffects, mockLNDEffects, mockCLEffects, mockECLEffects])
      ],
      providers: [
        LoggerService, CommonService,
        { provide: DataService, useClass: mockDataService },
        { provide: MatDialogRef, useClass: mockMatDialogRef },
        { provide: MAT_DIALOG_DATA, useValue: { alertTitle: '', titleMessage: '', message: {}, newlyAdded: true } }
      ]
    }).
      compileComponents();
  }));

  beforeEach(() => {
    fixture = TestBed.createComponent(CLNConnectPeerComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  it('should send a custom fee rate in Sats/vByte as whole sats per 1000 vBytes', () => {
    const dispatch = spyOn(TestBed.inject(Store), 'dispatch');
    component.totalBalance = 1000000;
    component.newlyAddedPeer = <any>{ id: '02'.padEnd(66, 'a') };
    component.channelFormGroup.controls.fundingAmount.setValue(100000);
    component.channelFormGroup.controls.flgMinConf.setValue(false);
    component.channelFormGroup.controls.selFeeRate.setValue('customperkb');
    component.channelFormGroup.controls.customFeeRate.setValue(16.1);
    component.onOpenChannel();
    const saved = dispatch.calls.allArgs().map((args) => <any>args[0]).filter((action) => action.type === CLNActions.SAVE_NEW_CHANNEL_CLN);
    expect(saved.length).toBe(1);
    expect(saved[0].payload.feeRate).toBe('16100perkb');
  });

  afterEach(() => {
    TestBed.resetTestingModule();
  });
});

describe('CLNConnectPeerComponent: connecting a peer and opening a channel to it', () => {
  const NODE_ID = '02' + 'cd'.repeat(32);
  let component: CLNConnectPeerComponent;
  let fixture: ComponentFixture<CLNConnectPeerComponent>;
  let store: Store;
  let dispatchSpy: jasmine.Spy;

  beforeEach(waitForAsync(() => {
    TestBed.configureTestingModule({
      declarations: [CLNConnectPeerComponent],
      imports: [
        BrowserAnimationsModule,
        SharedModule,
        StoreModule.forRoot({ root: RootReducer, lnd: LNDReducer, cln: CLNReducer, ecl: ECLReducer }),
        EffectsModule.forRoot([mockRTLEffects, mockLNDEffects, mockCLEffects, mockECLEffects])
      ],
      providers: [
        CommonService,
        { provide: LoggerService, useClass: mockLoggerService },
        { provide: DataService, useClass: mockDataService },
        { provide: MatDialogRef, useClass: mockMatDialogRef },
        { provide: MAT_DIALOG_DATA, useValue: { message: {} } }
      ]
    }).
      compileComponents();
  }));

  const createComponent = (message: any = { balance: 1000000 }) => {
    TestBed.overrideProvider(MAT_DIALOG_DATA, { useValue: { message: message } });
    fixture = TestBed.createComponent(CLNConnectPeerComponent);
    component = fixture.componentInstance;
    store = TestBed.inject(Store);
    dispatchSpy = spyOn(store, 'dispatch').and.callThrough();
    fixture.detectChanges();
  };

  const dispatched = (type: string) => dispatchSpy.calls.allArgs().map((args) => args[0]).filter((action) => action.type === type);

  afterEach(() => {
    TestBed.resetTestingModule();
  });

  it('should start with the address of the peer the dialog was opened for', () => {
    createComponent({ balance: 1000000, peer: { id: NODE_ID, netaddr: ['10.0.0.6:9735'] } });
    expect(component.peerFormGroup.controls.peerAddress.value).toBe(NODE_ID + '@10.0.0.6:9735');
  });

  it('should start with the node id alone of a peer that has no address', () => {
    createComponent({ balance: 1000000, peer: { id: NODE_ID } });
    expect(component.peerFormGroup.controls.peerAddress.value).toBe(NODE_ID);
  });

  it('should connect to the peer as it was entered', () => {
    createComponent();
    component.peerFormGroup.controls.peerAddress.setValue(NODE_ID + '@10.0.0.6:9735');
    component.onConnectPeer();

    expect(dispatched(CLNActions.SAVE_NEW_PEER_CLN)).toEqual([saveNewPeer({ payload: { id: NODE_ID + '@10.0.0.6:9735' } })]);
  });

  it('should not connect without an address', () => {
    createComponent();
    component.peerFormGroup.controls.peerAddress.setValue('');

    expect(component.onConnectPeer()).toBe(true);
    expect(dispatched(CLNActions.SAVE_NEW_PEER_CLN)).toEqual([]);
  });

  it('should move on to the channel step once the peer is connected', () => {
    createComponent();
    component.peerFormGroup.controls.peerAddress.setValue(NODE_ID + '@10.0.0.6:9735');
    store.dispatch(newlyAddedPeer({ payload: { peer: { id: NODE_ID, alias: 'carol' }, balance: 1000000 } }));
    fixture.detectChanges();

    expect(component.newlyAddedPeer).toEqual({ id: NODE_ID, alias: 'carol' });
    expect(component.flgEditable).toBe(false);
    expect(component.stepper.selectedIndex).toBe(1);
    expect(component.peerFormLabel).toBe('Peer Added: carol');
  });

  it('should label the peer step with the node id of a peer that has no alias', () => {
    createComponent();
    component.peerFormGroup.controls.peerAddress.setValue(NODE_ID);
    store.dispatch(newlyAddedPeer({ payload: { peer: { id: NODE_ID }, balance: 1000000 } }));

    expect(component.peerFormLabel).toBe('Peer Added: ' + NODE_ID);
  });

  it('should stay on the peer step and show why the peer could not be connected', () => {
    createComponent();
    store.dispatch(updateCLNAPICallStatus({ payload: { action: 'SaveNewPeer', status: APICallStatusEnum.ERROR, message: 'Peer Connection Failed.' } }));
    fixture.detectChanges();

    expect(component.stepper.selectedIndex).toBe(0);
    expect(fixture.nativeElement.querySelector('.alert-danger').textContent).toContain('Peer Connection Failed.');
  });

  it('should clear the last connection error when the peer is connected again', () => {
    createComponent();
    component.peerConnectionError = 'Peer Connection Failed.';
    component.peerFormGroup.controls.peerAddress.setValue(NODE_ID);
    component.onConnectPeer();

    expect(component.peerConnectionError).toBe('');
  });

  it('should open an announced channel to the connected peer with the entered amount and fee rate', () => {
    createComponent();
    component.newlyAddedPeer = { id: NODE_ID };
    component.channelFormGroup.controls.fundingAmount.setValue(250000);
    component.channelFormGroup.controls.selFeeRate.setValue('urgent');
    component.onOpenChannel();

    expect(dispatched(CLNActions.SAVE_NEW_CHANNEL_CLN).map((action) => action.payload)).toEqual([{ peerId: NODE_ID, amount: 250000, announce: true, feeRate: 'urgent', minconf: null }]);
  });

  it('should open an unannounced channel when the channel is private', () => {
    createComponent();
    component.newlyAddedPeer = { id: NODE_ID };
    component.channelFormGroup.controls.fundingAmount.setValue(250000);
    component.channelFormGroup.controls.isPrivate.setValue(true);
    component.onOpenChannel();

    expect(dispatched(CLNActions.SAVE_NEW_CHANNEL_CLN)[0].payload.announce).toBe(false);
  });

  it('should open a channel with the minimum confirmations in place of a fee rate', () => {
    createComponent();
    component.newlyAddedPeer = { id: NODE_ID };
    component.channelFormGroup.controls.fundingAmount.setValue(250000);
    component.channelFormGroup.controls.selFeeRate.setValue('urgent');
    component.channelFormGroup.controls.flgMinConf.setValue(true);
    expect(component.channelFormGroup.controls.selFeeRate.disabled).toBe(true);
    component.channelFormGroup.controls.minConfValue.setValue(3);
    component.onOpenChannel();

    expect(dispatched(CLNActions.SAVE_NEW_CHANNEL_CLN).map((action) => action.payload)).toEqual([{ peerId: NODE_ID, amount: 250000, announce: true, feeRate: null, minconf: 3 }]);
  });

  it('should not open a channel with minimum confirmations chosen and no value for them', () => {
    createComponent();
    component.newlyAddedPeer = { id: NODE_ID };
    component.channelFormGroup.controls.fundingAmount.setValue(250000);
    component.channelFormGroup.controls.flgMinConf.setValue(true);

    expect(component.onOpenChannel()).toBe(true);
    expect(dispatched(CLNActions.SAVE_NEW_CHANNEL_CLN)).toEqual([]);
  });

  it('should not open a channel without an amount or for more than the wallet balance', () => {
    createComponent({ balance: 1000000 });
    component.newlyAddedPeer = { id: NODE_ID };

    expect(component.onOpenChannel()).toBe(true);
    component.channelFormGroup.controls.fundingAmount.setValue(1000001);
    expect(component.onOpenChannel()).toBe(true);

    expect(component.channelFormGroup.controls.fundingAmount.errors?.max).toBeTruthy();
    expect(dispatched(CLNActions.SAVE_NEW_CHANNEL_CLN)).toEqual([]);
  });

  it('should not open a channel with a custom fee rate below the minimum the mempool recommends', () => {
    createComponent();
    component.newlyAddedPeer = { id: NODE_ID };
    component.channelFormGroup.controls.fundingAmount.setValue(250000);
    component.channelFormGroup.controls.selFeeRate.setValue('customperkb');
    component.channelFormGroup.controls.customFeeRate.setValue(9);

    expect(component.onOpenChannel()).toBe(true);
    expect(component.channelFormGroup.controls.customFeeRate.errors).toEqual({ minimum: true });
    expect(dispatched(CLNActions.SAVE_NEW_CHANNEL_CLN)).toEqual([]);
  });

  it('should stay open and show why the channel could not be opened', () => {
    createComponent();
    const closeSpy = spyOn(component.dialogRef, 'close');
    store.dispatch(updateCLNAPICallStatus({ payload: { action: 'SaveNewChannel', status: APICallStatusEnum.ERROR, message: 'Opening Channel Failed.' } }));

    expect(component.channelConnectionError).toBe('Opening Channel Failed.');
    expect(component.peerConnectionError).toBe('');
    expect(closeSpy).not.toHaveBeenCalled();
  });

  it('should close once the channel is opened and the channels are fetched again', () => {
    createComponent();
    const closeSpy = spyOn(component.dialogRef, 'close');
    store.dispatch(fetchChannels());

    expect(closeSpy).toHaveBeenCalled();
  });

  it('should close without a result when the channel is left for later', () => {
    createComponent();
    const closeSpy = spyOn(component.dialogRef, 'close');
    component.onClose();

    expect(closeSpy).toHaveBeenCalledOnceWith(false);
  });
});
