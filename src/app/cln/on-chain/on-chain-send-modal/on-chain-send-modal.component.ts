import { Component, OnInit, OnDestroy, ViewChild, Inject } from '@angular/core';
import { UntypedFormBuilder, UntypedFormGroup, Validators } from '@angular/forms';
import { DecimalPipe } from '@angular/common';
import { Subject, combineLatest } from 'rxjs';
import { takeUntil, filter, take } from 'rxjs/operators';
import { Store } from '@ngrx/store';
import { Actions } from '@ngrx/effects';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { MatSnackBar } from '@angular/material/snack-bar';
import { MatStepper } from '@angular/material/stepper';
import { faExclamationTriangle, faInfoCircle } from '@fortawesome/free-solid-svg-icons';
import * as sha256 from 'sha256';

import { Node, RTLConfiguration } from '../../../shared/models/RTLconfig';
import { CLNOnChainSendFunds } from '../../../shared/models/alertData';
import { GetInfo, Balance, OnChain, UTXO, LocalRemoteBalance } from '../../../shared/models/clnModels';
import { CURRENCY_UNITS, CurrencyUnitEnum, CURRENCY_UNIT_FORMATS, ADDRESS_TYPES, FEE_RATE_TYPES, APICallStatusEnum, CLNActions, ScreenSizeEnum, getCLNFeeRatePerKb } from '../../../shared/services/consts-enums-functions';
import { CommonService } from '../../../shared/services/common.service';
import { LoggerService } from '../../../shared/services/logger.service';

import { RTLEffects } from '../../../store/rtl.effects';
import { RTLState } from '../../../store/rtl.state';
import { isAuthorized, openSnackBar } from '../../../store/rtl.actions';
import { setChannelTransaction } from '../../store/cln.actions';
import { rootAppConfig, rootSelectedNode } from '../../../store/rtl.selector';
import { clnNodeInformation, utxoBalances } from '../../store/cln.selector';
import { ApiCallStatusPayload } from '../../../shared/models/apiCallsPayload';
import { DataService } from '../../../shared/services/data.service';
import { RecommendedFeeRates } from '../../../shared/models/rtlModels';

@Component({
  standalone: false,
  selector: 'rtl-cln-on-chain-send-modal',
  templateUrl: './on-chain-send-modal.component.html',
  styleUrls: ['./on-chain-send-modal.component.scss']
})
export class CLNOnChainSendModalComponent implements OnInit, OnDestroy {

  @ViewChild('form', { static: true }) form: any;
  @ViewChild('formSweepAll', { static: false }) formSweepAll: any;
  @ViewChild('stepper', { static: false }) stepper: MatStepper;
  public faExclamationTriangle = faExclamationTriangle;
  public faInfoCircle = faInfoCircle;
  public sweepAll = false;
  public selNode: Node | null;
  public appConfig: RTLConfiguration;
  public addressTypes = [];
  public utxos: UTXO[] = [];
  public selUTXOs: UTXO[] = [];
  public flgUseAllBalance = false;
  public totalSelectedUTXOAmount: number | null = null;
  public selectedAddress = ADDRESS_TYPES[1];
  public blockchainBalance: Balance = {};
  public information: GetInfo = {};
  public newAddress = '';
  public transaction: OnChain | any = {};
  public feeRateTypes = FEE_RATE_TYPES;
  public selFeeRate = '';
  public customFeeRate = null;
  public flgMinConf = false;
  public minConfValue = null;
  public sendFundError = '';
  public sendConfirmation: { sats: number, summary: string } | null = null;
  private sendRequestId = 0;
  public sendInProgress = false;
  public fiatConversion = false;
  public amountUnits = CURRENCY_UNITS;
  public selAmountUnit = CURRENCY_UNITS[0];
  public currConvertorRate = {};
  public unitConversionValue = 0;
  public currencyUnitFormats = CURRENCY_UNIT_FORMATS;
  public advancedTitle = 'Advanced Options';
  public flgValidated = false;
  public flgEditable = true;
  public recommendedFee: RecommendedFeeRates = { fastestFee: 0, halfHourFee: 0, hourFee: 0 };
  public passwordFormLabel = 'Authenticate with your RTL password';
  public sendFundFormLabel = 'Sweep funds';
  public confirmFormLabel = 'Confirm sweep';
  public amountError = 'Amount is Required.';
  passwordFormGroup: UntypedFormGroup;
  sendFundFormGroup: UntypedFormGroup;
  confirmFormGroup: UntypedFormGroup;
  public screenSize = '';
  public screenSizeEnum = ScreenSizeEnum;
  private unSubs: Array<Subject<void>> = [new Subject(), new Subject(), new Subject(), new Subject(), new Subject(), new Subject(), new Subject(), new Subject(), new Subject(), new Subject()];

