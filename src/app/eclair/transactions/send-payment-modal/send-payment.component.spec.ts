import { waitForAsync, ComponentFixture, TestBed } from '@angular/core/testing';
import { DecimalPipe } from '@angular/common';
import { MatDialogRef } from '@angular/material/dialog';
import { BrowserAnimationsModule } from '@angular/platform-browser/animations';
import { EffectsModule } from '@ngrx/effects';
import { Store, StoreModule } from '@ngrx/store';
import { of, throwError } from 'rxjs';

import { RootReducer } from '../../../store/rtl.reducers';
import { LNDReducer } from '../../../lnd/store/lnd.reducers';
import { CLNReducer } from '../../../cln/store/cln.reducers';
import { ECLReducer } from '../../store/ecl.reducers';
import { CommonService } from '../../../shared/services/common.service';
import { DataService } from '../../../shared/services/data.service';
import { LoggerService } from '../../../shared/services/logger.service';
import { SharedModule } from '../../../shared/shared.module';
import { APICallStatusEnum, ECLActions } from '../../../shared/services/consts-enums-functions';
import { mockCLEffects, mockECLEffects, mockLNDEffects, mockLoggerService, mockMatDialogRef, mockRTLEffects } from '../../../shared/test-helpers/mock-services';
import { ECLEffects } from '../../store/ecl.effects';
import { sendPayment, sendPaymentStatus, updateECLAPICallStatus } from '../../store/ecl.actions';

import { ECLLightningSendPaymentsComponent } from './send-payment.component';

