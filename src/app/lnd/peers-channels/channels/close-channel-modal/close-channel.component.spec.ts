import { waitForAsync, ComponentFixture, TestBed } from '@angular/core/testing';
import { MatDialogRef, MAT_DIALOG_DATA } from '@angular/material/dialog';
import { Store, StoreModule } from '@ngrx/store';

import { RootReducer } from '../../../../store/rtl.reducers';
import { LNDReducer } from '../../../../lnd/store/lnd.reducers';
import { CLNReducer } from '../../../../cln/store/cln.reducers';
import { ECLReducer } from '../../../../eclair/store/ecl.reducers';
import { LoggerService } from '../../../../shared/services/logger.service';
import { LNDActions } from '../../../../shared/services/consts-enums-functions';
import { closeChannel, setChannels } from '../../../store/lnd.actions';

import { CloseChannelComponent } from './close-channel.component';
import { mockDataService, mockCLEffects, mockECLEffects, mockLNDEffects, mockLoggerService, mockMatDialogRef, mockRTLEffects } from '../../../../shared/test-helpers/mock-services';
import { EffectsModule } from '@ngrx/effects';
import { SharedModule } from '../../../../shared/shared.module';
import { BrowserAnimationsModule } from '@angular/platform-browser/animations';
import { DataService } from '../../../../shared/services/data.service';

