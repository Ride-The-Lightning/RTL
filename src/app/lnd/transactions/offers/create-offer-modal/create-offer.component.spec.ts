import { waitForAsync, ComponentFixture, TestBed } from '@angular/core/testing';
import { MatDialogRef } from '@angular/material/dialog';
import { BrowserAnimationsModule } from '@angular/platform-browser/animations';
import { ScannedActionsSubject, Store, StoreModule } from '@ngrx/store';
import { Actions } from '@ngrx/effects';

import { RootReducer } from '../../../../store/rtl.reducers';
import { LNDReducer } from '../../../store/lnd.reducers';
import { CLNReducer } from '../../../../cln/store/cln.reducers';
import { ECLReducer } from '../../../../eclair/store/ecl.reducers';
import { CommonService } from '../../../../shared/services/common.service';
import { LoggerService } from '../../../../shared/services/logger.service';
import { DataService } from '../../../../shared/services/data.service';
import { SharedModule } from '../../../../shared/shared.module';
import { mockDataService, mockLoggerService, mockMatDialogRef } from '../../../../shared/test-helpers/mock-services';
import { APICallStatusEnum } from '../../../../shared/services/consts-enums-functions';
import { saveNewOffer, updateLNDAPICallStatus } from '../../../store/lnd.actions';

import { DAY_SECONDS, LNDCreateOfferComponent } from './create-offer.component';