  constructor(
    public dialogRef: MatDialogRef<CLNOnChainSendModalComponent>,
    @Inject(MAT_DIALOG_DATA) public data: CLNOnChainSendFunds,
    private logger: LoggerService,
    private dataService: DataService,
    private store: Store<RTLState>,
    private commonService: CommonService,
    private decimalPipe: DecimalPipe,
    private actions: Actions,
    private formBuilder: UntypedFormBuilder,
    private rtlEffects: RTLEffects,
    private snackBar: MatSnackBar) {
    this.screenSize = this.commonService.getScreenSize();
  }

  ngOnInit() {
    this.dataService.getRecommendedFeeRates().pipe(takeUntil(this.unSubs[0])).subscribe({
      next: (rfRes: RecommendedFeeRates) => {
        this.recommendedFee = rfRes;
      }, error: (err) => {
        this.logger.error(err);
      }
    });
    this.sweepAll = this.data.sweepAll;
    this.passwordFormGroup = this.formBuilder.group({
      hiddenPassword: ['', [Validators.required]],
      password: ['', [Validators.required]]
    });
    this.sendFundFormGroup = this.formBuilder.group({
      transactionAddress: ['', Validators.required],
      selFeeRate: [null],
      customFeeRate: [null],
      flgMinConf: [false],
      minConfValue: [{ value: null, disabled: true }]
    });
    this.confirmFormGroup = this.formBuilder.group({});
    this.sendFundFormGroup.controls.flgMinConf.valueChanges.pipe(takeUntil(this.unSubs[1])).subscribe((flg) => {
      if (flg) {
        this.sendFundFormGroup.controls.selFeeRate.disable();
        this.sendFundFormGroup.controls.selFeeRate.setValue(null);
        this.sendFundFormGroup.controls.minConfValue.reset();
        this.sendFundFormGroup.controls.minConfValue.enable();
        this.sendFundFormGroup.controls.minConfValue.setValidators([Validators.required]);
        this.sendFundFormGroup.controls.minConfValue.setValue(null);
      } else {
        this.sendFundFormGroup.controls.selFeeRate.enable();
        this.sendFundFormGroup.controls.selFeeRate.setValue(null);
        this.sendFundFormGroup.controls.minConfValue.setValue(null);
        this.sendFundFormGroup.controls.minConfValue.disable();
        this.sendFundFormGroup.controls.minConfValue.setValidators(null);
        this.sendFundFormGroup.controls.minConfValue.setErrors(null);
      }
    });
    this.sendFundFormGroup.controls.selFeeRate.valueChanges.pipe(takeUntil(this.unSubs[2])).subscribe((feeRate) => {
      this.sendFundFormGroup.controls.customFeeRate.setValue(null);
      this.sendFundFormGroup.controls.customFeeRate.reset();
      if (feeRate === 'customperkb' && !this.sendFundFormGroup.controls.flgMinConf.value) {
        this.sendFundFormGroup.controls.customFeeRate.setValidators([Validators.required]);
      } else {
        this.sendFundFormGroup.controls.customFeeRate.setValidators(null);
      }
    });
    combineLatest([this.store.select(rootSelectedNode), this.store.select(rootAppConfig)]).pipe(takeUntil(this.unSubs[3])).
      subscribe(([selNode, appConfig]) => {
        this.fiatConversion = selNode.settings.fiatConversion;
        this.amountUnits = selNode.settings.currencyUnits;
        this.appConfig = appConfig;
      });
    this.store.select(clnNodeInformation).pipe(takeUntil(this.unSubs[4])).
      subscribe((nodeInfo: GetInfo) => {
        this.information = nodeInfo;
      });
    this.store.select(utxoBalances).pipe(takeUntil(this.unSubs[5])).
      subscribe((utxoBalancesSeletor: { utxos: UTXO[], balance: Balance, localRemoteBalance: LocalRemoteBalance, apiCallStatus: ApiCallStatusPayload }) => {
        this.utxos = this.commonService.sortAscByKey(utxoBalancesSeletor.utxos?.filter((utxo) => utxo.status === 'confirmed' && !utxo.reserved), 'value');
        this.logger.info(utxoBalancesSeletor);
      });
    this.actions.pipe(
      takeUntil(this.unSubs[6]),
      filter((action) => action.type === CLNActions.UPDATE_API_CALL_STATUS_CLN || action.type === CLNActions.SET_CHANNEL_TRANSACTION_RES_CLN)).
      subscribe((action: any) => {
        if (action.type === CLNActions.SET_CHANNEL_TRANSACTION_RES_CLN) {
          this.store.dispatch(openSnackBar({ payload: 'Fund Sent Successfully!' }));
          this.dialogRef.close();
        }
        if (action.type === CLNActions.UPDATE_API_CALL_STATUS_CLN && action.payload.status === APICallStatusEnum.ERROR && action.payload.action === 'SetChannelTransaction') {
          this.sendInProgress = false;
          this.sendFundError = action.payload.message;
        }
      });
  }

