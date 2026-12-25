import { waitForAsync, fakeAsync, tick, ComponentFixture, TestBed } from '@angular/core/testing';
import { BrowserAnimationsModule } from '@angular/platform-browser/animations';
import { EffectsModule } from '@ngrx/effects';
import { Store, StoreModule } from '@ngrx/store';
import { of } from 'rxjs';
import { mockCLEffects, mockECLEffects, mockLNDEffects, mockRTLEffects } from '../../../shared/test-helpers/mock-services';
import { SharedModule } from '../../../shared/shared.module';

import { RootReducer } from '../../../store/rtl.reducers';
import { LNDReducer } from '../../../lnd/store/lnd.reducers';
import { CLNReducer } from '../../../cln/store/cln.reducers';
import { ECLReducer } from '../../../eclair/store/ecl.reducers';
import { CLNEffects } from '../../store/cln.effects';
import { CLNOnChainReceiveComponent } from './on-chain-receive.component';
import { ADDRESS_TYPES } from '../../../shared/services/consts-enums-functions';
import { OnChainGeneratedAddressComponent } from '../../../shared/components/data-modal/on-chain-generated-address/on-chain-generated-address.component';
import { openAlert } from '../../../store/rtl.actions';
import { getNewAddress } from '../../store/cln.actions';

describe('CLNOnChainReceiveComponent', () => {
  let component: CLNOnChainReceiveComponent;
  let fixture: ComponentFixture<CLNOnChainReceiveComponent>;

  beforeEach(waitForAsync(() => {
    TestBed.configureTestingModule({
      declarations: [CLNOnChainReceiveComponent],
      imports: [
        BrowserAnimationsModule,
        SharedModule,
        StoreModule.forRoot({ root: RootReducer, lnd: LNDReducer, cln: CLNReducer, ecl: ECLReducer }),
        EffectsModule.forRoot([mockRTLEffects, mockLNDEffects, mockCLEffects, mockECLEffects])
      ],
      providers: [
        { provide: CLNEffects, useClass: mockCLEffects }
      ]
    }).
      compileComponents();
  }));

  beforeEach(() => {
    fixture = TestBed.createComponent(CLNOnChainReceiveComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  it('should ask the node for an address of the chosen type, and show the one it returns', fakeAsync(() => {
    (<any>TestBed.inject(CLNEffects)).setNewAddressCL = of('bcrt1pnewaddress');
    const dispatchSpy = spyOn(TestBed.inject(Store), 'dispatch');
    component.selectedAddressType = ADDRESS_TYPES[2];
    component.onGenerateAddress();
    tick();

    expect(dispatchSpy.calls.allArgs().map((args) => args[0])).toEqual([
      getNewAddress({ payload: ADDRESS_TYPES[2] }),
      openAlert({ payload: { data: { address: 'bcrt1pnewaddress', addressType: 'Taproot (P2TR)', component: OnChainGeneratedAddressComponent } } })
    ]);
  }));

  it('should show Bech32 as the address type, and ask for a Bech32 address, unless another type is chosen', async () => {
    await fixture.whenStable();
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('mat-select').textContent).toContain('Bech32 (P2WKH)');

    const dispatchSpy = spyOn(TestBed.inject(Store), 'dispatch');
    component.onGenerateAddress();

    expect(dispatchSpy.calls.argsFor(0)).toEqual([getNewAddress({ payload: ADDRESS_TYPES[0] })]);
    expect(ADDRESS_TYPES[0].addressCode).toBe('bech32');
  });

  afterEach(() => {
    TestBed.resetTestingModule();
  });
});