describe('LNDCreateOfferComponent', () => {
  let component: LNDCreateOfferComponent;
  let fixture: ComponentFixture<LNDCreateOfferComponent>;
  let store: Store;
  let dispatched: any[];
  const NOW = 1800000000;

  beforeEach(waitForAsync(() => {
    TestBed.configureTestingModule({
      declarations: [LNDCreateOfferComponent],
      imports: [
        BrowserAnimationsModule,
        SharedModule,
        StoreModule.forRoot({ root: RootReducer, lnd: LNDReducer, cln: CLNReducer, ecl: ECLReducer })
      ],
      providers: [
        CommonService,
        { provide: LoggerService, useClass: mockLoggerService },
        { provide: DataService, useClass: mockDataService },
        { provide: MatDialogRef, useClass: mockMatDialogRef },
        { provide: Actions, useExisting: ScannedActionsSubject }
      ]
    }).
      compileComponents();
  }));

  beforeEach(() => {
    fixture = TestBed.createComponent(LNDCreateOfferComponent);
    component = fixture.componentInstance;
    store = TestBed.inject(Store);
    fixture.detectChanges();
    dispatched = [];
    (<jasmine.Spy>spyOn(store, 'dispatch')).and.callFake((action: any) => { dispatched.push(action); });
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  const text = () => (fixture.nativeElement.textContent || '').replace(/\s+/g, ' ');
  const field = (name: string): HTMLInputElement => fixture.nativeElement.querySelector('input[name=' + name + ']');
  const TOGGLE_LABELS = { multipleItems: 'Multiple Items', blindedPath: 'Blinded Path' };
  const toggle = (name: string): HTMLElement => Array.from<HTMLElement>(fixture.nativeElement.querySelectorAll('mat-slide-toggle')).
    find((item) => (item.textContent || '').trim() === TOGGLE_LABELS[name])!.querySelector('button')!;
  const type = async (name: string, value: string) => {
    field(name).value = value;
    field(name).dispatchEvent(new Event('input'));
    field(name).dispatchEvent(new Event('blur'));
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  };
  const click = async (element: HTMLElement) => {
    element.click();
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  };
  const button = (label: string): HTMLElement => Array.from<HTMLElement>(fixture.nativeElement.querySelectorAll('button')).find((item) => (item.textContent || '').trim() === label)!;
  // Type a value, try to create the offer, and expect the field's error.
  const refused = async (name: string, value: string, message: string) => {
    await type(name, value);
    await click(button('Create Offer'));
    expect(text()).withContext(name + ' ' + value).toContain(message);
  };
  const sent = () => dispatched.filter((action) => action.type === saveNewOffer.type).map((action) => action.payload);

  it('should label the fields and say what leaving each blank does', async () => {
    await fixture.whenStable();
    expect(text()).toContain('Description');
    expect(text()).toContain('Shown to the payer. Required when an amount is set.');
    expect(text()).toContain('Amount (Sats)');
    expect(text()).toContain('Leave blank to let the payer choose the amount.');
    expect(text()).toContain('Expiry (Days)');
    expect(text()).toContain('Leave blank for an offer that never expires.');
    expect(field('offerValue').placeholder).toBe('Any Amount');
    expect(field('expiryDays').placeholder).toBe('Never');
    expect(text()).toContain('Multiple Items');
    expect(text()).toContain('Lets the payer buy more than one item in a single payment.');
    expect(text()).toContain('Blinded Path');
    expect(text()).toContain('Keeps this node\'s ID out of the offer. Payers reach the node through a channel peer that relays onion messages.');
    expect(button('Clear')).toBeDefined();
    expect(button('Create Offer')).toBeDefined();
  });

  it('should send an empty request for an untouched form: blinded, any amount, no expiry, no quantity', async () => {
    await fixture.whenStable();
    await click(button('Create Offer'));
    expect(sent()).toEqual([{}]);
  });

  it('should send the amount in millisatoshis, the expiry as a time, and only what was filled', () => {
    component.description = '  Coffee beans 250g ';
    component.offerValue = 15000;
    component.expiryDays = 30;
    expect(component.validationError()).toBe('');
    expect(component.buildOffer(NOW)).toEqual({ description: 'Coffee beans 250g', amountMsat: 15000000, absoluteExpiry: NOW + (30 * DAY_SECONDS) });
  });

  it('should require a description only when an amount is set', async () => {
    await fixture.whenStable();
    expect(field('description').required).toBeFalse();
    await type('offerValue', '15000');
    expect(field('description').required).toBeTrue();
    await click(button('Create Offer'));
    expect(sent()).toEqual([]);
    expect(text()).toContain('Description is required when an amount is set.');
    await type('description', 'Coffee');
    await click(button('Create Offer'));
    expect(sent()).toEqual([{ description: 'Coffee', amountMsat: 15000000 }]);
    await type('offerValue', '');
    expect(field('description').required).toBeFalse();
  });

  it('should refuse an amount or an expiry that is not a positive whole number, under its field', async () => {
    await fixture.whenStable();
    await type('description', 'Coffee');
    await refused('offerValue', '0', 'Amount must be a positive number.');
    await refused('offerValue', '-5', 'Amount must be a positive number.');
    await refused('offerValue', '10.5', 'Amount must be a positive number.');
    await type('offerValue', '10');
    expect(text()).not.toContain('Amount must be a positive number.');
    await refused('expiryDays', '0', 'Expiry must be a positive number.');
    await refused('expiryDays', '1.5', 'Expiry must be a positive number.');
    expect(sent()).toEqual([]);
  });

  it('should send no quantity while Multiple Items is off', async () => {
    await fixture.whenStable();
    expect(field('maxItems')).toBeNull();
    expect(component.buildOffer(NOW).quantityMax).toBeUndefined();
  });

  it('should send a quantity of 0, for no limit, when Multiple Items is on and Maximum Items is blank', async () => {
    await fixture.whenStable();
    await click(toggle('multipleItems'));
    expect(field('maxItems').placeholder).toBe('No Limit');
    expect(text()).toContain('Leave blank for no limit.');
    await click(button('Create Offer'));
    expect(sent()).toEqual([{ quantityMax: 0 }]);
  });

  it('should send Maximum Items as the quantity when Multiple Items is on', async () => {
    await fixture.whenStable();
    await click(toggle('multipleItems'));
    await type('maxItems', '5');
    await click(button('Create Offer'));
    expect(sent()).toEqual([{ quantityMax: 5 }]);
  });

  it('should refuse a Maximum Items that is not a positive whole number', async () => {
    await fixture.whenStable();
    await click(toggle('multipleItems'));
    await refused('maxItems', '0', 'Maximum Items must be a positive number.');
    await refused('maxItems', '2.5', 'Maximum Items must be a positive number.');
    expect(sent()).toEqual([]);
  });

  it('should drop Maximum Items when Multiple Items is switched off again', async () => {
    await fixture.whenStable();
    await click(toggle('multipleItems'));
    await type('maxItems', '5');
    await click(toggle('multipleItems'));
    expect(field('maxItems')).toBeNull();
    expect(component.maxItems).toBeNull();
    await click(button('Create Offer'));
    expect(sent()).toEqual([{}]);
  });

  it('should have Blinded Path on at first, and ask for the node ID in the offer only when it is off', async () => {
    await fixture.whenStable();
    fixture.detectChanges();
    expect(toggle('blindedPath').getAttribute('aria-checked')).toBe('true');
    expect(component.buildOffer(NOW).publicNodeId).toBeUndefined();
    await click(toggle('blindedPath'));
    expect(toggle('blindedPath').getAttribute('aria-checked')).toBe('false');
    await click(button('Create Offer'));
    expect(sent()).toEqual([{ publicNodeId: true }]);
  });

  it('should warn that the offer will carry the node ID only while Blinded Path is off', async () => {
    await fixture.whenStable();
    const warning = 'The offer will contain this node\'s ID. Anyone holding the offer can identify the node.';
    expect(fixture.nativeElement.querySelector('.alert-warn')).toBeNull();
    await click(toggle('blindedPath'));
    expect(fixture.nativeElement.querySelector('.alert-warn').textContent).toContain(warning);
    await click(toggle('blindedPath'));
    expect(fixture.nativeElement.querySelector('.alert-warn')).toBeNull();
  });

  it('should restore every default with Clear, and leave no error showing', async () => {
    await fixture.whenStable();
    await type('offerValue', '15000');
    await type('expiryDays', '30');
    await click(toggle('multipleItems'));
    await type('maxItems', '5');
    await click(toggle('blindedPath'));
    await click(button('Create Offer'));
    expect(text()).toContain('Description is required when an amount is set.');

    await click(button('Clear'));
    expect(field('description').value).toBe('');
    expect(field('offerValue').value).toBe('');
    expect(field('expiryDays').value).toBe('');
    expect(field('maxItems')).toBeNull();
    expect(toggle('multipleItems').getAttribute('aria-checked')).toBe('false');
    expect(toggle('blindedPath').getAttribute('aria-checked')).toBe('true');
    expect(fixture.nativeElement.querySelector('.alert-warn')).toBeNull();
    expect(fixture.nativeElement.querySelector('mat-error')).toBeNull();
    await click(button('Create Offer'));
    expect(sent()).toEqual([{}]);
  });

  it('should show why the node refused the offer and stay open', () => {
    const close = spyOn(component.dialogRef, 'close');
    TestBed.inject(ScannedActionsSubject).next(updateLNDAPICallStatus({ payload: { action: 'SaveNewOffer', status: APICallStatusEnum.ERROR, message: 'Could Not Find Any Routes To Self For Blinded Message Path Construction' } }));
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('.alert-danger').textContent).toContain('Could Not Find Any Routes To Self');
    expect(close).not.toHaveBeenCalled();
  });

  it('should close once the offer is created, and not for another call finishing', () => {
    const close = spyOn(component.dialogRef, 'close');
    TestBed.inject(ScannedActionsSubject).next(updateLNDAPICallStatus({ payload: { action: 'FetchOffers', status: APICallStatusEnum.COMPLETED } }));
    expect(close).not.toHaveBeenCalled();
    TestBed.inject(ScannedActionsSubject).next(updateLNDAPICallStatus({ payload: { action: 'SaveNewOffer', status: APICallStatusEnum.COMPLETED } }));
    expect(close).toHaveBeenCalledTimes(1);
  });

  afterEach(() => {
    TestBed.resetTestingModule();
  });
});