  onAuthenticate(): boolean | void {
    if (!this.passwordFormGroup.controls.password.value) {
      return true;
    }
    this.flgValidated = false;
    this.store.dispatch(isAuthorized({ payload: sha256(this.passwordFormGroup.controls.password.value).toString() }));
    this.rtlEffects.isAuthorizedRes.
      pipe(take(1)).
      subscribe((authRes) => {
        if (authRes !== 'ERROR') {
          this.passwordFormGroup.controls.hiddenPassword.setValue(this.passwordFormGroup.controls.password.value);
          this.stepper.next();
        } else {
          this.dialogRef.close();
          this.snackBar.open('Unauthorized User. Logging out from RTL.');
        }
      });
  }

  onSendFunds(): boolean | void {
    if (this.sendInProgress) {
      return true;
    }
    this.sendFundError = '';
    if (this.flgUseAllBalance) {
      this.transaction.satoshi = 'all';
    }
    if (this.sweepAll) {
      if (
        (!this.sendFundFormGroup.controls.transactionAddress.value || this.sendFundFormGroup.controls.transactionAddress.value === '') ||
        (this.sendFundFormGroup.controls.flgMinConf.value && (!this.sendFundFormGroup.controls.minConfValue.value || this.sendFundFormGroup.controls.minConfValue.value <= 0)) ||
        (this.selFeeRate === 'customperkb' && !this.flgMinConf && !this.customFeeRate)
      ) {
        return true;
      }
      this.transaction.satoshi = 'all';
      this.transaction.destination = this.sendFundFormGroup.controls.transactionAddress.value;
      if (this.sendFundFormGroup.controls.flgMinConf.value) {
        delete this.transaction.feerate;
        this.transaction.minconf = this.sendFundFormGroup.controls.flgMinConf.value ? this.sendFundFormGroup.controls.minConfValue.value : null;
      } else {
        delete this.transaction.minconf;
        this.transaction.feerate = (this.sendFundFormGroup.controls.selFeeRate.value === 'customperkb' &&
        !this.sendFundFormGroup.controls.flgMinConf.value && this.sendFundFormGroup.controls.customFeeRate.value) ?
          getCLNFeeRatePerKb(this.sendFundFormGroup.controls.customFeeRate.value) : this.sendFundFormGroup.controls.selFeeRate.value;
      }
      delete this.transaction.utxos;
      this.sendInProgress = true;
      this.store.dispatch(setChannelTransaction({ payload: this.transaction }));
    } else {
      if (!this.prepareTransaction()) {
        return true;
      }
      this.clearSendConfirmation();
      if (this.transaction.satoshi && this.transaction.satoshi !== 'all' && this.selAmountUnit !== CurrencyUnitEnum.SATS) {
        // Show the Sats the amount converts to, and send them only once the operator confirms.
        const requestId = this.sendRequestId;
        this.commonService.convertToSendSats(+this.transaction.satoshi, this.selAmountUnit, this.amountUnits[2], this.fiatConversion).
          pipe(takeUntil(this.unSubs[7])).
          subscribe({
            next: (converted) => {
              if (requestId === this.sendRequestId) {
                this.sendConfirmation = converted;
              }
            }, error: (err) => {
              if (requestId === this.sendRequestId) {
                this.sendFundError = 'Conversion Error: ' + err;
              }
            }
          });
      } else {
        this.sendInProgress = true;
        this.store.dispatch(setChannelTransaction({ payload: this.transaction }));
      }
    }
  }

