import { Component, OnInit, OnDestroy } from '@angular/core';
import { UntypedFormBuilder, UntypedFormGroup, Validators } from '@angular/forms';
import { Observable, Subject } from 'rxjs';
import { filter, switchMap, take, takeUntil } from 'rxjs/operators';
import { Store } from '@ngrx/store';
import { faInfoCircle, faExclamationTriangle } from '@fortawesome/free-solid-svg-icons';

import { AlertTypeEnum, DataTypeEnum } from '../../../../services/consts-enums-functions';
import { LoopAutoloop, LoopAutoloopState, LoopAutoloopUpdate } from '../../../../models/loopModels';
import { LightningBalance } from '../../../../models/lndModels';
import { ApiCallStatusPayload } from '../../../../models/apiCallsPayload';
import { LoopService } from '../../../../services/loop.service';

import { RTLEffects } from '../../../../../store/rtl.effects';
import { RTLState } from '../../../../../store/rtl.state';
import { openConfirmation, openSnackBar } from '../../../../../store/rtl.actions';
import { lightningBalance } from '../../../../../lnd/store/lnd.selector';

const SECONDS_IN_DAY = 86400;
const PPM_IN_PERCENT = 10000;

@Component({
  standalone: false,
  selector: 'rtl-loop-autoloop',
  templateUrl: './autoloop.component.html',
  styleUrls: ['./autoloop.component.scss']
})
export class AutoloopComponent implements OnInit, OnDestroy {

  public faInfoCircle = faInfoCircle;
  public faExclamationTriangle = faExclamationTriangle;
  public settings: LoopAutoloop | null = null;
  // loopd starts Easy Autoloop swaps only while its general autoloop switch is on as well.
  public isOn = false;
  // loopd applies its own default fee limit to Easy Autoloop swaps when limits are set per
  // category, and it does not take one overall limit alongside them.
  public feeEditable = true;
  // Threshold rules set outside RTL that loopd is acting on now; Easy Autoloop takes their place.
  public rulesRunning = false;
  public loadError = '';
  public saveError = '';
  public flgLoading = true;
  public localBalance = -1;
  public autoloopForm: UntypedFormGroup;
  private unSubs: Array<Subject<void>> = [new Subject(), new Subject(), new Subject()];

  constructor(private formBuilder: UntypedFormBuilder, private loopService: LoopService, private store: Store<RTLState>, private rtlEffects: RTLEffects) {
    this.autoloopForm = this.formBuilder.group({
      easyAutoloop: [false],
      localTarget: [null, [Validators.required, Validators.min(1), Validators.pattern(/^\d+$/)]],
      budget: [null, [Validators.required, Validators.min(1), Validators.pattern(/^\d+$/)]],
      budgetDays: [null, [Validators.required, Validators.min(1 / SECONDS_IN_DAY)]],
      feePercent: [null, [Validators.required, Validators.min(1 / PPM_IN_PERCENT), Validators.max(100)]]
    });
  }

  ngOnInit() {
    this.loopService.autoloopChanged.pipe(takeUntil(this.unSubs[0])).
      subscribe((state: LoopAutoloopState | null) => {
        this.flgLoading = !state;
        this.loadError = state?.error || '';
        this.settings = state?.settings || null;
        this.isOn = this.settings?.easy_autoloop === true && this.settings?.autoloop === true;
        this.feeEditable = !this.settings?.fee_categories_set;
        this.rulesRunning = this.settings?.autoloop === true && this.settings?.easy_autoloop !== true && (this.settings?.rules_count || 0) > 0;
        if (this.settings) { this.setForm(this.settings); }
      });
    this.store.select(lightningBalance).pipe(takeUntil(this.unSubs[1])).
      subscribe((balance: { lightningBalance: LightningBalance, apiCallStatus: ApiCallStatusPayload }) => {
        this.localBalance = (balance.lightningBalance && balance.lightningBalance.local !== undefined) ? +balance.lightningBalance.local : -1;
      });
  }

  setForm(settings: LoopAutoloop) {
    this.autoloopForm.reset({
      easyAutoloop: this.isOn,
      // loopd reports 0 for a target that was never set; Easy Autoloop needs one above zero.
      localTarget: +(settings.easy_autoloop_local_target_sat || 0) || null,
      budget: +(settings.autoloop_budget_sat || 0) || null,
      budgetDays: +(+(settings.autoloop_budget_refresh_period_sec || 0) / SECONDS_IN_DAY).toFixed(4) || null,
      feePercent: +(settings.fee_ppm || 0) / PPM_IN_PERCENT || null
    });
    this.setEnabled();
  }

