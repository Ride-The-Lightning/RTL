import { waitForAsync, ComponentFixture, TestBed } from '@angular/core/testing';
import { Subject } from 'rxjs';
import { Store, StoreModule } from '@ngrx/store';
import { EffectsModule } from '@ngrx/effects';
import { BrowserAnimationsModule } from '@angular/platform-browser/animations';

import { RootReducer } from '../../../store/rtl.reducers';
import { LNDReducer } from '../../../lnd/store/lnd.reducers';
import { CLNReducer } from '../../../cln/store/cln.reducers';
import { ECLReducer } from '../../../eclair/store/ecl.reducers';
import { CommonService } from '../../../shared/services/common.service';
import { LoggerService } from '../../../shared/services/logger.service';
import { DataService } from '../../../shared/services/data.service';
import { SharedModule } from '../../../shared/shared.module';
import { RTLEffects } from '../../../store/rtl.effects';
import { RTLActions } from '../../../shared/services/consts-enums-functions';
import { mockCLEffects, mockDataService, mockLoggerService, mockECLEffects, mockLNDEffects, mockRTLEffects } from '../../../shared/test-helpers/mock-services';
import { LightningInvoicesComponent } from './lightning-invoices.component';
import { cancelInvoice, setInvoices } from '../../store/lnd.actions';

describe('LightningInvoicesComponent: cancelling an invoice', () => {
  const invoice = { r_hash: 'ab'.repeat(32), payment_request: 'lnbcrt10u1test', value: '1000', memo: 'coffee', creation_date: 1700000000, state: 'OPEN' };
  let component: LightningInvoicesComponent;
  let fixture: ComponentFixture<LightningInvoicesComponent>;
  let closeConfirm: Subject<any>;
  let dispatchSpy: jasmine.Spy;

  beforeEach(waitForAsync(() => {
    TestBed.configureTestingModule({
      declarations: [LightningInvoicesComponent],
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
    fixture = TestBed.createComponent(LightningInvoicesComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
    closeConfirm = new Subject<any>();
    (<any>TestBed.inject(RTLEffects)).closeConfirm = closeConfirm;
  });

  // The entries of the Actions menu in the row of an invoice that is in the given state.
  const rowActionsFor = (state: string): string[] => {
    TestBed.inject(Store).dispatch(setInvoices({ payload: { invoices: [{ ...invoice, state: state }], total_invoices: 1 } }));
    fixture.detectChanges();
    const trigger: HTMLElement = fixture.nativeElement.querySelector('tr.mat-mdc-row td.mat-column-actions .mat-mdc-select-trigger');
    trigger.click();
    fixture.detectChanges();
    return Array.from(document.querySelectorAll('.cdk-overlay-container mat-option')).map((option) => option.textContent.trim());
  };
  const dispatched = (type: string) => dispatchSpy.calls.allArgs().map(([action]) => action).filter((action) => action.type === type);

  ['OPEN', 'ACCEPTED'].forEach((state) => {
    it('should offer to cancel an invoice that is ' + state + ' in the Actions menu of its row', () => {
      expect(rowActionsFor(state)).toEqual(['View Info', 'Refresh', 'Cancel Invoice']);
    });
  });

  ['SETTLED', 'CANCELED'].forEach((state) => {
    it('should not offer to cancel an invoice that is ' + state, () => {
      expect(rowActionsFor(state)).toEqual(['View Info', 'Refresh']);
    });
  });

  // LND reports PENDING_SETTLE while a paid invoice's HTLCs are still being collected.
  it('should show a status for an invoice that is PENDING_SETTLE', () => {
    TestBed.inject(Store).dispatch(setInvoices({ payload: { invoices: [{ ...invoice, state: 'PENDING_SETTLE' }], total_invoices: 1 } }));
    fixture.detectChanges();
    const dot: HTMLElement = fixture.nativeElement.querySelector('tr.mat-mdc-row td.mat-column-state .dot');
    expect(dot).not.toBeNull();
    expect(dot.classList).toContain('yellow');
  });

  it('should not offer to cancel an invoice that is PENDING_SETTLE', () => {
    expect(rowActionsFor('PENDING_SETTLE')).toEqual(['View Info', 'Refresh']);
  });

  it('should ask before it cancels the invoice, naming the invoice', () => {
    dispatchSpy = spyOn(TestBed.inject(Store), 'dispatch');
    component.onCancelInvoice(invoice);

    const confirmations = dispatched(RTLActions.OPEN_CONFIRMATION);
    expect(confirmations.length).toBe(1);
    expect(confirmations[0].payload.data.titleMessage).toBe('Cancel the invoice "coffee" for 1,000 Sats? It can not be paid after that.');
    expect(dispatched(cancelInvoice.type).length).toBe(0);
  });

  it('should cancel the invoice once that is confirmed', () => {
    dispatchSpy = spyOn(TestBed.inject(Store), 'dispatch');
    component.onCancelInvoice(invoice);
    closeConfirm.next(true);

    expect(dispatched(cancelInvoice.type)).toEqual([cancelInvoice({ payload: { invoice: invoice } })]);
  });

  it('should leave the invoice as it is when that is declined', () => {
    dispatchSpy = spyOn(TestBed.inject(Store), 'dispatch');
    component.onCancelInvoice(invoice);
    closeConfirm.next(false);

    expect(dispatched(cancelInvoice.type).length).toBe(0);
  });

  afterEach(() => {
    TestBed.resetTestingModule();
  });
});
