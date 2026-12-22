import { waitForAsync, ComponentFixture, TestBed } from '@angular/core/testing';
import { BrowserAnimationsModule } from '@angular/platform-browser/animations';
import { RouterTestingModule } from '@angular/router/testing';
import { EffectsModule } from '@ngrx/effects';
import { Store, StoreModule } from '@ngrx/store';
import { of } from 'rxjs';
import { CommonService } from '../../../../../shared/services/common.service';
import { DataService } from '../../../../../shared/services/data.service';
import { LoggerService } from '../../../../../shared/services/logger.service';
import { mockCLEffects, mockDataService, mockLoggerService, mockECLEffects, mockLNDEffects, mockRTLEffects, mockRouter } from '../../../../../shared/test-helpers/mock-services';
import { SharedModule } from '../../../../../shared/shared.module';
import { RTLEffects } from '../../../../../store/rtl.effects';

import { RootReducer } from '../../../../../store/rtl.reducers';
import { LNDReducer } from '../../../../../lnd/store/lnd.reducers';
import { CLNReducer } from '../../../../../cln/store/cln.reducers';
import { ECLReducer } from '../../../../../eclair/store/ecl.reducers';
import { CLNEffects } from '../../../../store/cln.effects';
import { closeChannel } from '../../../../store/cln.actions';
import { AlertTypeEnum, CLNActions, RTLActions } from '../../../../../shared/services/consts-enums-functions';
import { CLNChannelOpenTableComponent } from './channel-open-table.component';
import { ExtraOptions, Route, Router } from '@angular/router';
import { HttpClientTestingModule, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideHttpClient, withInterceptorsFromDi } from '@angular/common/http';
import { MatTableDataSource } from '@angular/material/table';

describe('CLNChannelOpenTableComponent', () => {
  let component: CLNChannelOpenTableComponent;
  let fixture: ComponentFixture<CLNChannelOpenTableComponent>;

  beforeEach(waitForAsync(() => {
    TestBed.configureTestingModule({
      declarations: [CLNChannelOpenTableComponent],
      imports: [
        BrowserAnimationsModule,
        SharedModule,
        RouterTestingModule,
        StoreModule.forRoot({ root: RootReducer, lnd: LNDReducer, cln: CLNReducer, ecl: ECLReducer }),
        EffectsModule.forRoot([mockRTLEffects, mockLNDEffects, mockCLEffects, mockECLEffects])
      ],
      providers: [
        provideHttpClient(withInterceptorsFromDi()),
        provideHttpClientTesting(),
        CommonService,
        { provide: Router, useClass: mockRouter },
        { provide: LoggerService, useClass: mockLoggerService },
        { provide: DataService, useClass: mockDataService },
        { provide: RTLEffects, useClass: mockRTLEffects },
        { provide: CLNEffects, useClass: mockCLEffects }
      ]
    }).
      compileComponents();
  }));

  beforeEach(() => {
    fixture = TestBed.createComponent(CLNChannelOpenTableComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  const connectedCellText = (): string => {
    const cell = fixture.nativeElement.querySelector('td.mat-column-connected');
    return cell ? cell.textContent.trim() : '';
  };

  const renderSingleChannel = (channel: any) => {
    component.displayedColumns = ['connected'];
    component.channels = new MatTableDataSource<any>([channel]);
    fixture.detectChanges();
  };

  // Issue #1606: the connected column must reflect peer_connected (what listpeerchannels
  // returns), not the legacy 'connected' field, so it stays consistent with the detail panel.
  it('should render Connected from peer_connected even when legacy connected is false', () => {
    renderSingleChannel({ peer_connected: true, connected: false });
    expect(connectedCellText()).toBe('Connected');
  });

  it('should render Disconnected from peer_connected even when legacy connected is true', () => {
    renderSingleChannel({ peer_connected: false, connected: true });
    expect(connectedCellText()).toBe('Disconnected');
  });

  it('should keep the actions cell as a table-cell and align its inner wrapper', () => {
    component.displayedColumns = ['connected', 'actions'];
    component.channels = new MatTableDataSource<any>([{ peer_connected: true }]);
    fixture.detectChanges();
    const cell = fixture.nativeElement.querySelector('td.mat-column-actions') as HTMLElement;
    expect(getComputedStyle(cell).display).toBe('table-cell');
    const wrapper = cell.firstElementChild as HTMLElement;
    expect(wrapper.tagName).toBe('SPAN');
    expect(getComputedStyle(wrapper).display).toBe('flex');
    expect(getComputedStyle(wrapper).justifyContent).toMatch(/^(?:flex|flow)-end$/);
    expect(getComputedStyle(wrapper).alignItems).toBe('center');
  });

  describe('closing a channel', () => {
    const CHANNEL = { id: '02' + 'cd'.repeat(32), channel_id: 'f'.repeat(64), short_channel_id: '103x1x0', alias: 'bob' };
    let dispatchSpy: jasmine.Spy;

    const confirmationAnswers = (confirmed: boolean) => {
      (<any>TestBed.inject(RTLEffects)).closeConfirm = of(confirmed);
      dispatchSpy = spyOn(TestBed.inject(Store), 'dispatch');
    };

    const dispatched = (type: string) => dispatchSpy.calls.allArgs().map((args) => args[0]).filter((action) => action.type === type);

    it('should ask before closing, naming the channel by its alias and short channel id', () => {
      confirmationAnswers(false);
      component.onChannelClose(CHANNEL);

      expect(dispatched(RTLActions.OPEN_CONFIRMATION).map((action) => action.payload.data)).toEqual([
        { type: AlertTypeEnum.CONFIRM, alertTitle: 'Close Channel', titleMessage: 'Closing channel: bob (103x1x0)', noBtnText: 'Cancel', yesBtnText: 'Close Channel' }
      ]);
    });

    it('should name a channel that has neither an alias nor a short channel id by its channel id', () => {
      confirmationAnswers(false);
      component.onChannelClose({ id: CHANNEL.id, channel_id: CHANNEL.channel_id });

      expect(dispatched(RTLActions.OPEN_CONFIRMATION)[0].payload.data.titleMessage).toBe('Closing channel: ' + CHANNEL.channel_id);
    });

    it('should close the channel cooperatively once the close is confirmed', () => {
      confirmationAnswers(true);
      component.onChannelClose(CHANNEL);

      expect(dispatched(CLNActions.CLOSE_CHANNEL_CLN)).toEqual([closeChannel({ payload: { id: CHANNEL.id, channelId: CHANNEL.channel_id, force: false } })]);
    });

    it('should leave the channel open when the close is cancelled', () => {
      confirmationAnswers(false);
      component.onChannelClose(CHANNEL);

      expect(dispatched(CLNActions.CLOSE_CHANNEL_CLN)).toEqual([]);
    });
  });

  afterEach(() => {
    TestBed.resetTestingModule();
  });
});
