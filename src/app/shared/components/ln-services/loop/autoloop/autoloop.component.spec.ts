import { waitForAsync, ComponentFixture, TestBed } from '@angular/core/testing';
import { BrowserAnimationsModule } from '@angular/platform-browser/animations';
import { Store, StoreModule } from '@ngrx/store';
import { Observable, of, Subject, throwError } from 'rxjs';

import { RootReducer } from '../../../../../store/rtl.reducers';
import { LNDReducer } from '../../../../../lnd/store/lnd.reducers';
import { CLNReducer } from '../../../../../cln/store/cln.reducers';
import { ECLReducer } from '../../../../../eclair/store/ecl.reducers';
import { RTLEffects } from '../../../../../store/rtl.effects';
import { RTLActions } from '../../../../services/consts-enums-functions';
import { LoopService } from '../../../../services/loop.service';
import { LoopAutoloop } from '../../../../models/loopModels';
import { SharedModule } from '../../../../shared.module';
import { mockLoopService } from '../../../../test-helpers/mock-services';

import { AutoloopComponent } from './autoloop.component';

// As RTL's /loop/autoloop answers for a loopd that has never had autoloop set up.
const OFF: LoopAutoloop = {
  easy_autoloop: false, easy_autoloop_local_target_sat: '0', autoloop_budget_sat: '335544', autoloop_budget_refresh_period_sec: '604800',
  fee_ppm: '20000', fee_categories_set: false, autoloop: false, rules_count: 0
};
const ON: LoopAutoloop = { ...OFF, easy_autoloop: true, autoloop: true, easy_autoloop_local_target_sat: '2000000' };

