import { waitForAsync, ComponentFixture, TestBed } from '@angular/core/testing';
import { DecimalPipe } from '@angular/common';
import { MatDialogRef, MAT_DIALOG_DATA } from '@angular/material/dialog';
import { BrowserAnimationsModule } from '@angular/platform-browser/animations';
import { EffectsModule } from '@ngrx/effects';
import { Store, StoreModule } from '@ngrx/store';

import { RootReducer } from '../../../../store/rtl.reducers';
import { LNDReducer } from '../../../../lnd/store/lnd.reducers';
import { CLNReducer } from '../../../../cln/store/cln.reducers';
import { ECLReducer } from '../../../../eclair/store/ecl.reducers';
import { CommonService } from '../../../../shared/services/common.service';
import { DataService } from '../../../../shared/services/data.service';
import { SharedModule } from '../../../../shared/shared.module';
import { APICallStatusEnum, CLNActions, DEFAULT_INVOICE_EXPIRY, TimeUnitEnum } from '../../../../shared/services/consts-enums-functions';
import { updateCLNAPICallStatus } from '../../../store/cln.actions';
import { mockCLEffects, mockDataService, mockECLEffects, mockLNDEffects, mockMatDialogRef, mockRTLEffects } from '../../../../shared/test-helpers/mock-services';

import { CLNCreateInvoiceComponent } from './create-invoice.component';

