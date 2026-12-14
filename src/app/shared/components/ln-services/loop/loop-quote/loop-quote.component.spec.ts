import { waitForAsync, ComponentFixture, TestBed } from '@angular/core/testing';
import { BrowserAnimationsModule } from '@angular/platform-browser/animations';
import { SharedModule } from '../../../../shared.module';

import { LoopQuoteComponent } from './loop-quote.component';

describe('LoopQuoteComponent', () => {
  let component: LoopQuoteComponent;
  let fixture: ComponentFixture<LoopQuoteComponent>;

  beforeEach(waitForAsync(() => {
    TestBed.configureTestingModule({
      declarations: [LoopQuoteComponent],
      imports: [
        BrowserAnimationsModule,
        SharedModule
      ]
    }).
      compileComponents();
  }));

  beforeEach(() => {
    fixture = TestBed.createComponent(LoopQuoteComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  describe('Max Off-chain Prepay Routing Fee', () => {
    const shownFor = (quote: any) => {
      component.showPanel = false;
      component.quote = quote;
      fixture.detectChanges();
      const heading = Array.from<HTMLElement>(fixture.nativeElement.querySelectorAll('h4')).find((h4) => h4.textContent?.includes('Max Off-chain Prepay Routing Fee'));
      return heading?.nextElementSibling?.textContent?.trim();
    };

    it('should show 10 Sats plus the routing fee percentage of the quoted prepay amount', () => {
      expect(shownFor({ amount: 500000, prepay_amt_sat: '30000', off_chain_swap_routing_fee_percentage: 2 })).toBe('610');
    });

    it('should follow the routing fee percentage of the quote', () => {
      expect(shownFor({ amount: 500000, prepay_amt_sat: '30000', off_chain_swap_routing_fee_percentage: 5 })).toBe('1,510');
    });

    it('should use 2 percent when the quote carries no percentage', () => {
      expect(shownFor({ amount: 250000, prepay_amt_sat: '1337' })).toBe('36');
    });
  });

  afterEach(() => {
    TestBed.resetTestingModule();
  });
});