describe('AutoloopComponent', () => {
  let component: AutoloopComponent;
  let fixture: ComponentFixture<AutoloopComponent>;
  let loopService: mockLoopService;
  let store: Store;
  // What the confirmation dialog answers: true for its confirm button, false for Cancel.
  const effects: { closeConfirm: Observable<any> } = { closeConfirm: of<any>(true) };

  beforeEach(waitForAsync(() => {
    TestBed.configureTestingModule({
      declarations: [AutoloopComponent],
      imports: [
        BrowserAnimationsModule,
        SharedModule,
        StoreModule.forRoot({ root: RootReducer, lnd: LNDReducer, cln: CLNReducer, ecl: ECLReducer })
      ],
      providers: [
        { provide: LoopService, useClass: mockLoopService },
        { provide: RTLEffects, useValue: effects }
      ]
    }).
      compileComponents();
  }));

  beforeEach(() => {
    effects.closeConfirm = of<any>(true);
    fixture = TestBed.createComponent(AutoloopComponent);
    component = fixture.componentInstance;
    loopService = TestBed.inject(LoopService) as unknown as mockLoopService;
    store = TestBed.inject(Store);
    fixture.detectChanges();
  });

  const load = (settings: LoopAutoloop) => {
    loopService.autoloopChanged.next({ settings, error: '' });
    fixture.detectChanges();
  };
  const set = (name: string, value: any) => {
    component.autoloopForm.controls[name].setValue(value);
    component.autoloopForm.controls[name].markAsDirty();
  };
  const switchTo = (on: boolean) => {
    set('easyAutoloop', on);
    component.setEnabled();
  };
  const confirmations = (dispatch: jasmine.Spy) => dispatch.calls.allArgs().map((args) => args[0]).filter((action) => action.type === RTLActions.OPEN_CONFIRMATION);

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  it('should show the values loopd holds, in Sats, days and percent', () => {
    load(ON);
    expect(component.autoloopForm.getRawValue()).toEqual({ easyAutoloop: true, localTarget: 2000000, budget: 335544, budgetDays: 7, feePercent: 2 });
    expect(component.autoloopForm.controls.localTarget.enabled).toBeTrue();
  });

  it('should leave the target empty when loopd has none, and lock the values while the switch is off', () => {
    load(OFF);
    expect(component.autoloopForm.getRawValue()).toEqual({ easyAutoloop: false, localTarget: null, budget: 335544, budgetDays: 7, feePercent: 2 });
    ['localTarget', 'budget', 'budgetDays', 'feePercent'].forEach((name) => expect(component.autoloopForm.controls[name].disabled).withContext(name).toBeTrue());
  });

  it('should show the switch as off when loopd has Easy Autoloop set but its autoloop switch off', () => {
    load({ ...ON, autoloop: false });
    expect(component.isOn).toBeFalse();
    expect(component.autoloopForm.controls.easyAutoloop.value).toBeFalse();
  });

  it('should ask for confirmation with the values to be saved, and save them once confirmed', () => {
    load(OFF);
    const dispatch = spyOn(store, 'dispatch').and.callThrough();
    const update = spyOn(loopService, 'updateAutoloop').and.returnValue(of(ON));
    switchTo(true);
    set('localTarget', 2000000);
    set('budget', 50000);
    set('budgetDays', 14);
    set('feePercent', 1.5);
    component.onSave();
    const asked = confirmations(dispatch);
    expect(asked.length).toBe(1);
    const data = (asked[0] as any).payload.data;
    expect(data.alertTitle).toBe('Switch On Easy Autoloop');
    expect(data.yesBtnText).toBe('Switch On');
    expect(data.message.flat().map((field) => [field.title, field.value])).toEqual([
      ['Local Balance Target (Sats)', 2000000], ['Fee Limit per Swap', '1.5% of the swap amount'], ['Fee Budget (Sats)', 50000], ['Budget Period', '14 days']
    ]);
    expect(update).toHaveBeenCalledOnceWith({ easyAutoloop: true, localTargetSat: 2000000, budgetSat: 50000, budgetRefreshPeriodSec: 1209600, feePpm: 15000 });
  });

  it('should save nothing when the confirmation is cancelled', () => {
    effects.closeConfirm = of<any>(false);
    load(OFF);
    const update = spyOn(loopService, 'updateAutoloop').and.returnValue(of(ON));
    switchTo(true);
    set('localTarget', 2000000);
    component.onSave();
    expect(update).not.toHaveBeenCalled();
  });

  it('should ask again when the values are changed while Easy Autoloop is on', () => {
    load(ON);
    const dispatch = spyOn(store, 'dispatch').and.callThrough();
    spyOn(loopService, 'updateAutoloop').and.returnValue(of(ON));
    set('budget', 900000);
    component.onSave();
    const asked = confirmations(dispatch);
    expect(asked.length).toBe(1);
    expect((asked[0] as any).payload.data.alertTitle).toBe('Update Easy Autoloop');
  });

  it('should switch off without a confirmation and send the switch alone', () => {
    load(ON);
    const dispatch = spyOn(store, 'dispatch').and.callThrough();
    const update = spyOn(loopService, 'updateAutoloop').and.returnValue(of(OFF));
    switchTo(false);
    component.onSave();
    expect(confirmations(dispatch).length).toBe(0);
    expect(update).toHaveBeenCalledOnceWith({ easyAutoloop: false });
  });

  it('should not ask or save while a value is missing or not a whole number of Sats', () => {
    load(OFF);
    const dispatch = spyOn(store, 'dispatch').and.callThrough();
    const update = spyOn(loopService, 'updateAutoloop').and.returnValue(of(ON));
    switchTo(true);
    component.onSave();
    set('localTarget', 0);
    component.onSave();
    set('localTarget', 1000.5);
    component.onSave();
    set('localTarget', 2000000);
    set('feePercent', 101);
    component.onSave();
    expect(confirmations(dispatch).length).toBe(0);
    expect(update).not.toHaveBeenCalled();
  });

  it('should send an untouched budget period back exactly as loopd reported it', () => {
    load({ ...ON, autoloop_budget_refresh_period_sec: '3601' });
    expect(component.autoloopForm.controls.budgetDays.value).toBe(0.0417);
    set('budget', 50000);
    expect(component.buildUpdate().budgetRefreshPeriodSec).toBe(3601);
    set('budgetDays', 0.5);
    expect(component.buildUpdate().budgetRefreshPeriodSec).toBe(43200);
  });

  it('should leave the fee limit out, and locked, when loopd has fee limits per category', () => {
    load({ ...ON, fee_ppm: '0', fee_categories_set: true });
    expect(component.autoloopForm.controls.feePercent.disabled).toBeTrue();
    set('budget', 50000);
    expect(component.autoloopForm.valid).toBeTrue();
    expect(component.buildUpdate()).toEqual({ easyAutoloop: true, localTargetSat: 2000000, budgetSat: 50000, budgetRefreshPeriodSec: 604800 });
    const dispatch = spyOn(store, 'dispatch').and.callThrough();
    spyOn(loopService, 'updateAutoloop').and.returnValue(of(ON));
    component.onSave();
    expect((confirmations(dispatch)[0] as any).payload.data.message[0][1].value).toBe('Default of the Loop daemon');
  });

  it('should tell the operator about autoloop rules in use, on the screen and in the confirmation', () => {
    load({ ...OFF, autoloop: true, rules_count: 2 });
    expect(fixture.nativeElement.querySelector('.alert-warn')?.textContent).toContain('Autoloop rules set outside RTL are in use');
    const dispatch = spyOn(store, 'dispatch').and.callThrough();
    spyOn(loopService, 'updateAutoloop').and.returnValue(of(ON));
    switchTo(true);
    set('localTarget', 2000000);
    component.onSave();
    expect((confirmations(dispatch)[0] as any).payload.data.informationMessage).toContain('Loop does not act on them while Easy Autoloop is on');
  });

  it('should say nothing about rules that loopd is not acting on', () => {
    load({ ...OFF, autoloop: false, rules_count: 2 });
    expect(fixture.nativeElement.querySelector('.alert-warn')).toBeNull();
  });

  it('should show why the settings could not be read, and no form', () => {
    loopService.autoloopChanged.next({ settings: null, error: 'The Connected Loop Daemon Does Not Support Easy Autoloop.' });
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('.alert-danger')?.textContent).toContain('Does Not Support Easy Autoloop');
    expect(fixture.nativeElement.querySelector('form')).toBeNull();
  });

  // The dialog's answer stream is stubbed as one that stays open across dialogs, so the component
  // cannot rely on it ending by itself.
  it('should save only the values confirmed, not ones from a confirmation that was cancelled', () => {
    const answers = new Subject<any>();
    effects.closeConfirm = answers;
    load(ON);
    const update = spyOn(loopService, 'updateAutoloop').and.returnValue(of(ON));
    set('budget', 111111);
    component.onSave();
    answers.next(false);
    set('budget', 222222);
    component.onSave();
    answers.next(true);
    expect(update).toHaveBeenCalledOnceWith({ easyAutoloop: true, localTargetSat: 2000000, budgetSat: 222222, budgetRefreshPeriodSec: 604800, feePpm: 20000 });
  });

  // A save can fail after loopd has taken it, so what the screen shows afterwards is read from
  // loopd again; it is not left at what was typed or at what was shown before.
  it('should show a failed save on the screen and read the settings again', () => {
    load(OFF);
    spyOn(loopService, 'updateAutoloop').and.returnValue(throwError(() => new Error('The Settings Were Sent, But They Could Not Be Read Back From Loop.')));
    const fetch = spyOn(loopService, 'fetchAutoloop');
    switchTo(true);
    set('localTarget', 2000000);
    component.onSave();
    expect(fetch).toHaveBeenCalledTimes(1);
    // What the service does on that read: nothing held, then loopd's answer, which has it on.
    loopService.autoloopChanged.next(null);
    load(ON);
    expect(fixture.nativeElement.querySelector('.alert-danger')?.textContent).toContain('The Settings Were Sent');
    expect(fixture.nativeElement.querySelector('form')).not.toBeNull();
    expect(component.isOn).toBeTrue();
    expect(component.autoloopForm.controls.easyAutoloop.value).toBeTrue();
  });

  // The read after a failed save is likely to fail when the save's own read-back did, and that is
  // when the operator most needs to be told the settings were sent.
  it('should keep the reason of a failed save on screen when the read after it fails too', () => {
    load(OFF);
    spyOn(loopService, 'updateAutoloop').and.returnValue(throwError(() => new Error('The Settings Were Sent, But They Could Not Be Read Back From Loop.')));
    switchTo(true);
    set('localTarget', 2000000);
    component.onSave();
    loopService.autoloopChanged.next(null);
    loopService.autoloopChanged.next({ settings: null, error: 'Unable To Connect To Loop Server.' });
    fixture.detectChanges();
    const shown = Array.from<HTMLElement>(fixture.nativeElement.querySelectorAll('.alert-danger')).map((alert) => alert.textContent?.trim());
    expect(shown).toEqual(['Unable To Connect To Loop Server.', 'The Settings Were Sent, But They Could Not Be Read Back From Loop.']);
    expect(fixture.nativeElement.querySelector('form')).toBeNull();
  });

  it('should clear the message of a failed save on the next save or Reset', () => {
    load(ON);
    spyOn(loopService, 'updateAutoloop').and.returnValues(throwError(() => new Error('Refused')), of(ON), of(ON));
    set('budget', 1);
    component.onSave();
    expect(component.saveError).toBe('Refused');
    component.onReset();
    expect(component.saveError).toBe('');
    set('budget', 2);
    component.onSave();
    component.saveError = 'stale';
    set('budget', 3);
    component.onSave();
    expect(component.saveError).toBe('');
  });

  it('should show neither the form nor an error while the settings are being read again', () => {
    load(ON);
    loopService.autoloopChanged.next(null);
    fixture.detectChanges();
    expect(component.isOn).toBeFalse();
    expect(fixture.nativeElement.querySelector('form')).toBeNull();
    expect(fixture.nativeElement.querySelector('.alert-danger')).toBeNull();
    expect(fixture.nativeElement.querySelector('mat-progress-bar')).not.toBeNull();
  });

  it('should put the saved values back on Reset', () => {
    load(ON);
    switchTo(false);
    component.onReset();
    expect(component.autoloopForm.getRawValue()).toEqual({ easyAutoloop: true, localTarget: 2000000, budget: 335544, budgetDays: 7, feePercent: 2 });
    expect(component.autoloopForm.pristine).toBeTrue();
    expect(component.autoloopForm.controls.budget.enabled).toBeTrue();
  });

  afterEach(() => {
    TestBed.resetTestingModule();
  });
});
