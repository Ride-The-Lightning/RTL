import { waitForAsync, fakeAsync, tick, ComponentFixture, TestBed } from '@angular/core/testing';
import { BrowserAnimationsModule } from '@angular/platform-browser/animations';
import { Store, StoreModule } from '@ngrx/store';
import { of } from 'rxjs';
import { mockDataService, mockLNDEffects } from '../../../shared/test-helpers/mock-services';
import { SharedModule } from '../../../shared/shared.module';

import { CommonService } from '../../../shared/services/common.service';
import { DataService } from '../../../shared/services/data.service';
import { RootReducer } from '../../../store/rtl.reducers';
import { LNDReducer } from '../../../lnd/store/lnd.reducers';
import { CLNReducer } from '../../../cln/store/cln.reducers';
import { ECLReducer } from '../../../eclair/store/ecl.reducers';
import { LNDEffects } from '../../store/lnd.effects';
import { OnChainReceiveComponent } from './on-chain-receive.component';
import { ADDRESS_TYPES } from '../../../shared/services/consts-enums-functions';
import { OnChainGeneratedAddressComponent } from '../../../shared/components/data-modal/on-chain-generated-address/on-chain-generated-address.component';
import { openAlert } from '../../../store/rtl.actions';
import { getNewAddress, setInfo } from '../../store/lnd.actions';

describe('OnChainReceiveComponent', () => {
  let component: OnChainReceiveComponent;
  let fixture: ComponentFixture<OnChainReceiveComponent>;

  beforeEach(waitForAsync(() => {
    TestBed.configureTestingModule({
      declarations: [OnChainReceiveComponent],
      imports: [
        BrowserAnimationsModule,
        SharedModule,
        StoreModule.forRoot({ root: RootReducer, lnd: LNDReducer, cln: CLNReducer, ecl: ECLReducer })
      ],
      providers: [
        CommonService,
        { provide: DataService, useClass: mockDataService },
        { provide: LNDEffects, useClass: mockLNDEffects }
      ]
    }).
      compileComponents();
  }));

  beforeEach(() => {
    fixture = TestBed.createComponent(OnChainReceiveComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  it('should ask the node for an address of the chosen type, and show the one it returns', fakeAsync(() => {
    (<any>TestBed.inject(LNDEffects)).setNewAddress = of('bcrt1qnewaddress');
    const dispatchSpy = spyOn(TestBed.inject(Store), 'dispatch');
    component.selectedAddressType = ADDRESS_TYPES[0];
    component.onGenerateAddress();
    tick();

    expect(dispatchSpy.calls.allArgs().map((args) => args[0])).toEqual([
      getNewAddress({ payload: ADDRESS_TYPES[0] }),
      openAlert({ payload: { data: { address: 'bcrt1qnewaddress', addressType: 'Bech32 (P2WKH)', component: OnChainGeneratedAddressComponent } } })
    ]);
  }));

  it('should ask for a Taproot address unless another type is chosen', () => {
    const dispatchSpy = spyOn(TestBed.inject(Store), 'dispatch');
    component.onGenerateAddress();

    expect(dispatchSpy.calls.argsFor(0)).toEqual([getNewAddress({ payload: ADDRESS_TYPES[2] })]);
    expect(ADDRESS_TYPES[2].addressCode).toBe('p2tr');
  });

  it('should offer Taproot addresses only on LND 0.15.0 and above', () => {
    const store = TestBed.inject(Store);
    store.dispatch(setInfo({ payload: <any>{ version: '0.14.3-beta commit=v0.14.3-beta' } }));
    expect(component.addressTypes.map((addressType) => addressType.addressCode)).toEqual(['bech32', 'p2sh-segwit']);

    store.dispatch(setInfo({ payload: <any>{ version: '0.18.3-beta commit=v0.18.3-beta' } }));
    expect(component.addressTypes.map((addressType) => addressType.addressCode)).toEqual(['bech32', 'p2sh-segwit', 'p2tr']);
  });

  afterEach(() => {
    TestBed.resetTestingModule();
  });
});
