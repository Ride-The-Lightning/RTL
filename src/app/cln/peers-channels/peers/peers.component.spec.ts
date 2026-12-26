import { waitForAsync, ComponentFixture, TestBed } from '@angular/core/testing';
import { Store, StoreModule } from '@ngrx/store';

import { RootReducer } from '../../../store/rtl.reducers';
import { LNDReducer } from '../../../lnd/store/lnd.reducers';
import { CLNReducer } from '../../../cln/store/cln.reducers';
import { setUTXOBalances } from '../../../cln/store/cln.actions';
import { ECLReducer } from '../../../eclair/store/ecl.reducers';
import { CommonService } from '../../../shared/services/common.service';
import { LoggerService } from '../../../shared/services/logger.service';

import { CLNPeersComponent } from './peers.component';
import { mockCLEffects, mockDataService, mockLoggerService, mockECLEffects, mockLNDEffects, mockRTLEffects } from '../../../shared/test-helpers/mock-services';
import { EffectsModule } from '@ngrx/effects';
import { RTLEffects } from '../../../store/rtl.effects';
import { SharedModule } from '../../../shared/shared.module';
import { BrowserAnimationsModule } from '@angular/platform-browser/animations';
import { DataService } from '../../../shared/services/data.service';

describe('CLNPeersComponent', () => {
  let component: CLNPeersComponent;
  let fixture: ComponentFixture<CLNPeersComponent>;

  beforeEach(waitForAsync(() => {
    TestBed.configureTestingModule({
      declarations: [CLNPeersComponent],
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
        { provide: RTLEffects, useClass: mockRTLEffects }
      ]
    }).
      compileComponents();
  }));

  beforeEach(() => {
    fixture = TestBed.createComponent(CLNPeersComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  it('should offer only confirmed, unreserved funds when opening a channel', () => {
    const store = TestBed.inject(Store);
    const spendable = { txid: 'b', output: 0, status: 'confirmed', reserved: false, amount_msat: 4000000 };
    store.dispatch(setUTXOBalances({
      payload: {
        utxos: [
          { txid: 'a', output: 0, status: 'confirmed', reserved: true, amount_msat: 6000000 },
          spendable,
          { txid: 'c', output: 1, status: 'unconfirmed', reserved: false, amount_msat: 5000000 }
        ],
        balance: { totalBalance: 9000, confBalance: 4000, unconfBalance: 5000 },
        localRemoteBalance: { localBalance: 0, remoteBalance: 0 }
      }
    }));
    const dispatch = spyOn(store, 'dispatch');
    component.onOpenChannel({ id: 'peer' });
    const message = (dispatch.calls.mostRecent().args[0] as any).payload.data.message;
    expect(message.balance).toBe(4000);
    expect(message.utxos).toEqual([spendable]);
  });

  afterEach(() => {
    TestBed.resetTestingModule();
  });
});
