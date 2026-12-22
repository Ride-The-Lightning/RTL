import { waitForAsync, ComponentFixture, TestBed } from '@angular/core/testing';
import { RouterTestingModule } from '@angular/router/testing';
import { Store, StoreModule } from '@ngrx/store';
import { OverlayContainer } from '@angular/cdk/overlay';

import { RootReducer } from '../../../../../store/rtl.reducers';
import { LNDReducer } from '../../../../../lnd/store/lnd.reducers';
import { CLNReducer } from '../../../../../cln/store/cln.reducers';
import { ECLReducer } from '../../../../../eclair/store/ecl.reducers';
import { CommonService } from '../../../../../shared/services/common.service';
import { LoggerService } from '../../../../../shared/services/logger.service';
import { LoopService } from '../../../../../shared/services/loop.service';

import { ChannelOpenTableComponent } from './channel-open-table.component';
import { SharedModule } from '../../../../../shared/shared.module';
import { mockDataService, mockLoggerService, mockLNDEffects, mockRTLEffects, mockRouter } from '../../../../../shared/test-helpers/mock-services';
import { RTLEffects } from '../../../../../store/rtl.effects';
import { LNDEffects } from '../../../../store/lnd.effects';
import { BrowserAnimationsModule } from '@angular/platform-browser/animations';
import { DataService } from '../../../../../shared/services/data.service';
import { Router } from '@angular/router';
import { RTLState } from '../../../../../store/rtl.state';
import { openAlert, setSelectedNodeSettings } from '../../../../../store/rtl.actions';
import { fetchChannels, setChannels } from '../../../../store/lnd.actions';
import { CloseChannelComponent } from '../../close-channel-modal/close-channel.component';
import { mockRTLStoreState } from '../../../../../shared/test-helpers/test-data';

describe('ChannelOpenTableComponent', () => {
  let component: ChannelOpenTableComponent;
  let fixture: ComponentFixture<ChannelOpenTableComponent>;

  beforeEach(waitForAsync(() => {
    TestBed.configureTestingModule({
      declarations: [ChannelOpenTableComponent],
      imports: [
        BrowserAnimationsModule,
        SharedModule,
        RouterTestingModule,
        StoreModule.forRoot({ root: RootReducer, lnd: LNDReducer, cln: CLNReducer, ecl: ECLReducer }, { runtimeChecks: { strictStateImmutability: false, strictActionImmutability: false } })
      ],
      providers: [
        CommonService, LoopService,
        { provide: Router, useClass: mockRouter },
        { provide: LoggerService, useClass: mockLoggerService },
        { provide: DataService, useClass: mockDataService },
        { provide: RTLEffects, useClass: mockRTLEffects },
        { provide: LNDEffects, useClass: mockLNDEffects }
      ]
    }).
      compileComponents();
  }));

  beforeEach(() => {
    fixture = TestBed.createComponent(ChannelOpenTableComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  describe('the Actions menu of a channel row', () => {
    const openRowActions = (swapServerUrl: string): string[] => {
      const store: Store<RTLState> = TestBed.inject(Store);
      const selNode = JSON.parse(JSON.stringify(mockRTLStoreState.root.selNode));
      selNode.settings.swapServerUrl = swapServerUrl;
      store.dispatch(setSelectedNodeSettings({ payload: selNode }));
      store.dispatch(setChannels({ payload: [{ chan_id: '1', channel_point: 'txid:0', remote_alias: 'bob', active: true, capacity: 1000, local_balance: 600, remote_balance: 400 }] }));
      fixture.detectChanges();
      fixture.nativeElement.querySelector('tr.mat-mdc-row td.mat-column-actions .mat-mdc-select-trigger').click();
      fixture.detectChanges();
      const overlay: HTMLElement = TestBed.inject(OverlayContainer).getContainerElement();
      return Array.from(overlay.querySelectorAll('mat-option')).map((option) => option.textContent?.trim() || '');
    };

    it('should offer Loop Out when the node has a swap server', () => {
      expect(openRowActions('https://127.0.0.1:8081')).toContain('Loop Out');
    });

    it('should not offer Loop Out when the node has no swap server', () => {
      const actions = openRowActions('');
      expect(actions).toContain('Close Channel');
      expect(actions).not.toContain('Loop Out');
    });

    it('should not offer Loop Out when the swap server is only blanks', () => {
      const actions = openRowActions('   ');
      expect(actions).toContain('Close Channel');
      expect(actions).not.toContain('Loop Out');
    });
  });

  describe('closing a channel', () => {
    it('should fetch the latest channel information, then open the close dialog for an active channel', () => {
      const dispatchSpy = spyOn(TestBed.inject(Store), 'dispatch');
      const channel = { chan_id: '123', channel_point: 'a'.repeat(64) + ':0', active: true };
      component.onChannelClose(channel);

      expect(dispatchSpy.calls.allArgs().map((args) => args[0])).toEqual([
        fetchChannels(),
        openAlert({ payload: { data: { channel: channel, component: CloseChannelComponent } } })
      ]);
    });

    it('should open the close dialog for an inactive channel without fetching the channels', () => {
      const dispatchSpy = spyOn(TestBed.inject(Store), 'dispatch');
      const channel = { chan_id: '123', channel_point: 'a'.repeat(64) + ':0', active: false };
      component.onChannelClose(channel);

      expect(dispatchSpy.calls.allArgs().map((args) => args[0])).toEqual([openAlert({ payload: { data: { channel: channel, component: CloseChannelComponent } } })]);
    });
  });

  afterEach(() => {
    TestBed.resetTestingModule();
  });
});