describe('CLNCreateInvoiceComponent', () => {
  let component: CLNCreateInvoiceComponent;
  let fixture: ComponentFixture<CLNCreateInvoiceComponent>;

  beforeEach(waitForAsync(() => {
    TestBed.configureTestingModule({
      declarations: [CLNCreateInvoiceComponent],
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
    fixture = TestBed.createComponent(CLNCreateInvoiceComponent);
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

  const savedInvoices = (dispatchSpy: jasmine.Spy) => dispatchSpy.calls.allArgs().map((args) => args[0]).filter((action) => action.type === CLNActions.SAVE_NEW_INVOICE_CLN);

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  it('should show the amount in the other currency when it changes without a key press', async () => {
    component.selNode = <any>{ settings: { fiatConversion: true, currencyUnits: ['Sats', 'BTC', 'USD'] } };
    await fixture.whenStable();
    const input: HTMLInputElement = fixture.nativeElement.querySelector('input[name="invoiceValue"]');
    input.value = '10000';
    input.dispatchEvent(new Event('input'));
    // 10,000 Sats at the mocked rate of 33,438.82 USD per BTC.
    expect(component.invoiceValueHint).toBe('3.34 USD');
  });

  it('should save the invoice entered in the form, with its amount in msat', async () => {
    const dispatchSpy = spyOn(TestBed.inject(Store), 'dispatch');
    await fixture.whenStable();
    setInput('description', 'Coffee');
    setInput('invoiceValue', '25000');
    setInput('expiry', '600');
    clickButton('Create Invoice');

    const saved = savedInvoices(dispatchSpy);
    expect(saved.length).toBe(1);
    expect(saved[0].payload).toEqual({ label: jasmine.stringMatching(/^ulbl[a-z0-9]+$/), amount_msat: 25000000, description: 'Coffee', expiry: 600, exposeprivatechannels: false });
  });

  it('should save an invoice without an amount as one for any amount', () => {
    const dispatchSpy = spyOn(TestBed.inject(Store), 'dispatch');
    component.description = 'Donation';
    component.invoiceValue = null;
    component.onAddInvoice({});

    expect(savedInvoices(dispatchSpy)[0].payload.amount_msat).toBe('any');
  });

  it('should give each invoice a label of its own', () => {
    const dispatchSpy = spyOn(TestBed.inject(Store), 'dispatch');
    component.onAddInvoice({});
    component.onAddInvoice({});

    const labels = savedInvoices(dispatchSpy).map((action) => action.payload.label);
    expect(labels[0]).not.toEqual(labels[1]);
  });

  it('should save the private channels choice', () => {
    const dispatchSpy = spyOn(TestBed.inject(Store), 'dispatch');
    component.private = true;
    component.onAddInvoice({});

    expect(savedInvoices(dispatchSpy)[0].payload.exposeprivatechannels).toBe(true);
  });

  it('should save the expiry in seconds, whatever unit it was entered in', () => {
    const dispatchSpy = spyOn(TestBed.inject(Store), 'dispatch');
    component.expiry = 2;
    component.selTimeUnit = TimeUnitEnum.HOURS;
    component.onAddInvoice({});
    component.selTimeUnit = TimeUnitEnum.DAYS;
    component.onAddInvoice({});

    expect(savedInvoices(dispatchSpy).map((action) => action.payload.expiry)).toEqual([7200, 172800]);
  });

  it('should save an invoice without an expiry with the default one', () => {
    const dispatchSpy = spyOn(TestBed.inject(Store), 'dispatch');
    component.expiry = null;
    component.selTimeUnit = TimeUnitEnum.MINS;
    component.onAddInvoice({});

    expect(savedInvoices(dispatchSpy)[0].payload.expiry).toBe(DEFAULT_INVOICE_EXPIRY);
  });

  it('should keep the expiry the same length of time when its unit changes', () => {
    component.expiry = 7200;
    component.onTimeUnitChange({ value: TimeUnitEnum.HOURS });
    expect(component.expiry).toBe(2);
    expect(component.selTimeUnit).toBe(TimeUnitEnum.HOURS);

    component.onTimeUnitChange({ value: TimeUnitEnum.MINS });
    expect(component.expiry).toBe(120);
  });

  it('should close once the invoice is saved', () => {
    const closeSpy = spyOn(component.dialogRef, 'close');
    TestBed.inject(Store).dispatch(updateCLNAPICallStatus({ payload: { action: 'SaveNewInvoice', status: APICallStatusEnum.COMPLETED } }));

    expect(closeSpy).toHaveBeenCalled();
  });

  it('should stay open and show why the node refused the invoice', () => {
    const closeSpy = spyOn(component.dialogRef, 'close');
    TestBed.inject(Store).dispatch(updateCLNAPICallStatus({ payload: { action: 'SaveNewInvoice', status: APICallStatusEnum.ERROR, message: 'Add Invoice Failed.' } }));
    fixture.detectChanges();

    expect(closeSpy).not.toHaveBeenCalled();
    expect(fixture.nativeElement.querySelector('.alert-danger').textContent).toContain('Add Invoice Failed.');
  });

  it('should leave the dialog alone when another call completes or fails', () => {
    const closeSpy = spyOn(component.dialogRef, 'close');
    const store = TestBed.inject(Store);
    store.dispatch(updateCLNAPICallStatus({ payload: { action: 'FetchInvoices', status: APICallStatusEnum.COMPLETED } }));
    store.dispatch(updateCLNAPICallStatus({ payload: { action: 'FetchInvoices', status: APICallStatusEnum.ERROR, message: 'Fetching Invoices Failed.' } }));

    expect(closeSpy).not.toHaveBeenCalled();
    expect(component.invoiceError).toBe('');
  });

  it('should empty the form and drop the last error with Clear Field', async () => {
    await fixture.whenStable();
    setInput('description', 'Coffee');
    setInput('invoiceValue', '25000');
    setInput('expiry', '600');
    component.invoiceError = 'Add Invoice Failed.';
    fixture.detectChanges();

    clickButton('Clear Field');
    fixture.detectChanges();

    ['description', 'invoiceValue', 'expiry'].forEach((name) => expect(fixture.nativeElement.querySelector('input[name="' + name + '"]').value).toBe(''));
    expect(component.invoiceValue).toBeNull();
    expect(component.expiry).toBeNull();
    expect(component.invoiceValueHint).toBe('');
    expect(fixture.nativeElement.querySelector('.alert-danger')).toBeNull();
  });

  afterEach(() => {
    TestBed.resetTestingModule();
  });
});