  onConfirmSend() {
    if (!this.sendConfirmation || this.sendInProgress) {
      return;
    }
    if (!this.prepareTransaction()) {
      this.sendFundError = 'Please fill in all the required fields.';
      return;
    }
    // The confirmed Sats, with the rest of the form as it is now. Cleared first, so a second click doesn't send again.
    const sats = this.sendConfirmation.sats;
    this.clearSendConfirmation();
    this.sendFundError = '';
    this.sendInProgress = true;
    this.store.dispatch(setChannelTransaction({ payload: { ...this.transaction, satoshi: sats } }));
  }

  // Fills in the coins, min-conf and fee rate from the form as it is now; false when the form is incomplete.
  prepareTransaction(): boolean {
    if (this.selUTXOs.length && this.selUTXOs.length > 0) {
      this.transaction.utxos = [];
      this.selUTXOs.forEach((utxo: UTXO) => this.transaction.utxos?.push(utxo.txid + ':' + utxo.output));
    } else {
      delete this.transaction.utxos;
    }
    this.transaction.minconf = this.flgMinConf ? this.minConfValue : null;
    this.transaction['feerate'] = (this.selFeeRate === 'customperkb' && !this.flgMinConf && this.customFeeRate) ? getCLNFeeRatePerKb(this.customFeeRate) : this.selFeeRate !== '' ? this.selFeeRate : null;
    return !((!this.transaction.destination || this.transaction.destination === '') ||
      ((!this.transaction.satoshi || +this.transaction.satoshi <= 0)) ||
      (this.flgMinConf && (!this.transaction.minconf || this.transaction.minconf <= 0)) ||
      (this.selFeeRate === 'customperkb' && !this.flgMinConf && !this.customFeeRate));
  }

  clearSendConfirmation() {
    this.sendConfirmation = null;
    this.sendRequestId++;
  }


  resetData() {
    this.sendFundError = '';
    this.transaction = {};
    this.flgMinConf = false;
    this.totalSelectedUTXOAmount = null;
    this.selUTXOs = [];
    this.flgUseAllBalance = false;
    this.selAmountUnit = CURRENCY_UNITS[0];
    this.clearSendConfirmation();
  }

