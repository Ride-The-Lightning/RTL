import { waitForAsync, ComponentFixture, TestBed } from '@angular/core/testing';
import { StoreModule } from '@ngrx/store';

import { RootReducer } from '../../../../../store/rtl.reducers';
import { LNDReducer } from '../../../../../lnd/store/lnd.reducers';
import { CLNReducer } from '../../../../../cln/store/cln.reducers';
import { ECLReducer } from '../../../../../eclair/store/ecl.reducers';
import { CommonService } from '../../../../../shared/services/common.service';
import { LoggerService } from '../../../../../shared/services/logger.service';
import { LoopService } from '../../../../../shared/services/loop.service';

import { SwapsComponent } from './swaps.component';
import { mockDataService, mockLoggerService, mockLoopService } from '../../../../test-helpers/mock-services';
import { SharedModule } from '../../../../shared.module';
import { BrowserAnimationsModule } from '@angular/platform-browser/animations';
import { DataService } from '../../../../services/data.service';
import { MatTableDataSource } from '@angular/material/table';

describe('SwapsComponent', () => {
  let component: SwapsComponent;
  let fixture: ComponentFixture<SwapsComponent>;

  beforeEach(waitForAsync(() => {
    TestBed.configureTestingModule({
      declarations: [SwapsComponent],
      imports: [
        BrowserAnimationsModule,
        SharedModule,
        StoreModule.forRoot({ root: RootReducer, lnd: LNDReducer, cln: CLNReducer, ecl: ECLReducer })
      ],
      providers: [
        CommonService,
        { provide: LoggerService, useClass: mockLoggerService },
        { provide: DataService, useClass: mockDataService },
        { provide: LoopService, useClass: mockLoopService }
      ]
    }).
      compileComponents();
  }));

  beforeEach(() => {
    fixture = TestBed.createComponent(SwapsComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  it('should keep the actions cell as a table-cell and align its inner wrapper', () => {
    component.displayedColumns = ['state', 'actions'];
    component.listSwaps = new MatTableDataSource<any>([{ state: 'SUCCESS' }]);
    fixture.detectChanges();
    const cell = fixture.nativeElement.querySelector('td.mat-column-actions') as HTMLElement;
    expect(getComputedStyle(cell).display).toBe('table-cell');
    const wrapper = cell.firstElementChild as HTMLElement;
    expect(wrapper.tagName).toBe('SPAN');
    expect(getComputedStyle(wrapper).display).toBe('flex');
    expect(getComputedStyle(wrapper).justifyContent).toMatch(/^(?:flex|flow)-end$/);
    expect(getComputedStyle(wrapper).alignItems).toBe('center');
  });

  it('should say who started a swap from the label loopd gives it', () => {
    expect(component.startedBy({ label: '[reserved]: easy-autoloop-out' })).toBe('Easy Autoloop');
    expect(component.startedBy({ label: '[reserved]: autoloop-out' })).toBe('Autoloop');
    expect(component.startedBy({ label: '[reserved]: autoloop-in' })).toBe('Autoloop');
    expect(component.startedBy({ label: '' })).toBe('Manual');
    expect(component.startedBy({ label: 'my autoloop note' })).toBe('Manual');
    expect(component.startedBy({})).toBe('Manual');
  });

  it('should show who started each swap in the Started By column and filter on it', () => {
    component.displayedColumns = ['state', 'started_by', 'actions'];
    component.loadSwapsTable([{ state: 'SUCCESS', label: '[reserved]: easy-autoloop-out' }, { state: 'SUCCESS', label: '' }]);
    fixture.detectChanges();
    const cells = () => Array.from<HTMLElement>(fixture.nativeElement.querySelectorAll('td.mat-column-started_by')).map((cell) => cell.textContent?.trim());
    expect(cells()).toEqual(['Easy Autoloop', 'Manual']);
    component.selFilterBy = 'started_by';
    component.selFilter = 'manual';
    component.applyFilter();
    fixture.detectChanges();
    expect(cells()).toEqual(['Manual']);
  });

  afterEach(() => {
    TestBed.resetTestingModule();
  });
});
