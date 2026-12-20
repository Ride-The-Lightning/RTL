import { waitForAsync, ComponentFixture, TestBed } from '@angular/core/testing';
import { RouterTestingModule } from '@angular/router/testing';
import { StoreModule } from '@ngrx/store';

import { RootReducer } from '../../../../store/rtl.reducers';
import { LNDReducer } from '../../../../lnd/store/lnd.reducers';
import { CLNReducer } from '../../../../cln/store/cln.reducers';
import { ECLReducer } from '../../../../eclair/store/ecl.reducers';
import { LoopService } from '../../../../shared/services/loop.service';

import { LoopComponent } from './loop.component';
import { SharedModule } from '../../../shared.module';
import { mockDataService, mockLoopService, mockRTLEffects } from '../../../test-helpers/mock-services';
import { CommonService } from '../../../services/common.service';
import { BrowserAnimationsModule } from '@angular/platform-browser/animations';
import { DataService } from '../../../services/data.service';
import { RTLEffects } from '../../../../store/rtl.effects';

describe('LoopComponent', () => {
  let component: LoopComponent;
  let fixture: ComponentFixture<LoopComponent>;

  beforeEach(waitForAsync(() => {
    TestBed.configureTestingModule({
      declarations: [LoopComponent],
      imports: [
        BrowserAnimationsModule,
        SharedModule,
        RouterTestingModule,
        StoreModule.forRoot({ root: RootReducer, lnd: LNDReducer, cln: CLNReducer, ecl: ECLReducer })
      ],
      providers: [
        CommonService,
        { provide: DataService, useClass: mockDataService },
        { provide: LoopService, useClass: mockLoopService },
        { provide: RTLEffects, useClass: mockRTLEffects }
      ]
    }).
      compileComponents();
  }));

  beforeEach(() => {
    fixture = TestBed.createComponent(LoopComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  describe('Easy Autoloop status', () => {
    const SETTINGS = { easy_autoloop: true, autoloop: true, easy_autoloop_local_target_sat: '2000000' };
    const shown = (settings: any) => {
      (TestBed.inject(LoopService) as unknown as mockLoopService).autoloopChanged.next(settings ? { settings, error: '' } : null);
      fixture.detectChanges();
      return (fixture.nativeElement.querySelector('.page-title-container') as HTMLElement).textContent?.includes('Easy Autoloop On');
    };

    it('should show beside the page title while Easy Autoloop is on', () => {
      expect(shown(SETTINGS)).toBeTrue();
    });

    it('should not show before the settings arrive, or while either switch is off', () => {
      expect(shown(null)).toBeFalse();
      expect(shown({ ...SETTINGS, easy_autoloop: false })).toBeFalse();
      expect(shown({ ...SETTINGS, autoloop: false })).toBeFalse();
    });

    it('should offer the Autoloop tab and show its settings there in place of the swaps', () => {
      expect(component.links.map((link) => link.name)).toEqual(['Loop Out', 'Loop In', 'Autoloop']);
      expect(fixture.nativeElement.querySelector('rtl-swaps')).not.toBeNull();
      component.activeTab = component.links[2];
      fixture.detectChanges();
      expect(fixture.nativeElement.querySelector('rtl-loop-autoloop')).not.toBeNull();
      expect(fixture.nativeElement.querySelector('rtl-swaps')).toBeNull();
    });
  });

  afterEach(() => {
    TestBed.resetTestingModule();
  });
});