  stepSelectionChanged(event: any) {
    this.sendFundError = '';
    switch (event.selectedIndex) {
      case 0:
        this.passwordFormLabel = 'Authenticate with your RTL password';
        this.sendFundFormLabel = 'Sweep funds';
        break;

      case 1:
        this.passwordFormLabel = 'User authenticated successfully';
        this.sendFundFormLabel = 'Sweep funds';
        break;

      case 2:
        this.passwordFormLabel = 'User authenticated successfully';
        this.sendFundFormLabel = 'Sweep funds | Address: ' + this.sendFundFormGroup.controls.transactionAddress.value +
          (this.sendFundFormGroup.controls.flgMinConf.value ? (' | Min Confirmation Blocks: ' + this.sendFundFormGroup.controls.minConfValue.value) : (this.sendFundFormGroup.controls.selFeeRate.value ? (' | Fee Rate: ' +
            this.feeRateTypes.find((frType) => frType.feeRateId === this.sendFundFormGroup.controls.selFeeRate.value)?.feeRateType) : ''));
        break;

      default:
        this.passwordFormLabel = 'Authenticate with your RTL password';
        this.sendFundFormLabel = 'Sweep funds';
        break;
    }
    if (event.selectedIndex < event.previouslySelectedIndex) {
      if (event.selectedIndex === 0) {
        this.passwordFormGroup.controls.hiddenPassword.setValue('');
      }
    }
  }

  onUTXOSelectionChange(event: any) {
    if (this.selUTXOs.length && this.selUTXOs.length > 0) {
      this.totalSelectedUTXOAmount = this.selUTXOs?.reduce((total, curr) => (total + ((curr.amount_msat || 0) / 1000)), 0);
      if (this.flgUseAllBalance) {
        this.onUTXOAllBalanceChange();
      }
    } else {
      this.totalSelectedUTXOAmount = null;
      this.transaction.satoshi = null;
      this.flgUseAllBalance = false;
    }
  }

  onUTXOAllBalanceChange() {
    this.clearSendConfirmation();
    if (this.flgUseAllBalance) {
      this.transaction.satoshi = this.totalSelectedUTXOAmount;
      this.selAmountUnit = CURRENCY_UNITS[0];
    } else {
      this.transaction.satoshi = null;
    }
  }

  onAmountUnitChange(event: any) {
    const self = this;
    const prevSelectedUnit = (this.selAmountUnit === this.amountUnits[2]) ? CurrencyUnitEnum.OTHER : this.selAmountUnit;
    const currSelectedUnit = event.value === this.amountUnits[2] ? CurrencyUnitEnum.OTHER : event.value;
    this.clearSendConfirmation();
    if (!this.transaction.satoshi) {
      // Nothing to convert: the amount typed next is in the unit picked.
      this.selAmountUnit = event.value;
    } else if (this.selAmountUnit !== event.value) {
      this.commonService.convertCurrency(+this.transaction.satoshi, prevSelectedUnit, currSelectedUnit, this.amountUnits[2], this.fiatConversion).
        pipe(takeUntil(this.unSubs[8])).
        subscribe({
          next: (data) => {
            this.selAmountUnit = event.value;
            self.transaction.satoshi = self.decimalPipe.transform(data[currSelectedUnit], self.currencyUnitFormats[currSelectedUnit])?.replace(/,/g, '');
          }, error: (err) => {
            // Keep the amount in the unit it was typed in, and show that unit again.
            this.sendFundError = 'Conversion Error: ' + err;
            if (event.source) { event.source.value = this.selAmountUnit; }
          }
        });
    }
  }

  onAdvancedPanelToggle(isClosed: boolean) {
    if (isClosed) {
      this.advancedTitle = (this.selUTXOs.length && this.selUTXOs.length > 0) ? 'Advanced Options | Selected UTXOs: ' + this.selUTXOs.length + ' | Selected UTXO Amount: ' + this.decimalPipe.transform(this.totalSelectedUTXOAmount) + ' Sats' : 'Advanced Options';
    } else {
      this.advancedTitle = 'Advanced Options';
    }
  }

  ngOnDestroy() {
    this.unSubs.forEach((completeSub) => {
      completeSub.next(<any>null);
      completeSub.complete();
    });
  }

}
