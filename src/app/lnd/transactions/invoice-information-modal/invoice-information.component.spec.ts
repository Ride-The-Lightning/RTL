import { waitForAsync, ComponentFixture, TestBed } from '@angular/core/testing';
import { MatDialogRef, MAT_DIALOG_DATA } from '@angular/material/dialog';
import { Store, StoreModule } from '@ngrx/store';
import { Subject } from 'rxjs';

import { RootReducer } from '../../../store/rtl.reducers';
import { LNDReducer } from '../../../lnd/store/lnd.reducers';
import { CLNReducer } from '../../../cln/store/cln.reducers';
import { ECLReducer } from '../../../eclair/store/ecl.reducers';
import { CommonService } from '../../../shared/services/common.service';
import { LoggerService } from '../../../shared/services/logger.service';

import { InvoiceInformationComponent } from './invoice-information.component';
import { mockDataService, mockLoggerService, mockMatDialogRef, mockRTLEffects } from '../../../shared/test-helpers/mock-services';
import { SharedModule } from '../../../shared/shared.module';
import { DataService } from '../../../shared/services/data.service';
import { RTLEffects } from '../../../store/rtl.effects';
import { RTLActions } from '../../../shared/services/consts-enums-functions';
import { cancelInvoice } from '../../store/lnd.actions';

describe('InvoiceInformationComponent', () => {
  let component: InvoiceInformationComponent;
  let fixture: ComponentFixture<InvoiceInformationComponent>;

  beforeEach(waitForAsync(() => {
    TestBed.configureTestingModule({
      declarations: [InvoiceInformationComponent],
      imports: [
        SharedModule,
        StoreModule.forRoot({ root: RootReducer, lnd: LNDReducer, cln: CLNReducer, ecl: ECLReducer })
      ],
      providers: [
        CommonService,
        { provide: LoggerService, useClass: mockLoggerService },
        { provide: DataService, useClass: mockDataService },
        { provide: RTLEffects, useClass: mockRTLEffects },
        { provide: MatDialogRef, useClass: mockMatDialogRef },
        { provide: MAT_DIALOG_DATA, useValue: { invoice: {} } }
      ]
    }).
      compileComponents();
  }));

  beforeEach(() => {
    fixture = TestBed.createComponent(InvoiceInformationComponent);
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

describe('InvoiceInformationComponent: cancelling the invoice', () => {
  const invoice = { r_hash: 'ab'.repeat(32), payment_request: 'lnbcrt10u1test', value: '1000', memo: 'test', state: 'OPEN' };
  let fixture: ComponentFixture<InvoiceInformationComponent>;
  let confirmed: Subject<boolean>;
  let dispatchSpy: jasmine.Spy;

  const openModalFor = (state: string) => {
    confirmed = new Subject();
    TestBed.configureTestingModule({
      declarations: [InvoiceInformationComponent],
      imports: [
        SharedModule,
        StoreModule.forRoot({ root: RootReducer, lnd: LNDReducer, cln: CLNReducer, ecl: ECLReducer })
      ],
      providers: [
        CommonService,
        { provide: LoggerService, useClass: mockLoggerService },
        { provide: DataService, useClass: mockDataService },
        { provide: RTLEffects, useValue: { closeConfirm: confirmed } },
        { provide: MatDialogRef, useClass: mockMatDialogRef },
        { provide: MAT_DIALOG_DATA, useValue: { invoice: { ...invoice, state: state } } }
      ]
    });
    fixture = TestBed.createComponent(InvoiceInformationComponent);
    dispatchSpy = spyOn(TestBed.inject(Store), 'dispatch').and.callThrough();
    fixture.detectChanges();
    // The button is next to the state of the invoice, which the advanced part shows.
    fixture.componentInstance.onShowAdvanced();
    fixture.detectChanges();
  };
  const cancelButton = (): HTMLButtonElement | undefined => Array.from<HTMLButtonElement>(fixture.nativeElement.querySelectorAll('button')).
    find((button) => button.textContent.trim() === 'Cancel Invoice');
  const dispatched = (type: string) => dispatchSpy.calls.allArgs().map(([action]) => action).filter((action) => action.type === type);

  ['OPEN', 'ACCEPTED'].forEach((state) => {
    it('should offer to cancel an invoice that is ' + state, () => {
      openModalFor(state);
      expect(cancelButton()).toBeDefined();
    });
  });

  ['SETTLED', 'CANCELED'].forEach((state) => {
    it('should not offer to cancel an invoice that is ' + state, () => {
      openModalFor(state);
      expect(cancelButton()).toBeUndefined();
    });
  });

  it('should ask before it cancels the invoice', () => {
    openModalFor('OPEN');
    cancelButton().click();

    expect(dispatched(RTLActions.OPEN_CONFIRMATION).length).toBe(1);
    expect(dispatched(RTLActions.OPEN_CONFIRMATION)[0].payload.data.alertTitle).toBe('Cancel Invoice');
    expect(dispatched(cancelInvoice.type).length).toBe(0);
  });

  it('should cancel the invoice once that is confirmed', () => {
    openModalFor('OPEN');
    cancelButton().click();
    confirmed.next(true);

    expect(dispatched(cancelInvoice.type)).toEqual([cancelInvoice({ payload: { invoice: { ...invoice, state: 'OPEN' } } })]);
  });

  it('should leave the invoice as it is when that is declined', () => {
    openModalFor('OPEN');
    cancelButton().click();
    confirmed.next(false);

    expect(dispatched(cancelInvoice.type).length).toBe(0);
  });

  it('should no longer offer to cancel once the invoice in the list is cancelled', () => {
    openModalFor('OPEN');
    const store = TestBed.inject(Store);
    store.dispatch({ type: 'SET_INVOICES_LND', payload: { invoices: [{ ...invoice, state: 'CANCELED' }], total_invoices: 1 } });
    fixture.detectChanges();

    expect(cancelButton()).toBeUndefined();
  });

  afterEach(() => {
    TestBed.resetTestingModule();
  });
});
