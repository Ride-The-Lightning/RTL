import { waitForAsync, ComponentFixture, TestBed } from '@angular/core/testing';
import { RouterTestingModule } from '@angular/router/testing';
import { MatDialogRef, MAT_DIALOG_DATA } from '@angular/material/dialog';
import { StoreModule } from '@ngrx/store';
import { of } from 'rxjs';

import { RootReducer } from '../../../../../store/rtl.reducers';
import { LNDReducer } from '../../../../../lnd/store/lnd.reducers';
import { CLNReducer } from '../../../../../cln/store/cln.reducers';
import { ECLReducer } from '../../../../../eclair/store/ecl.reducers';
import { CommonService } from '../../../../../shared/services/common.service';
import { LoggerService } from '../../../../../shared/services/logger.service';
import { LoopService } from '../../../../../shared/services/loop.service';

import { LoopModalComponent } from './loop-modal.component';
import { SharedModule } from '../../../../shared.module';
import { mockDataService, mockLoggerService, mockLoopService, mockMatDialogRef } from '../../../../test-helpers/mock-services';
import { BrowserAnimationsModule } from '@angular/platform-browser/animations';
import { DataService } from '../../../../services/data.service';

describe('LoopModalComponent', () => {
  let component: LoopModalComponent;
  let fixture: ComponentFixture<LoopModalComponent>;

  beforeEach(waitForAsync(() => {
    TestBed.configureTestingModule({
      declarations: [LoopModalComponent],
      imports: [
        BrowserAnimationsModule,
        SharedModule,
        RouterTestingModule,
        StoreModule.forRoot({ root: RootReducer, lnd: LNDReducer, cln: CLNReducer, ecl: ECLReducer })
      ],
      providers: [
        CommonService,
        { provide: LoggerService, useClass: mockLoggerService },
        { provide: DataService, useClass: mockDataService },
        { provide: LoopService, useClass: mockLoopService },
        { provide: MatDialogRef, useClass: mockMatDialogRef },
        { provide: MAT_DIALOG_DATA, useValue: { channel: {}, minQuote: {}, maxQuote: {}, direction: '' } }
      ]
    }).
      compileComponents();
  }));

  beforeEach(() => {
    fixture = TestBed.createComponent(LoopModalComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  describe('Loop Out prepay routing fee limit', () => {
    const loopOutWith = (prepayAmtSat: string, routingFeePercent: number) => {
      const loopOutSpy = spyOn(TestBed.inject(LoopService), 'loopOut').and.returnValue(<any>of({}));
      component.quote = { amount: 500000, swap_fee_sat: '1250', htlc_sweep_fee_sat: '7000', prepay_amt_sat: prepayAmtSat };
      component.inputFormGroup.patchValue({ amount: 500000, sweepConfTarget: 6, routingFeePercent: routingFeePercent });
      component.onLoop();
      expect(loopOutSpy).toHaveBeenCalledTimes(1);
      const [, , , , , prepayRoutingFee, prepayAmt] = loopOutSpy.calls.mostRecent().args;
      expect(prepayAmt).toBe(+prepayAmtSat);
      return prepayRoutingFee;
    };

    it('should be 10 Sats plus the routing fee percentage of the quoted prepay amount', () => {
      expect(loopOutWith('30000', 2)).toBe(610);
    });

    it('should follow a different quoted prepay amount', () => {
      expect(loopOutWith('1337', 2)).toBe(36);
    });

    it('should follow the routing fee percentage entered on the form', () => {
      expect(loopOutWith('30000', 5)).toBe(1510);
    });
  });

  afterEach(() => {
    TestBed.resetTestingModule();
  });
});
