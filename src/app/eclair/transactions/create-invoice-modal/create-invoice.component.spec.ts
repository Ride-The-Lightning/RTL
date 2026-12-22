import { waitForAsync, ComponentFixture, TestBed } from '@angular/core/testing';
import { DecimalPipe } from '@angular/common';
import { MatDialogRef, MAT_DIALOG_DATA } from '@angular/material/dialog';
import { BrowserAnimationsModule } from '@angular/platform-browser/animations';
import { EffectsModule } from '@ngrx/effects';
import { Store, StoreModule } from '@ngrx/store';

import { RootReducer } from '../../../store/rtl.reducers';
import { LNDReducer } from '../../../lnd/store/lnd.reducers';
import { CLNReducer } from '../../../cln/store/cln.reducers';
import { ECLReducer } from '../../../eclair/store/ecl.reducers';
import { CommonService } from '../../../shared/services/common.service';
import { DataService } from '../../../shared/services/data.service';
import { SharedModule } from '../../../shared/shared.module';
import { APICallStatusEnum, DEFAULT_INVOICE_EXPIRY, ECLActions, TimeUnitEnum } from '../../../shared/services/consts-enums-functions';
import { createInvoice, updateECLAPICallStatus } from '../../store/ecl.actions';
import { mockCLEffects, mockDataService, mockECLEffects, mockLNDEffects, mockMatDialogRef, mockRTLEffects } from '../../../shared/test-helpers/mock-services';

import { ECLCreateInvoiceComponent } from './create-invoice.component';

