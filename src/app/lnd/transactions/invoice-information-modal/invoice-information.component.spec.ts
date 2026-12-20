import { waitForAsync, ComponentFixture, TestBed } from '@angular/core/testing';
import { MatDialogRef, MAT_DIALOG_DATA } from '@angular/material/dialog';
import { StoreModule } from '@ngrx/store';

import { RootReducer } from '../../../store/rtl.reducers';
import { LNDReducer } from '../../../lnd/store/lnd.reducers';
import { CLNReducer } from '../../../cln/store/cln.reducers';
import { ECLReducer } from '../../../eclair/store/ecl.reducers';
import { CommonService } from '../../../shared/services/common.service';
import { LoggerService } from '../../../shared/services/logger.service';

import { InvoiceInformationComponent } from './invoice-information.component';
import { mockDataService, mockLoggerService, mockMatDialogRef } from '../../../shared/test-helpers/mock-services';
import { SharedModule } from '../../../shared/shared.module';
import { DataService } from '../../../shared/services/data.service';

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

  const dialogText = () => (fixture.nativeElement.textContent || '').replace(/\s+/g, '');
  const offerInvoice = (detail: any) => ({ r_hash: 'cd'.repeat(32), payment_request: '', value: '21000', memo: 'beans', creation_date: 1700000000, state: 'SETTLED', bolt12_detail: { offer_hash: 'aa'.repeat(32), invreq_payer_id: '03' + 'ef'.repeat(32), quantity: '0', payer_note: '', ...detail } });

  it('should name the offer an invoice was paid to, without opening Show Advanced', () => {
    component.invoice = offerInvoice({});
    fixture.detectChanges();
    expect(dialogText()).toContain('PaidToOffer(OfferHash)' + 'aa'.repeat(32));
    expect(dialogText()).not.toContain('Quantity');
  });

  it('should show the quantity and the payer\'s note of an offer invoice that has them', () => {
    component.invoice = offerInvoice({ quantity: '3', payer_note: 'for the office' });
    fixture.detectChanges();
    expect(dialogText()).toContain('Quantity3');
    expect(dialogText()).toContain('PayerNotefortheoffice');
  });

  it('should show no offer for an invoice that was not paid to one', () => {
    component.invoice = { r_hash: 'ab'.repeat(32), payment_request: 'lnbcrt10u1test', value: '1000', memo: 'coffee', creation_date: 1700000000, state: 'OPEN' };
    fixture.detectChanges();
    expect(dialogText()).not.toContain('PaidToOffer');
  });

  // The dialog surface hides what does not fit (root.scss), so the block the details are in has
  // to scroll. The specs make it short, so that there is something to scroll in any window.
  const openAdvanced = (htlcs: any[]): HTMLElement => {
    component.invoice = { r_hash: 'ab'.repeat(32), payment_request: 'lnbcrt10u1test', value: '1000', memo: 'coffee', creation_date: 1700000000, expiry: '3600', state: 'OPEN', htlcs: htlcs };
    fixture.detectChanges();
    const showAdvanced: HTMLElement = Array.from<HTMLElement>(fixture.nativeElement.querySelectorAll('button')).find((button) => button.textContent.trim() === 'Show Advanced');
    showAdvanced.click();
    fixture.detectChanges();
    const scrolled: HTMLElement = (<any>component).scrollContainer.nativeElement;
    scrolled.style.maxHeight = '120px';
    return scrolled;
  };

  [{ title: 'an invoice with HTLCs', htlcs: [{ chan_id: '123', amt_msat: '1000000', state: 'SETTLED' }] }, { title: 'an invoice without HTLCs', htlcs: [] }].forEach((invoiceCase) => {
    it('should keep the details of ' + invoiceCase.title + ' inside a block that scrolls when Advanced is open', () => {
      const scrolled = openAdvanced(invoiceCase.htlcs);

      expect(fixture.nativeElement.textContent).toContain('Private Routing Hints');
      expect(getComputedStyle(scrolled).overflowY).toBe('auto');
      expect(scrolled.clientHeight).toBeLessThanOrEqual(120);
      expect(scrolled.scrollHeight).toBeGreaterThan(scrolled.clientHeight);
    });
  });

  it('should move the details down with the scroll-down button, and back up when the HTLCs are closed', () => {
    const scrolled = openAdvanced([{ chan_id: '123', amt_msat: '1000000', state: 'SETTLED' }]);

    component.onScrollDown();
    expect(scrolled.scrollTop).toBeGreaterThan(0);

    component.onExpansionClosed();
    expect(scrolled.scrollTop).toBe(0);
  });

  afterEach(() => {
    TestBed.resetTestingModule();
  });
});
