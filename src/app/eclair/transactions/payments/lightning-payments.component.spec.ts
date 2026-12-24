import { waitForAsync, ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { BrowserAnimationsModule } from '@angular/platform-browser/animations';
import { MatPaginator } from '@angular/material/paginator';
import { Store, StoreModule } from '@ngrx/store';
import { EffectsModule } from '@ngrx/effects';

import { RootReducer } from '../../../store/rtl.reducers';
import { LNDReducer } from '../../../lnd/store/lnd.reducers';
import { CLNReducer } from '../../../cln/store/cln.reducers';
import { ECLReducer } from '../../store/ecl.reducers';
import { CommonService } from '../../../shared/services/common.service';
import { LoggerService } from '../../../shared/services/logger.service';
import { DataService } from '../../../shared/services/data.service';
import { SharedModule } from '../../../shared/shared.module';
import { RTLEffects } from '../../../store/rtl.effects';
import { mockCLEffects, mockDataService, mockLoggerService, mockECLEffects, mockLNDEffects, mockRTLEffects } from '../../../shared/test-helpers/mock-services';
import { fetchPayments } from '../../store/ecl.actions';
import { ECLLightningPaymentsComponent } from './lightning-payments.component';

describe('ECLLightningPaymentsComponent', () => {
  let fixture: ComponentFixture<ECLLightningPaymentsComponent>;
  let dispatchSpy: jasmine.Spy;

  beforeEach(waitForAsync(() => {
    TestBed.configureTestingModule({
      declarations: [ECLLightningPaymentsComponent],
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
    dispatchSpy = spyOn(TestBed.inject(Store), 'dispatch').and.callThrough();
    fixture = TestBed.createComponent(ECLLightningPaymentsComponent);
    fixture.detectChanges();
  });

  const paymentFetches = () => dispatchSpy.calls.allArgs().map(([action]) => action).filter((action: any) => action.type === fetchPayments.type);

  // The routing screens and the reports read the same list from the store: a fetch of one page here would leave them one page too.
  it('asks for every payment when it opens, and for none when its table is paged', () => {
    expect(paymentFetches()).toEqual([fetchPayments({ payload: { count: 1000000, skip: 0 } })]);
    fixture.debugElement.query(By.directive(MatPaginator)).componentInstance.page.emit({ pageIndex: 1, previousPageIndex: 0, pageSize: 10, length: 25 });
    expect(paymentFetches().length).toBe(1);
  });

  afterEach(() => {
    TestBed.resetTestingModule();
  });
});