describe('ECLLightningSendPaymentsComponent', () => {
  const INVOICE = 'lnbcrt250u1p' + 'q'.repeat(120);
  const ZERO_AMOUNT_INVOICE = 'lnbcrt1p' + 'z'.repeat(120);
  const UNKNOWN_INVOICE = 'lnbcrt1p' + 'x'.repeat(120);
  const DECODED = {
    [INVOICE]: { timestamp: 1700000000, description: 'Coffee', paymentHash: 'ab'.repeat(32), amount: 25000 },
    [ZERO_AMOUNT_INVOICE]: { timestamp: 1700000000, description: 'Donation', paymentHash: 'cd'.repeat(32) }
  };
  let component: ECLLightningSendPaymentsComponent;
  let fixture: ComponentFixture<ECLLightningSendPaymentsComponent>;
  let store: Store;
  let dispatchSpy: jasmine.Spy;
  let closeSpy: jasmine.Spy;
  let decodeSpy: jasmine.Spy;

  beforeEach(waitForAsync(() => {
    decodeSpy = jasmine.createSpy('decodePayment').and.callFake((invoice: string) => (DECODED[invoice] ? of({ ...DECODED[invoice] }) : throwError(() => ({ message: 'Invalid payment request.' }))));
    TestBed.configureTestingModule({
      declarations: [ECLLightningSendPaymentsComponent],
      imports: [
        BrowserAnimationsModule,
        SharedModule,
        StoreModule.forRoot({ root: RootReducer, lnd: LNDReducer, cln: CLNReducer, ecl: ECLReducer }),
        EffectsModule.forRoot([mockRTLEffects, mockLNDEffects, mockCLEffects, mockECLEffects])
      ],
      providers: [
        CommonService,
        DecimalPipe,
        { provide: LoggerService, useClass: mockLoggerService },
        { provide: DataService, useValue: { decodePayment: decodeSpy } },
        { provide: ECLEffects, useClass: mockECLEffects },
        { provide: MatDialogRef, useClass: mockMatDialogRef }
      ]
    }).
      compileComponents();
  }));

  beforeEach(async () => {
    fixture = TestBed.createComponent(ECLLightningSendPaymentsComponent);
    component = fixture.componentInstance;
    store = TestBed.inject(Store);
    dispatchSpy = spyOn(store, 'dispatch').and.callThrough();
    closeSpy = spyOn(component.dialogRef, 'close');
    fixture.detectChanges();
    await fixture.whenStable();
  });

  const sentPayments = () => dispatchSpy.calls.allArgs().map((args) => args[0]).filter((action) => action.type === ECLActions.SEND_PAYMENT_ECL);

  const enterInvoice = (invoice: string) => {
    const textarea: HTMLTextAreaElement = fixture.nativeElement.querySelector('textarea[name="paymentRequest"]');
    textarea.value = invoice;
    textarea.dispatchEvent(new Event('input'));
    fixture.detectChanges();
  };

  const clickButton = (label: string) => {
    Array.from<HTMLButtonElement>(fixture.nativeElement.querySelectorAll('button')).find((button) => button.textContent.trim() === label).click();
    fixture.detectChanges();
  };

  afterEach(() => {
    TestBed.resetTestingModule();
  });

  it('should decode an entered invoice and show the amount and memo it will send', () => {
    enterInvoice('  ' + INVOICE + '\n');

    expect(decodeSpy).toHaveBeenCalledOnceWith(INVOICE, true);
    expect(component.paymentRequest).toBe(INVOICE);
    expect(component.zeroAmtInvoice).toBe(false);
    expect(fixture.nativeElement.querySelector('mat-hint').textContent).toContain('Sending: 25,000 Sats | Memo: Coffee');
  });

  it('should send the decoded invoice with its payment hash, and no amount', () => {
    enterInvoice(INVOICE);
    clickButton('Send Payment');

    expect(sentPayments()).toEqual([sendPayment({ payload: { invoice: INVOICE, fromDialog: true, paymentHash: 'ab'.repeat(32) } })]);
  });

  it('should ask for the amount of an invoice that has none', () => {
    enterInvoice(ZERO_AMOUNT_INVOICE);

    expect(component.zeroAmtInvoice).toBe(true);
    expect(fixture.nativeElement.querySelector('mat-hint').textContent).toContain('Zero Amount Invoice | Memo: Donation');
    expect(fixture.nativeElement.querySelector('input[name="amount"]')).not.toBeNull();
  });

  it('should send an invoice that has no amount with the entered amount in msat', () => {
    enterInvoice(ZERO_AMOUNT_INVOICE);
    component.paymentAmount = 5000;
    component.onSendPayment();

    expect(sentPayments()).toEqual([sendPayment({ payload: { invoice: ZERO_AMOUNT_INVOICE, amountMsat: 5000000, fromDialog: true, paymentHash: 'cd'.repeat(32) } })]);
  });

  it('should not send without an invoice', () => {
    expect(component.onSendPayment()).toBe(true);
    expect(decodeSpy).not.toHaveBeenCalled();
    expect(sentPayments()).toEqual([]);
  });

  it('should show why an invoice could not be decoded, and not send it', () => {
    enterInvoice(UNKNOWN_INVOICE);
    expect(component.paymentDecodedHintPre).toBe('ERROR: Invalid payment request.');
    expect(component.paymentReq.control.errors).toEqual({ decodeError: true });

    clickButton('Send Payment');
    expect(sentPayments()).toEqual([]);
  });

  it('should drop what the last invoice decoded to when another one is entered', () => {
    enterInvoice(ZERO_AMOUNT_INVOICE);
    component.paymentError = 'Send Payment Failed.';
    enterInvoice('lnbcrt');

    expect(component.zeroAmtInvoice).toBe(false);
    expect(component.paymentDecodedHintPre).toBe('');
    expect(component.paymentError).toBe('');
  });

  it('should close once the payment is submitted', () => {
    store.dispatch(sendPaymentStatus({ payload: 'Payment Submitted!' }));

    expect(closeSpy).toHaveBeenCalled();
  });

  it('should stay open and show why the payment failed', () => {
    enterInvoice(INVOICE);
    clickButton('Send Payment');
    store.dispatch(updateECLAPICallStatus({ payload: { action: 'SendPayment', status: APICallStatusEnum.ERROR, message: 'Send Payment Failed.' } }));
    fixture.detectChanges();

    expect(closeSpy).not.toHaveBeenCalled();
    expect(fixture.nativeElement.querySelector('.alert-danger').textContent).toContain('Send Payment Failed.');
  });

  it('should leave the dialog alone when another call fails', () => {
    store.dispatch(updateECLAPICallStatus({ payload: { action: 'FetchPayments', status: APICallStatusEnum.ERROR, message: 'Fetching Payments Failed.' } }));

    expect(closeSpy).not.toHaveBeenCalled();
    expect(component.paymentError).toBe('');
  });

  it('should empty the form and drop the last error with Clear Fields', () => {
    enterInvoice(ZERO_AMOUNT_INVOICE);
    component.paymentError = 'Send Payment Failed.';
    fixture.detectChanges();
    clickButton('Clear Fields');

    expect(fixture.nativeElement.querySelector('textarea[name="paymentRequest"]').value).toBe('');
    expect(component.paymentDecoded).toEqual({});
    expect(component.zeroAmtInvoice).toBe(false);
    expect(fixture.nativeElement.querySelector('.alert-danger')).toBeNull();
    expect(component.onSendPayment()).toBe(true);
  });
});