  // The values are editable only while the switch is on: switching off saves the switch alone.
  setEnabled() {
    const on = this.autoloopForm.controls.easyAutoloop.value === true;
    ['localTarget', 'budget', 'budgetDays'].forEach((name) => (on ? this.autoloopForm.controls[name].enable() : this.autoloopForm.controls[name].disable()));
    if (on && this.feeEditable) { this.autoloopForm.controls.feePercent.enable(); } else { this.autoloopForm.controls.feePercent.disable(); }
  }

  buildUpdate(): LoopAutoloopUpdate {
    const value = this.autoloopForm.getRawValue();
    if (value.easyAutoloop !== true) { return { easyAutoloop: false }; }
    const update: LoopAutoloopUpdate = {
      easyAutoloop: true,
      localTargetSat: +value.localTarget,
      budgetSat: +value.budget,
      // An untouched period is sent back as loopd reported it: the field shows days, to four
      // decimals, and a period set elsewhere in seconds must not drift by being saved from here.
      budgetRefreshPeriodSec: this.autoloopForm.controls.budgetDays.dirty ? Math.round(+value.budgetDays * SECONDS_IN_DAY) : +(this.settings?.autoloop_budget_refresh_period_sec || 0)
    };
    if (this.feeEditable) { update.feePpm = Math.round(+value.feePercent * PPM_IN_PERCENT); }
    return update;
  }

  onSave(): boolean | void {
    this.saveError = '';
    if (this.autoloopForm.invalid) {
      this.autoloopForm.markAllAsTouched();
      return true;
    }
    const update = this.buildUpdate();
    if (!update.easyAutoloop) {
      this.save(update, this.loopService.updateAutoloop(update));
      return;
    }
    const value = this.autoloopForm.getRawValue();
    this.store.dispatch(openConfirmation({
      payload: {
        data: {
          type: AlertTypeEnum.CONFIRM,
          alertTitle: this.isOn ? 'Update Easy Autoloop' : 'Switch On Easy Autoloop',
          warningMessage: 'Loop will start Loop Out swaps by itself, and pay their fees from this node, without asking again.',
          informationMessage: this.rulesRunning ? 'Autoloop rules set outside RTL are in use on this Loop daemon. Loop does not act on them while Easy Autoloop is on.' : '',
          titleMessage: 'A swap is started whenever the total local balance of your channels is above the target, until the fee budget for the period is used up.',
          message: [
            [{ key: 'localTarget', value: update.localTargetSat, title: 'Local Balance Target (Sats)', width: 50, type: DataTypeEnum.NUMBER },
              { key: 'feeLimit', value: this.feeEditable ? value.feePercent + '% of the swap amount' : 'Default of the Loop daemon', title: 'Fee Limit per Swap', width: 50, type: DataTypeEnum.STRING }],
            [{ key: 'budget', value: update.budgetSat, title: 'Fee Budget (Sats)', width: 50, type: DataTypeEnum.NUMBER },
              { key: 'budgetDays', value: value.budgetDays + (+value.budgetDays === 1 ? ' day' : ' days'), title: 'Budget Period', width: 50, type: DataTypeEnum.STRING }]
          ],
          noBtnText: 'Cancel',
          yesBtnText: this.isOn ? 'Save Settings' : 'Switch On'
        }
      }
    }));
    // Nothing is sent unless the dialog is closed with its confirm button, and only this dialog's
    // answer counts: a later confirmation must not send these values.
    this.save(update, this.rtlEffects.closeConfirm.pipe(take(1), filter((confirmRes) => !!confirmRes), switchMap(() => this.loopService.updateAutoloop(update))));
  }

  save(update: LoopAutoloopUpdate, saved: Observable<any>) {
    const wasOn = this.isOn;
    saved.pipe(takeUntil(this.unSubs[2])).
      subscribe({
        next: () => {
          this.store.dispatch(openSnackBar({ payload: update.easyAutoloop ? (wasOn ? 'Easy Autoloop settings saved.' : 'Easy Autoloop switched on.') : 'Easy Autoloop switched off.' }));
        },
        // loopd may have taken the save even so (the read after it can fail), so the screen is
        // filled again from what loopd holds; the message stays until the next save or Reset.
        error: (err) => {
          this.saveError = err.message ? err.message : 'Unable to save the Autoloop settings.';
          this.loopService.fetchAutoloop();
        }
      });
  }

  onReset() {
    this.saveError = '';
    if (this.settings) { this.setForm(this.settings); }
  }

  ngOnDestroy() {
    this.unSubs.forEach((completeSub) => {
      completeSub.next(<any>null);
      completeSub.complete();
    });
  }

}
