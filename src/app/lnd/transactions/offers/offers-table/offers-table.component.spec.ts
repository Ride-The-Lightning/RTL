import { waitForAsync, ComponentFixture, TestBed } from '@angular/core/testing';
import { DecimalPipe } from '@angular/common';
import { BrowserAnimationsModule } from '@angular/platform-browser/animations';
import { Subject } from 'rxjs';
import { Router } from '@angular/router';
import { RouterTestingModule } from '@angular/router/testing';
import { Store, StoreModule } from '@ngrx/store';

import { RootReducer } from '../../../../store/rtl.reducers';
import { RTLEffects } from '../../../../store/rtl.effects';
import { LNDReducer } from '../../../store/lnd.reducers';
import { CLNReducer } from '../../../../cln/store/cln.reducers';
import { ECLReducer } from '../../../../eclair/store/ecl.reducers';
import { CommonService } from '../../../../shared/services/common.service';
import { LoggerService } from '../../../../shared/services/logger.service';
import { DataService } from '../../../../shared/services/data.service';
import { SharedModule } from '../../../../shared/shared.module';
import { CamelCaseWithReplacePipe } from '../../../../shared/pipes/app.pipe';
import { mockDataService, mockLoggerService } from '../../../../shared/test-helpers/mock-services';
import { fetchOffers, setOfferDisabled, setOffers } from '../../../store/lnd.actions';
import { RTLActions } from '../../../../shared/services/consts-enums-functions';

import { LNDCreateOfferComponent } from '../create-offer-modal/create-offer.component';
import { LNDOfferInformationComponent } from '../offer-information-modal/offer-information.component';
import { LNDOffersTableComponent, OFFERS_UNAVAILABLE } from './offers-table.component';

