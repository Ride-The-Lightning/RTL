import { waitForAsync, ComponentFixture, TestBed } from '@angular/core/testing';
import { RouterTestingModule } from '@angular/router/testing';
import { Store, StoreModule } from '@ngrx/store';

import { RootReducer } from '../../store/rtl.reducers';
import { LNDReducer } from '../../lnd/store/lnd.reducers';
import { setInfo } from '../../lnd/store/lnd.actions';
import { CLNReducer } from '../../cln/store/cln.reducers';
import { ECLReducer } from '../../eclair/store/ecl.reducers';
import { LoggerService } from '../../shared/services/logger.service';

import { TransactionsComponent } from './transactions.component';
import { SharedModule } from '../../shared/shared.module';
import { mockDataService, mockLoggerService } from '../../shared/test-helpers/mock-services';
import { CommonService } from '../../shared/services/common.service';
import { BrowserAnimationsModule } from '@angular/platform-browser/animations';
import { DataService } from '../../shared/services/data.service';

describe('TransactionsComponent', () => {
  let component: TransactionsComponent;
  let fixture: ComponentFixture<TransactionsComponent>;

  beforeEach(waitForAsync(() => {
    TestBed.configureTestingModule({
      declarations: [TransactionsComponent],
      imports: [
        BrowserAnimationsModule,
        SharedModule,
        RouterTestingModule,
        StoreModule.forRoot({ root: RootReducer, lnd: LNDReducer, cln: CLNReducer, ecl: ECLReducer })
      ],
      providers: [
        CommonService,
        { provide: LoggerService, useClass: mockLoggerService },
        { provide: DataService, useClass: mockDataService }
      ]
    }).
      compileComponents();
  }));

  beforeEach(() => {
    fixture = TestBed.createComponent(TransactionsComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  const tabs = () => component.links.map((link) => link.name);
  const setVersion = (version: string) => {
    TestBed.inject(Store).dispatch(setInfo({ payload: { identity_pubkey: '02ab', version } }));
    fixture.detectChanges();
  };

  it('should have no Offers tab before the node\'s version is known', () => {
    expect(tabs()).toEqual(['Payments', 'Invoices', 'Lookup']);
  });

  it('should have no Offers tab on an LND older than 0.22.0', () => {
    setVersion('0.21.1-beta commit=v0.21.1-beta');
    expect(tabs()).toEqual(['Payments', 'Invoices', 'Lookup']);
  });

  it('should put the Offers tab after Invoices on LND 0.22.0 and later', () => {
    setVersion('0.22.0-beta commit=v0.22.0-beta');
    expect(tabs()).toEqual(['Payments', 'Invoices', 'Offers', 'Lookup']);
    setVersion('0.23.1-beta commit=v0.23.1-beta');
    expect(tabs()).toEqual(['Payments', 'Invoices', 'Offers', 'Lookup']);
    expect(Array.from<HTMLElement>(fixture.nativeElement.querySelectorAll('a[mat-tab-link], .mat-mdc-tab-link')).map((tab) => (tab.textContent || '').trim())).toContain('Offers');
  });

  it('should take the Offers tab away again when the node is an older LND', () => {
    setVersion('0.22.0-beta commit=v0.22.0-beta');
    setVersion('0.20.0-beta commit=v0.20.0-beta');
    expect(tabs()).toEqual(['Payments', 'Invoices', 'Lookup']);
  });

  afterEach(() => {
    TestBed.resetTestingModule();
  });
});
