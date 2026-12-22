import { waitForAsync, ComponentFixture, TestBed } from '@angular/core/testing';
import { BrowserAnimationsModule } from '@angular/platform-browser/animations';
import { MatDialogRef, MAT_DIALOG_DATA } from '@angular/material/dialog';
import { Store, StoreModule } from '@ngrx/store';

import { RootReducer } from '../../../store/rtl.reducers';
import { LNDReducer } from '../../../lnd/store/lnd.reducers';
import { CLNReducer } from '../../../cln/store/cln.reducers';
import { ECLReducer } from '../../../eclair/store/ecl.reducers';
import { LoggerService } from '../../../shared/services/logger.service';
import { APICallStatusEnum, ECLActions } from '../../../shared/services/consts-enums-functions';
import { fetchChannels, newlyAddedPeer, saveNewChannel, saveNewPeer, updateECLAPICallStatus } from '../../store/ecl.actions';

import { ECLConnectPeerComponent } from './connect-peer.component';
import { SharedModule } from '../../../shared/shared.module';
import { DataService } from '../../../shared/services/data.service';
import { mockCLEffects, mockECLEffects, mockLNDEffects, mockLoggerService, mockMatDialogRef, mockRTLEffects, mockDataService } from '../../../shared/test-helpers/mock-services';
import { EffectsModule } from '@ngrx/effects';