describe('CloseChannelComponent', () => {
  let component: CloseChannelComponent;
  let fixture: ComponentFixture<CloseChannelComponent>;

  beforeEach(waitForAsync(() => {
    TestBed.configureTestingModule({
      declarations: [CloseChannelComponent],
      imports: [
        BrowserAnimationsModule,
        SharedModule,
        StoreModule.forRoot({ root: RootReducer, lnd: LNDReducer, cln: CLNReducer, ecl: ECLReducer }),
        EffectsModule.forRoot([mockRTLEffects, mockLNDEffects, mockCLEffects, mockECLEffects])
      ],
      providers: [
        LoggerService,
        { provide: MatDialogRef, useClass: mockMatDialogRef },
        { provide: MAT_DIALOG_DATA, useValue: { channel: {} } },
        { provide: DataService, useClass: mockDataService }
      ]
    }).
      compileComponents();
  }));

  beforeEach(() => {
    fixture = TestBed.createComponent(CloseChannelComponent);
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

describe('CloseChannelComponent: closing a channel', () => {
  const CHANNEL = { chan_id: '123456789012345678', channel_point: 'a'.repeat(64) + ':0', remote_alias: 'bob', active: true, capacity: 1000000, local_balance: 600000, remote_balance: 400000 };
  const OTHER_CHANNEL = { chan_id: '999999999999999999', channel_point: 'b'.repeat(64) + ':1', remote_alias: 'carol', active: true, capacity: 500000, local_balance: 250000, remote_balance: 250000 };
  let component: CloseChannelComponent;
  let fixture: ComponentFixture<CloseChannelComponent>;
  let store: Store;
  let dispatchSpy: jasmine.Spy;
  let closeSpy: jasmine.Spy;

  beforeEach(waitForAsync(() => {
    TestBed.configureTestingModule({
      declarations: [CloseChannelComponent],
      imports: [
        BrowserAnimationsModule,
        SharedModule,
        StoreModule.forRoot({ root: RootReducer, lnd: LNDReducer, cln: CLNReducer, ecl: ECLReducer }),
        EffectsModule.forRoot([mockRTLEffects, mockLNDEffects, mockCLEffects, mockECLEffects])
      ],
      providers: [
        { provide: LoggerService, useClass: mockLoggerService },
        { provide: MatDialogRef, useClass: mockMatDialogRef },
        { provide: MAT_DIALOG_DATA, useValue: { channel: {} } },
        { provide: DataService, useClass: mockDataService }
      ]
    }).
      compileComponents();
  }));

  const createComponent = (channel: any = CHANNEL) => {
    TestBed.overrideProvider(MAT_DIALOG_DATA, { useValue: { channel: channel } });
    fixture = TestBed.createComponent(CloseChannelComponent);
    component = fixture.componentInstance;
    store = TestBed.inject(Store);
    dispatchSpy = spyOn(store, 'dispatch').and.callThrough();
    closeSpy = spyOn(component.dialogRef, 'close');
    fixture.detectChanges();
  };

  const closedChannels = () => dispatchSpy.calls.allArgs().map((args) => args[0]).filter((action) => action.type === LNDActions.CLOSE_CHANNEL_LND);

  const buttons = (): string[] => Array.from<HTMLButtonElement>(fixture.nativeElement.querySelectorAll('button')).map((button) => button.textContent.trim());

  afterEach(() => {
    TestBed.resetTestingModule();
  });

  it('should close an active channel cooperatively at the default fee priority, from the button', () => {
    createComponent();
    Array.from<HTMLButtonElement>(fixture.nativeElement.querySelectorAll('button')).find((button) => button.textContent.trim() === 'Close Channel').click();

    expect(closedChannels()).toEqual([closeChannel({ payload: { channelPoint: CHANNEL.channel_point, forcibly: false } })]);
    expect(closeSpy).toHaveBeenCalledOnceWith(false);
  });

  it('should force close a channel that is not active', () => {
    createComponent({ ...CHANNEL, active: false });
    expect(buttons()).toContain('Force Close');
    component.onCloseChannel();

    expect(closedChannels()).toEqual([closeChannel({ payload: { channelPoint: CHANNEL.channel_point, forcibly: true } })]);
  });

  it('should close with the confirmation target entered', () => {
    createComponent();
    component.selTransType = '1';
    component.blocks = 6;
    component.onCloseChannel();

    expect(closedChannels()).toEqual([closeChannel({ payload: { channelPoint: CHANNEL.channel_point, forcibly: false, targetConf: 6 } })]);
  });

  it('should close with the fee entered', () => {
    createComponent();
    component.selTransType = '2';
    component.fees = 12;
    component.onCloseChannel();

    expect(closedChannels()).toEqual([closeChannel({ payload: { channelPoint: CHANNEL.channel_point, forcibly: false, satPerVByte: 12 } })]);
  });

  it('should not close, and stay open, with a confirmation target or a fee chosen and no value for it', () => {
    createComponent();
    component.selTransType = '1';
    expect(component.onCloseChannel()).toBe(true);
    component.blocks = 0;
    expect(component.onCloseChannel()).toBe(true);
    component.selTransType = '2';
    component.blocks = null;
    expect(component.onCloseChannel()).toBe(true);

    expect(closedChannels()).toEqual([]);
    expect(closeSpy).not.toHaveBeenCalled();
  });

  it('should ask to wait, and offer no close, when the latest channel information has pending HTLCs', () => {
    createComponent();
    store.dispatch(setChannels({ payload: [{ ...OTHER_CHANNEL }, { ...CHANNEL, pending_htlcs: [{ incoming: true, amount: '1000' }] }] }));
    fixture.detectChanges();

    expect(component.flgPendingHtlcs).toBe(true);
    expect(fixture.nativeElement.textContent).toContain(component.errorMsg);
    expect(buttons()).not.toContain('Close Channel');
    expect(buttons()).toContain('Ok');
  });

  it('should still offer the close when only another channel has pending HTLCs', () => {
    createComponent();
    store.dispatch(setChannels({ payload: [{ ...OTHER_CHANNEL, pending_htlcs: [{ incoming: true, amount: '1000' }] }, { ...CHANNEL, pending_htlcs: [] }] }));
    fixture.detectChanges();

    expect(component.flgPendingHtlcs).toBe(false);
    expect(buttons()).toContain('Close Channel');
  });

  it('should fetch the fees the mempool recommends when a fee is chosen', () => {
    createComponent();
    component.onSelTransTypeChanged({ value: '1' });
    expect(component.recommendedFee.minimumFee).toBeUndefined();

    component.onSelTransTypeChanged({ value: '2' });
    expect(component.recommendedFee.minimumFee).toBe(10);
  });

  it('should go back to the default fee priority when cleared', () => {
    createComponent();
    component.selTransType = '2';
    component.fees = 12;
    component.blocks = 6;
    component.resetData();
    component.onCloseChannel();

    expect(closedChannels()).toEqual([closeChannel({ payload: { channelPoint: CHANNEL.channel_point, forcibly: false } })]);
  });
});