describe('ECLCreateInvoiceComponent', () => {
  let component: ECLCreateInvoiceComponent;
  let fixture: ComponentFixture<ECLCreateInvoiceComponent>;

  beforeEach(waitForAsync(() => {
    TestBed.configureTestingModule({
      declarations: [ECLCreateInvoiceComponent],
      imports: [
        BrowserAnimationsModule,
        SharedModule,
        StoreModule.forRoot({ root: RootReducer, lnd: LNDReducer, cln: CLNReducer, ecl: ECLReducer }),
        EffectsModule.forRoot([mockRTLEffects, mockLNDEffects, mockCLEffects, mockECLEffects])
      ],
      providers: [
        CommonService,
        DecimalPipe,
        { provide: DataService, useClass: mockDataService },
        { provide: MatDialogRef, useClass: mockMatDialogRef },
        { provide: MAT_DIALOG_DATA, useValue: { pageSize: 10 } }
      ]
    }).
      compileComponents();
  }));

  beforeEach(() => {
    fixture = TestBed.createComponent(ECLCreateInvoiceComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  const setInput = (name: string, value: string) => {
    const input: HTMLInputElement = fixture.nativeElement.querySelector('input[name="' + name + '"]');
    input.value = value;
    input.dispatchEvent(new Event('input'));
  };

  const clickButton = (label: string) => {
    Array.from<HTMLButtonElement>(fixture.nativeElement.querySelectorAll('button')).find((button) => button.textContent.trim() === label).click();
  };

  const createdInvoices = (dispatchSpy: jasmine.Spy) => dispatchSpy.calls.allArgs().map((args) => args[0]).filter((action) => action.type === ECLActions.CREATE_INVOICE_ECL);

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  it('should show the amount in the other currency when it changes without a key press', async () => {
    component.selNode = <any>{ settings: { fiatConversion: true, currencyUnits: ['Sats', 'BTC', 'USD'] } };
    await fixture.whenStable();
    const input: HTMLInputElement = fixture.nativeElement.querySelector('input[name="invValue"]');
    input.value = '10000';
    input.dispatchEvent(new Event('input'));
    // 10,000 Sats at the mocked rate of 33,438.82 USD per BTC.
    expect(component.invoiceValueHint).toBe('3.34 USD');
  });

  it('should create the invoice entered in the form, with its amount in msat', async () => {
    const dispatchSpy = spyOn(TestBed.inject(Store), 'dispatch');
    await fixture.whenStable();
    setInput('description', 'Coffee');
    setInput('invValue', '25000');
    setInput('exp', '600');
    clickButton('Create Invoice');

    expect(createdInvoices(dispatchSpy)).toEqual([createInvoice({ payload: { description: 'Coffee', expireIn: 600, amountMsat: 25000000 } })]);
  });

  it('should not create an invoice without a description', () => {
    const dispatchSpy = spyOn(TestBed.inject(Store), 'dispatch');
    component.description = '';
    component.invoiceValue = 25000;

    expect(component.onAddInvoice({})).toBe(true);
    expect(createdInvoices(dispatchSpy)).toEqual([]);
  });

  it('should leave the amount out of an invoice for any amount', () => {
    const dispatchSpy = spyOn(TestBed.inject(Store), 'dispatch');
    component.description = 'Donation';
    component.invoiceValue = null;
    component.onAddInvoice({});

    expect(createdInvoices(dispatchSpy)[0].payload).toEqual({ description: 'Donation', expireIn: DEFAULT_INVOICE_EXPIRY });
  });

  it('should create the invoice with its expiry in seconds, whatever unit it was entered in', () => {
    const dispatchSpy = spyOn(TestBed.inject(Store), 'dispatch');
    component.description = 'Coffee';
    component.expiry = 2;
    component.selTimeUnit = TimeUnitEnum.HOURS;
    component.onAddInvoice({});
    component.selTimeUnit = TimeUnitEnum.DAYS;
    component.onAddInvoice({});

    expect(createdInvoices(dispatchSpy).map((action) => action.payload.expireIn)).toEqual([7200, 172800]);
  });

  it('should keep the expiry the same length of time when its unit changes', () => {
    component.expiry = 7200;
    component.onTimeUnitChange({ value: TimeUnitEnum.HOURS });
    expect(component.expiry).toBe(2);
    expect(component.selTimeUnit).toBe(TimeUnitEnum.HOURS);

    component.onTimeUnitChange({ value: TimeUnitEnum.MINS });
    expect(component.expiry).toBe(120);
  });

  it('should close once the invoice is created', () => {
    const closeSpy = spyOn(component.dialogRef, 'close');
    TestBed.inject(Store).dispatch(updateECLAPICallStatus({ payload: { action: 'CreateInvoice', status: APICallStatusEnum.COMPLETED } }));

    expect(closeSpy).toHaveBeenCalled();
  });

  it('should stay open and show why the node refused the invoice', () => {
    const closeSpy = spyOn(component.dialogRef, 'close');
    TestBed.inject(Store).dispatch(updateECLAPICallStatus({ payload: { action: 'CreateInvoice', status: APICallStatusEnum.ERROR, message: 'Create Invoice Failed.' } }));
    fixture.detectChanges();

    expect(closeSpy).not.toHaveBeenCalled();
    expect(fixture.nativeElement.querySelector('.alert-danger').textContent).toContain('Create Invoice Failed.');
  });

  it('should leave the dialog alone when another call completes or fails', () => {
    const closeSpy = spyOn(component.dialogRef, 'close');
    const store = TestBed.inject(Store);
    store.dispatch(updateECLAPICallStatus({ payload: { action: 'FetchInvoices', status: APICallStatusEnum.COMPLETED } }));
    store.dispatch(updateECLAPICallStatus({ payload: { action: 'FetchInvoices', status: APICallStatusEnum.ERROR, message: 'Fetching Invoices Failed.' } }));

    expect(closeSpy).not.toHaveBeenCalled();
    expect(component.invoiceError).toBe('');
  });

  it('should empty the form and drop the last error with Clear Field', async () => {
    await fixture.whenStable();
    setInput('description', 'Coffee');
    setInput('invValue', '25000');
    setInput('exp', '600');
    component.invoiceError = 'Create Invoice Failed.';
    fixture.detectChanges();

    clickButton('Clear Field');
    fixture.detectChanges();

    ['description', 'invValue', 'exp'].forEach((name) => expect(fixture.nativeElement.querySelector('input[name="' + name + '"]').value).toBe(''));
    expect(component.invoiceValue).toBeNull();
    expect(component.expiry).toBeNull();
    expect(component.invoiceValueHint).toBe('');
    expect(fixture.nativeElement.querySelector('.alert-danger')).toBeNull();
  });

  afterEach(() => {
    TestBed.resetTestingModule();
  });
});
