import { waitForAsync, ComponentFixture, TestBed } from '@angular/core/testing';
import { BrowserAnimationsModule } from '@angular/platform-browser/animations';
import { RouterTestingModule } from '@angular/router/testing';
import { Store, StoreModule } from '@ngrx/store';
import { of } from 'rxjs';

import { RootReducer } from '../../../../../store/rtl.reducers';
import { LNDReducer } from '../../../../../lnd/store/lnd.reducers';
import { CLNReducer } from '../../../../../cln/store/cln.reducers';
import { ECLReducer } from '../../../../store/ecl.reducers';
import { CommonService } from '../../../../../shared/services/common.service';
import { LoggerService } from '../../../../../shared/services/logger.service';

import { ECLChannelOpenTableComponent } from './channel-open-table.component';
import { closeChannel } from '../../../../store/ecl.actions';
import { AlertTypeEnum, ECLActions, RTLActions } from '../../../../../shared/services/consts-enums-functions';
import { mockDataService, mockLoggerService, mockRouter, mockRTLEffects } from '../../../../../shared/test-helpers/mock-services';
import { RTLEffects } from '../../../../../store/rtl.effects';
import { SharedModule } from '../../../../../shared/shared.module';
import { DataService } from '../../../../../shared/services/data.service';
import { Router } from '@angular/router';
import { MatTableDataSource } from '@angular/material/table';

describe('ECLChannelOpenTableComponent', () => {
  let component: ECLChannelOpenTableComponent;
  let fixture: ComponentFixture<ECLChannelOpenTableComponent>;

  beforeEach(waitForAsync(() => {
    TestBed.configureTestingModule({
      declarations: [ECLChannelOpenTableComponent],
      imports: [
        BrowserAnimationsModule,
        SharedModule,
        RouterTestingModule,
        StoreModule.forRoot({ root: RootReducer, lnd: LNDReducer, cln: CLNReducer, ecl: ECLReducer })
      ],
      providers: [
        CommonService,
        { provide: Router, useClass: mockRouter },
        { provide: LoggerService, useClass: mockLoggerService },
        { provide: DataService, useClass: mockDataService },
        { provide: RTLEffects, useClass: mockRTLEffects }
      ]

    }).
      compileComponents();
  }));

  beforeEach(() => {
    fixture = TestBed.createComponent(ECLChannelOpenTableComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  it('should keep the actions cell as a table-cell and align its inner wrapper', () => {
    component.displayedColumns = ['alias', 'actions'];
    component.channels = new MatTableDataSource<any>([{ alias: 'bob' }]);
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
    const CHANNEL = { nodeId: '03' + 'ef'.repeat(32), channelId: 'f'.repeat(64), shortChannelId: '103x1x0', alias: 'bob' };
    let dispatchSpy: jasmine.Spy;

    const confirmationAnswers = (confirmed: boolean) => {
      (<any>TestBed.inject(RTLEffects)).closeConfirm = of(confirmed);
      dispatchSpy = spyOn(TestBed.inject(Store), 'dispatch');
    };

    const dispatched = (type: string) => dispatchSpy.calls.allArgs().map((args) => args[0]).filter((action) => action.type === type);

    it('should ask before closing, naming the channel by its alias and short channel id', () => {
      confirmationAnswers(false);
      component.onChannelClose(CHANNEL, false);

      expect(dispatched(RTLActions.OPEN_CONFIRMATION).map((action) => action.payload.data)).toEqual([
        { type: AlertTypeEnum.CONFIRM, alertTitle: 'Close Channel', titleMessage: 'Closing channel: bob (103x1x0)', noBtnText: 'Cancel', yesBtnText: 'Close Channel' }
      ]);
    });

    it('should ask before force closing, and say that it is a force close', () => {
      confirmationAnswers(false);
      component.onChannelClose({ nodeId: CHANNEL.nodeId, channelId: CHANNEL.channelId }, true);

      expect(dispatched(RTLActions.OPEN_CONFIRMATION).map((action) => action.payload.data)).toEqual([
        { type: AlertTypeEnum.CONFIRM, alertTitle: 'Force Close Channel', titleMessage: 'Force closing channel: ' + CHANNEL.channelId, noBtnText: 'Cancel', yesBtnText: 'Force Close' }
      ]);
    });

    it('should close the channel cooperatively once the close is confirmed', () => {
      confirmationAnswers(true);
      component.onChannelClose(CHANNEL, false);

      expect(dispatched(ECLActions.CLOSE_CHANNEL_ECL)).toEqual([closeChannel({ payload: { channelId: CHANNEL.channelId, force: false } })]);
    });

    it('should force close the channel once the force close is confirmed', () => {
      confirmationAnswers(true);
      component.onChannelClose(CHANNEL, true);

      expect(dispatched(ECLActions.CLOSE_CHANNEL_ECL)).toEqual([closeChannel({ payload: { channelId: CHANNEL.channelId, force: true } })]);
    });

    it('should leave the channel open when the close is cancelled', () => {
      confirmationAnswers(false);
      component.onChannelClose(CHANNEL, true);

      expect(dispatched(ECLActions.CLOSE_CHANNEL_ECL)).toEqual([]);
    });
  });

  afterEach(() => {
    TestBed.resetTestingModule();
  });
});