describe('LNDOffersTableComponent', () => {
  let component: LNDOffersTableComponent;
  let fixture: ComponentFixture<LNDOffersTableComponent>;
  let store: Store;
  let closeConfirm: Subject<any>;
  let dispatched: any[];
  const PAST = String(Math.floor(Date.now() / 1000) - 3600);
  const offer = (over: any) => ({
    index: '1', offer: 'lno1active', offer_hash: 'aa'.repeat(32), disabled: false, creation_date: '1797799997', decoded: true,
    description: 'Coffee beans 250g', amount_msat: '15000000', absolute_expiry: '0', quantity_max: null, issuer_id: '02' + 'ab'.repeat(32), blinded: true, ...over
  });
  const OFFERS = [
    offer({}),
    offer({ index: '2', offer: 'lno1disabled', offer_hash: 'bb'.repeat(32), description: 'Tea', amount_msat: '0', disabled: true, creation_date: '1797799998' }),
    offer({ index: '3', offer: 'lno1expired', offer_hash: 'cc'.repeat(32), description: 'Cake', absolute_expiry: PAST, creation_date: '1797799999' })
  ];

  beforeEach(waitForAsync(() => {
    closeConfirm = new Subject();
    TestBed.configureTestingModule({
      declarations: [LNDOffersTableComponent],
      imports: [
        BrowserAnimationsModule,
        SharedModule,
        RouterTestingModule,
        StoreModule.forRoot({ root: RootReducer, lnd: LNDReducer, cln: CLNReducer, ecl: ECLReducer })
      ],
      providers: [
        CommonService, DecimalPipe, CamelCaseWithReplacePipe,
        { provide: LoggerService, useClass: mockLoggerService },
        { provide: DataService, useClass: mockDataService },
        { provide: RTLEffects, useValue: { closeConfirm: closeConfirm } }
      ]
    }).
      compileComponents();
  }));

  beforeEach(() => {
    store = TestBed.inject(Store);
    dispatched = [];
    const dispatch = store.dispatch.bind(store);
    // Only the offers reach the real store: it freezes what it is given, and the dialog actions carry component classes.
    (<jasmine.Spy>spyOn(store, 'dispatch')).and.callFake((action: any) => {
      dispatched.push(action);
      if (action.type === setOffers.type) { dispatch(action); }
    });
    fixture = TestBed.createComponent(LNDOffersTableComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  const load = (payload: any) => {
    store.dispatch(setOffers({ payload }));
    fixture.detectChanges();
  };
  const rows = () => Array.from<HTMLElement>(fixture.nativeElement.querySelectorAll('tr.mat-mdc-row'));
  const rowTexts = () => rows().map((row) => (row.textContent || '').replace(/\s+/g, ' ').trim());
  const text = () => (fixture.nativeElement.textContent || '').replace(/\s+/g, ' ');

  it('should ask for the node\'s offers when it opens', () => {
    expect(dispatched.some((action) => action.type === fetchOffers.type)).toBeTrue();
  });

  it('should list the offers newest first, with amount and expiry in words where there is none', () => {
    load({ offers: OFFERS, unavailable: '' });
    expect(rowTexts().length).toBe(3);
    expect(rowTexts()[0]).toContain('Cake');
    expect(rowTexts()[1]).toContain('Tea');
    expect(rowTexts()[1]).toContain('Any');
    expect(rowTexts()[2]).toContain('Coffee beans 250g');
    expect(rowTexts()[2]).toContain('15,000');
    expect(rowTexts()[2]).toContain('Never');
  });

  it('should show an offer for less than one Sat with its amount, not as an offer of any amount', () => {
    load({ offers: [offer({ amount_msat: '500' })], unavailable: '' });
    expect(rowTexts()[0]).toContain('0.5');
    expect(rowTexts()[0]).not.toContain('Any');
  });

  it('should mark each offer active, disabled or expired', () => {
    load({ offers: OFFERS, unavailable: '' });
    const dots = rows().map((row) => row.querySelector('.dot')!.className);
    expect(dots[0]).toContain('yellow');
    expect(dots[1]).toContain('red');
    expect(dots[2]).toContain('green');
  });

  it('should filter by status', () => {
    load({ offers: OFFERS, unavailable: '' });
    component.selFilterBy = 'status';
    component.selFilter = 'Disabled';
    component.applyFilter();
    fixture.detectChanges();
    expect(rowTexts().length).toBe(1);
    expect(rowTexts()[0]).toContain('Tea');
  });

  it('should say what the node needs, in place of the table and the Create button, when offers are switched off', () => {
    load({ offers: [], unavailable: 'OFFERS_DISABLED' });
    expect(text()).toContain(OFFERS_UNAVAILABLE.OFFERS_DISABLED);
    expect(text()).toContain('protocol.bolt12-offers and db.use-native-sql');
    expect(Array.from<HTMLElement>(fixture.nativeElement.querySelectorAll('button')).some((button) => (button.textContent || '').includes('Create Offer'))).toBeFalse();
  });

  it('should say an older node does not support offers', () => {
    load({ offers: [], unavailable: 'OFFERS_UNSUPPORTED' });
    expect(text()).toContain('LND 0.22.0 or later is needed.');
  });

  it('should show the Create button and no notice when offers are available', () => {
    load({ offers: [], unavailable: '' });
    expect(fixture.nativeElement.querySelector('.alert-info')).toBeNull();
    expect(Array.from<HTMLElement>(fixture.nativeElement.querySelectorAll('button')).some((button) => (button.textContent || '').includes('Create Offer'))).toBeTrue();
  });

  it('should open the create dialog and the details dialog through the store', () => {
    component.openCreateOfferModal();
    expect(dispatched[dispatched.length - 1].type).toBe(RTLActions.OPEN_ALERT);
    expect(dispatched[dispatched.length - 1].payload.data.component).toBe(LNDCreateOfferComponent);
    component.onOfferClick(OFFERS[0]);
    expect(dispatched[dispatched.length - 1].payload.data).toEqual({ offer: OFFERS[0], newlyAdded: false, component: LNDOfferInformationComponent });
  });

  it('should disable an offer only after the confirmation is accepted', () => {
    component.onDisableOffer(OFFERS[0]);
    const confirmation = dispatched[dispatched.length - 1];
    expect(confirmation.type).toBe(RTLActions.OPEN_CONFIRMATION);
    expect(confirmation.payload.data.titleMessage).toBe('Disabling Offer: Coffee beans 250g');
    expect(dispatched.some((action) => action.type === setOfferDisabled.type)).toBeFalse();
    closeConfirm.next(true);
    expect(dispatched[dispatched.length - 1].type).toBe(setOfferDisabled.type);
    expect(dispatched[dispatched.length - 1].payload).toEqual({ offerHash: 'aa'.repeat(32), disabled: true });
  });

  it('should leave the offer alone when the confirmation is cancelled, also if a later confirmation is accepted', () => {
    component.onDisableOffer(OFFERS[0]);
    closeConfirm.next(false);
    closeConfirm.next(true);
    expect(dispatched.some((action) => action.type === setOfferDisabled.type)).toBeFalse();
  });

  it('should open the Invoices tab filtered by the offer\'s hash to show its payments', () => {
    const navigate = spyOn(TestBed.inject(Router), 'navigateByUrl');
    component.onViewPayments(OFFERS[0]);
    expect(navigate).toHaveBeenCalledOnceWith('/lnd/transactions/invoices', { state: { filterColumn: 'all', filterValue: 'aa'.repeat(32) } });
  });

  it('should enable an offer without asking', () => {
    component.onEnableOffer(OFFERS[1]);
    expect(dispatched[dispatched.length - 1].type).toBe(setOfferDisabled.type);
    expect(dispatched[dispatched.length - 1].payload).toEqual({ offerHash: 'bb'.repeat(32), disabled: false });
  });

  afterEach(() => {
    TestBed.resetTestingModule();
  });
});