describe('ECLConnectPeerComponent', () => {
  let component: ECLConnectPeerComponent;
  let fixture: ComponentFixture<ECLConnectPeerComponent>;

  beforeEach(waitForAsync(() => {
    TestBed.configureTestingModule({
      declarations: [ECLConnectPeerComponent],
      imports: [
        BrowserAnimationsModule,
        SharedModule,
        StoreModule.forRoot({ root: RootReducer, lnd: LNDReducer, cln: CLNReducer, ecl: ECLReducer }),
        EffectsModule.forRoot([mockRTLEffects, mockLNDEffects, mockCLEffects, mockECLEffects])
      ],
      providers: [
        LoggerService,
        { provide: MatDialogRef, useClass: mockMatDialogRef },
        { provide: MAT_DIALOG_DATA, useValue: { message: {} } },
        { provide: DataService, useClass: mockDataService }
      ]
    }).
      compileComponents();
  }));

  beforeEach(() => {
    fixture = TestBed.createComponent(ECLConnectPeerComponent);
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

describe('ECLConnectPeerComponent: connecting a peer and opening a channel to it', () => {
  const NODE_ID = '03' + 'ef'.repeat(32);
  let component: ECLConnectPeerComponent;
  let fixture: ComponentFixture<ECLConnectPeerComponent>;
  let store: Store;
  let dispatchSpy: jasmine.Spy;

  beforeEach(waitForAsync(() => {
    TestBed.configureTestingModule({
      declarations: [ECLConnectPeerComponent],
      imports: [
        BrowserAnimationsModule,
        SharedModule,
        StoreModule.forRoot({ root: RootReducer, lnd: LNDReducer, cln: CLNReducer, ecl: ECLReducer }),
        EffectsModule.forRoot([mockRTLEffects, mockLNDEffects, mockCLEffects, mockECLEffects])
      ],
      providers: [
        { provide: LoggerService, useClass: mockLoggerService },
        { provide: MatDialogRef, useClass: mockMatDialogRef },
        { provide: MAT_DIALOG_DATA, useValue: { message: {} } },
        { provide: DataService, useClass: mockDataService }
      ]
    }).
      compileComponents();
  }));

  const createComponent = (message: any = { balance: 1000000 }) => {
    TestBed.overrideProvider(MAT_DIALOG_DATA, { useValue: { message: message } });
    fixture = TestBed.createComponent(ECLConnectPeerComponent);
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
    createComponent({ balance: 1000000, peer: { nodeId: NODE_ID, address: '10.0.0.7:9735' } });
    expect(component.peerFormGroup.controls.peerAddress.value).toBe(NODE_ID + '@10.0.0.7:9735');
  });

  it('should start with the node id alone of a peer that has no address', () => {
    createComponent({ balance: 1000000, peer: { nodeId: NODE_ID } });
    expect(component.peerFormGroup.controls.peerAddress.value).toBe(NODE_ID);
  });

  it('should connect to the peer as it was entered', () => {
    createComponent();
    component.peerFormGroup.controls.peerAddress.setValue(NODE_ID + '@10.0.0.7:9735');
    component.onConnectPeer();

    expect(dispatched(ECLActions.SAVE_NEW_PEER_ECL)).toEqual([saveNewPeer({ payload: { id: NODE_ID + '@10.0.0.7:9735' } })]);
  });

  it('should not connect without an address', () => {
    createComponent();
    component.peerFormGroup.controls.peerAddress.setValue('');

    expect(component.onConnectPeer()).toBe(true);
    expect(dispatched(ECLActions.SAVE_NEW_PEER_ECL)).toEqual([]);
  });

  it('should move on to the channel step once the peer is connected', () => {
    createComponent();
    component.peerFormGroup.controls.peerAddress.setValue(NODE_ID + '@10.0.0.7:9735');
    store.dispatch(newlyAddedPeer({ payload: { peer: { nodeId: NODE_ID, alias: 'carol' } } }));
    fixture.detectChanges();

    expect(component.newlyAddedPeer).toEqual({ nodeId: NODE_ID, alias: 'carol' });
    expect(component.flgEditable).toBe(false);
    expect(component.stepper.selectedIndex).toBe(1);
    expect(component.peerFormLabel).toBe('Peer Added: carol');
  });

  it('should label the peer step with the node id of a peer that has no alias', () => {
    createComponent();
    component.peerFormGroup.controls.peerAddress.setValue(NODE_ID);
    store.dispatch(newlyAddedPeer({ payload: { peer: { nodeId: NODE_ID } } }));

    expect(component.peerFormLabel).toBe('Peer Added: ' + NODE_ID);
  });

  it('should stay on the peer step and show why the peer could not be connected', () => {
    createComponent();
    store.dispatch(updateECLAPICallStatus({ payload: { action: 'SaveNewPeer', status: APICallStatusEnum.ERROR, message: 'Peer Connection Failed.' } }));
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

  it('should open a channel to the connected peer with the entered amount, privacy and fee rate', () => {
    createComponent();
    component.newlyAddedPeer = { nodeId: NODE_ID };
    component.channelFormGroup.controls.fundingAmount.setValue(250000);
    component.channelFormGroup.controls.isPrivate.setValue(true);
    component.channelFormGroup.controls.feeRate.setValue(12);
    component.onOpenChannel();

    expect(dispatched(ECLActions.SAVE_NEW_CHANNEL_ECL)).toEqual([saveNewChannel({ payload: { nodeId: NODE_ID, amount: 250000, private: true, feeRate: 12 } })]);
  });

  it('should open a public channel without a fee rate when neither is chosen', () => {
    createComponent();
    component.newlyAddedPeer = { nodeId: NODE_ID };
    component.channelFormGroup.controls.fundingAmount.setValue(250000);
    component.onOpenChannel();

    expect(dispatched(ECLActions.SAVE_NEW_CHANNEL_ECL)).toEqual([saveNewChannel({ payload: { nodeId: NODE_ID, amount: 250000, private: false, feeRate: null } })]);
  });

  it('should not open a channel without an amount or for more than the wallet balance', () => {
    createComponent({ balance: 1000000 });
    component.newlyAddedPeer = { nodeId: NODE_ID };

    expect(component.onOpenChannel()).toBe(true);
    component.channelFormGroup.controls.fundingAmount.setValue(1000001);
    expect(component.onOpenChannel()).toBe(true);

    expect(component.channelFormGroup.controls.fundingAmount.errors?.max).toBeTruthy();
    expect(dispatched(ECLActions.SAVE_NEW_CHANNEL_ECL)).toEqual([]);
  });

  it('should not open a channel with a fee rate below the minimum the mempool recommends', () => {
    createComponent();
    component.newlyAddedPeer = { nodeId: NODE_ID };
    component.channelFormGroup.controls.fundingAmount.setValue(250000);
    component.channelFormGroup.controls.feeRate.setValue(9);

    expect(component.onOpenChannel()).toBe(true);
    expect(component.channelFormGroup.controls.feeRate.errors).toEqual({ minimum: true });
    expect(dispatched(ECLActions.SAVE_NEW_CHANNEL_ECL)).toEqual([]);
  });

  it('should stay open and show why the channel could not be opened', () => {
    createComponent();
    const closeSpy = spyOn(component.dialogRef, 'close');
    store.dispatch(updateECLAPICallStatus({ payload: { action: 'SaveNewChannel', status: APICallStatusEnum.ERROR, message: 'Opening Channel Failed.' } }));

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
