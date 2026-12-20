import { waitForAsync, ComponentFixture, TestBed } from '@angular/core/testing';
import { MatDialogRef, MAT_DIALOG_DATA } from '@angular/material/dialog';
import { StoreModule } from '@ngrx/store';

import { RootReducer } from '../../../../store/rtl.reducers';
import { LNDReducer } from '../../../store/lnd.reducers';
import { CLNReducer } from '../../../../cln/store/cln.reducers';
import { ECLReducer } from '../../../../eclair/store/ecl.reducers';
import { CommonService } from '../../../../shared/services/common.service';
import { LoggerService } from '../../../../shared/services/logger.service';
import { DataService } from '../../../../shared/services/data.service';
import { SharedModule } from '../../../../shared/shared.module';
import { mockDataService, mockLoggerService, mockMatDialogRef } from '../../../../shared/test-helpers/mock-services';

import { LNDOfferInformationComponent } from './offer-information.component';

describe('LNDOfferInformationComponent', () => {
  let component: LNDOfferInformationComponent;
  let fixture: ComponentFixture<LNDOfferInformationComponent>;
  const OFFER = {
    index: '1', offer: 'lno1qgsqvgnwgcg35z6ee2h3yczraddm72xrfua9uve2rlrm9deu7xyfzrcgqdxyksq2p3ehq6ttv5s8qatzd35kx93pqge8qmhn', offer_hash: 'b15a9c5b9465fca4c2228f5a633bce716ce52c985ef5e3646839879ef8f46ae1',
    disabled: false, creation_date: '1797799997', decoded: true, description: 'Coffee beans 250g', amount_msat: '15000000', absolute_expiry: '0', quantity_max: '5',
    issuer_id: '0232706ef3dba610f81895e9bef47152154b103855ce53fa86ce392ab0504cf8e0', blinded: false
  };

  const build = (data: any) => {
    TestBed.configureTestingModule({
      declarations: [LNDOfferInformationComponent],
      imports: [SharedModule, StoreModule.forRoot({ root: RootReducer, lnd: LNDReducer, cln: CLNReducer, ecl: ECLReducer })],
      providers: [
        CommonService,
        { provide: LoggerService, useClass: mockLoggerService },
        { provide: DataService, useClass: mockDataService },
        { provide: MatDialogRef, useClass: mockMatDialogRef },
        { provide: MAT_DIALOG_DATA, useValue: data }
      ]
    }).compileComponents();
    fixture = TestBed.createComponent(LNDOfferInformationComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  };
  // Labels and values sit in separate elements, so the text is compared with all whitespace taken out.
  const squash = (value: string) => value.replace(/\s+/g, '');
  const text = () => squash(fixture.nativeElement.textContent);

  it('should show the amount, status, description and offer of an offer', waitForAsync(() => {
    build({ offer: OFFER, newlyAdded: false });
    expect(text()).toContain(squash('Offer Information'));
    expect(text()).toContain(squash('Amount Requested (Sats) 15,000'));
    expect(text()).toContain(squash('Status Active'));
    expect(text()).toContain(squash('Description Coffee beans 250g'));
    expect(text()).toContain(squash(OFFER.offer));
  }));

  it('should title a newly created offer as created', waitForAsync(() => {
    build({ offer: OFFER, newlyAdded: true });
    expect(text()).toContain(squash('Offer Created'));
  }));

  it('should show an offer for any amount as open, and a disabled one as disabled', waitForAsync(() => {
    build({ offer: { ...OFFER, amount_msat: '0', disabled: true }, newlyAdded: false });
    expect(text()).toContain(squash('Amount Requested (Sats) Open Offer'));
    expect(text()).toContain(squash('Status Disabled'));
  }));

  it('should show expiry, quantity, blinding, node id and hash under Show Advanced', waitForAsync(() => {
    build({ offer: OFFER, newlyAdded: false });
    expect(text()).not.toContain(squash('Offer Hash'));
    component.onShowAdvanced();
    fixture.detectChanges();
    expect(text()).toContain(squash('Expiry Never'));
    expect(text()).toContain(squash('Maximum Quantity 5'));
    expect(text()).toContain(squash('Blinded No'));
    expect(text()).toContain(squash('Offer Node ID ' + OFFER.issuer_id));
    expect(text()).toContain(squash('Offer Hash ' + OFFER.offer_hash));
  }));

  it('should not claim details it does not have for an offer that could not be decoded', waitForAsync(() => {
    build({ offer: { offer: OFFER.offer, offer_hash: OFFER.offer_hash, disabled: false, creation_date: OFFER.creation_date, decoded: false }, newlyAdded: false });
    component.onShowAdvanced();
    fixture.detectChanges();
    expect(text()).toContain(squash('Amount Requested (Sats) N/K'));
    expect(text()).toContain(squash('Expiry N/K'));
    expect(text()).toContain(squash('Blinded N/K'));
  }));

  afterEach(() => {
    TestBed.resetTestingModule();
  });
});
