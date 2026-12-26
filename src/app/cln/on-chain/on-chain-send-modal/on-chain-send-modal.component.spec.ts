import { waitForAsync, ComponentFixture, TestBed } from '@angular/core/testing';
import { SharedModule } from '../../../shared/shared.module';
import { ScannedActionsSubject, Store, StoreModule } from '@ngrx/store';
import { Subject, throwError } from 'rxjs';
import { EffectsModule } from '@ngrx/effects';

import { RootReducer } from '../../../store/rtl.reducers';
import { LNDReducer } from '../../../lnd/store/lnd.reducers';
import { CLNReducer } from '../../../cln/store/cln.reducers';
import { setUTXOBalances } from '../../../cln/store/cln.actions';
import { ECLReducer } from '../../../eclair/store/ecl.reducers';
import { CommonService } from '../../../shared/services/common.service';
import { LoggerService } from '../../../shared/services/logger.service';

import { CLNOnChainSendModalComponent } from './on-chain-send-modal.component';
import { MatDialogRef, MAT_DIALOG_DATA } from '@angular/material/dialog';
import { mockCLEffects, mockDataService, mockLoggerService, mockECLEffects, mockLNDEffects, mockMatDialogRef, mockRTLEffects } from '../../../shared/test-helpers/mock-services';
import { RTLEffects } from '../../../store/rtl.effects';
import { BrowserAnimationsModule } from '@angular/platform-browser/animations';
import { DataService } from '../../../shared/services/data.service';

import { APICallStatusEnum, CLNActions } from '../../../shared/services/consts-enums-functions';

describe('CLNOnChainSendModalComponent', () => {
  let component: CLNOnChainSendModalComponent;
  let fixture: ComponentFixture<CLNOnChainSendModalComponent>;

  beforeEach(waitForAsync(() => {
    TestBed.configureTestingModule({
      declarations: [CLNOnChainSendModalComponent],
      imports: [
        BrowserAnimationsModule,
        SharedModule,
        StoreModule.forRoot({ root: RootReducer, lnd: LNDReducer, cln: CLNReducer, ecl: ECLReducer }),
        EffectsModule.forRoot([mockRTLEffects, mockLNDEffects, mockCLEffects, mockECLEffects])
      ],
      providers: [
        CommonService,
        { provide: LoggerService, useClass: mockLoggerService },
        { provide: DataService, useClass: mockDataService },
        { provide: MatDialogRef, useClass: mockMatDialogRef },
        { provide: MAT_DIALOG_DATA, useValue: { sweepAll: true } },
        { provide: RTLEffects, useClass: mockRTLEffects }
      ]
    }).
      compileComponents();
  }));

  beforeEach(() => {
    fixture = TestBed.createComponent(CLNOnChainSendModalComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  it('should offer only confirmed, unreserved coins', () => {
    const spendable = { txid: 'b', output: 0, status: 'confirmed', reserved: false, amount_msat: 4000000 };
    TestBed.inject(Store).dispatch(setUTXOBalances({
      payload: {
        utxos: [
          { txid: 'a', output: 0, status: 'confirmed', reserved: true, amount_msat: 6000000 },
          spendable,
          { txid: 'c', output: 1, status: 'unconfirmed', reserved: false, amount_msat: 5000000 }
        ],
        balance: { totalBalance: 9000, confBalance: 4000, unconfBalance: 5000 },
        localRemoteBalance: { localBalance: 0, remoteBalance: 0 }
      }
    }));
    expect(component.utxos).toEqual([spendable]);
  });

  describe('sending an amount in another unit', () => {
    let dispatch: jasmine.Spy;

    beforeEach(() => {
      dispatch = spyOn(TestBed.inject(Store), 'dispatch');
      // The suite opens the modal to sweep all funds; these cases use the Send Funds form.
      component.sweepAll = false;
      fixture.detectChanges();
      component.fiatConversion = true;
      component.amountUnits = ['Sats', 'BTC', 'USD'];
      component.transaction = { destination: 'bcrt1qexampleaddress', satoshi: 10 };
    });

    const sentPayloads = () => dispatch.calls.allArgs().map((args) => args[0]).filter((action) => action.type === CLNActions.SET_CHANNEL_TRANSACTION_CLN).map((action) => action.payload);
    const render = () => {
      fixture.detectChanges();
      return fixture.nativeElement.textContent;
    };

    it('asks to confirm a fiat amount, showing the Sats it will send, before sending', () => {
      component.selAmountUnit = 'USD';
      component.onSendFunds();
      const text = render();
      // 10 USD at the mocked rate of 33,438.82 USD per BTC.
      expect(text).toContain('29,905 Sats');
      expect(text).toContain('10.00 USD at 1 BTC = 33,438.82 USD');
      expect(sentPayloads().length).toBe(0);
      component.onConfirmSend();
      expect(sentPayloads().length).toBe(1);
      expect(sentPayloads()[0].satoshi).toBe(29905);
    });

    it('drops the confirmation when the amount is changed', async () => {
      component.selAmountUnit = 'USD';
      component.onSendFunds();
      expect(render()).toContain('29,905 Sats');
      // Template-driven ngModel binds its input once the form settles.
      await fixture.whenStable();
      const input: HTMLInputElement = fixture.nativeElement.querySelector('input[name="amount"]');
      input.value = '20';
      input.dispatchEvent(new Event('input'));
      expect(render()).not.toContain('29,905 Sats');
      component.onConfirmSend();
      expect(sentPayloads().length).toBe(0);
    });

    it('sends an amount in Sats without asking', () => {
      component.onSendFunds();
      expect(sentPayloads().length).toBe(1);
      expect(sentPayloads()[0].satoshi).toBe(10);
    });

    it('keeps the unit and shows the error when the conversion fails, and sends nothing', () => {
      spyOn(TestBed.inject(DataService), 'getFiatRates').and.returnValue(throwError(() => 'rates down'));
      component.selAmountUnit = 'USD';
      component.onSendFunds();
      expect(render()).toContain('Conversion Error');
      expect(component.selAmountUnit).toBe('USD');
      component.onSendFunds();
      component.onConfirmSend();
      expect(sentPayloads().length).toBe(0);
    });

    it('sends the fee rate and coins chosen while the confirmation is shown', () => {
      component.selAmountUnit = 'USD';
      component.onSendFunds();
      expect(render()).toContain('29,905 Sats');
      component.selFeeRate = 'urgent';
      component.selUTXOs = [{ txid: 'aa'.repeat(32), output: 1, amount_msat: 50000000 } as any];
      component.onConfirmSend();
      expect(sentPayloads().length).toBe(1);
      expect(sentPayloads()[0].feerate).toBe('urgent');
      expect(sentPayloads()[0].utxos).toEqual(['aa'.repeat(32) + ':1']);
    });

    it('sends a custom fee rate in Sats/vByte as whole sats per 1000 vBytes', () => {
      component.selFeeRate = 'customperkb';
      component.flgMinConf = false;
      component.customFeeRate = 16.1;
      component.onSendFunds();
      expect(sentPayloads().length).toBe(1);
      expect(sentPayloads()[0].feerate).toBe('16100perkb');
    });

    it('sends once when Confirm Send is clicked twice', () => {
      component.selAmountUnit = 'USD';
      component.onSendFunds();
      component.onConfirmSend();
      component.onConfirmSend();
      expect(sentPayloads().length).toBe(1);
    });

    it('shows no error from a conversion the operator has moved on from', () => {
      const conversion = new Subject<{ sats: number, summary: string }>();
      spyOn(TestBed.inject(CommonService), 'convertToSendSats').and.returnValue(conversion);
      component.selAmountUnit = 'USD';
      component.onSendFunds();
      // What the amount input does when it is edited.
      component.transaction.satoshi = 20;
      component.clearSendConfirmation();
      conversion.error('Currency Conversion Error.');
      expect(render()).not.toContain('Conversion Error');
    });

    it('applies a unit picked while the amount is empty', () => {
      component.transaction.satoshi = null;
      component.onAmountUnitChange({ value: 'BTC' });
      expect(component.selAmountUnit).toBe('BTC');
      component.transaction.satoshi = 0.0002;
      component.onSendFunds();
      expect(render()).toContain('20,000 Sats');
      component.onConfirmSend();
      expect(sentPayloads()[0].satoshi).toBe(20000);
    });

    it('keeps the confirmation and says why when the form is incomplete at Confirm Send', () => {
      component.selAmountUnit = 'USD';
      component.onSendFunds();
      expect(render()).toContain('29,905 Sats');
      // Switching to a custom fee rate without entering one.
      component.selFeeRate = 'customperkb';
      component.customFeeRate = null;
      component.onConfirmSend();
      const text = render();
      expect(sentPayloads().length).toBe(0);
      expect(text).toContain('29,905 Sats');
      expect(text).toContain('Please fill in all the required fields.');
    });

    it('drops the required-fields error once the corrected form is confirmed', () => {
      component.selAmountUnit = 'USD';
      component.onSendFunds();
      component.selFeeRate = 'customperkb';
      component.customFeeRate = null;
      component.onConfirmSend();
      expect(render()).toContain('Please fill in all the required fields.');
      component.customFeeRate = 5;
      component.onConfirmSend();
      expect(sentPayloads().length).toBe(1);
      expect(render()).not.toContain('Please fill in all the required fields.');
    });

    it('sends nothing more while a send is in progress, until it fails', () => {
      const sendFundsButton = () => Array.from(fixture.nativeElement.querySelectorAll('button')).find((button: HTMLButtonElement) => button.textContent.trim() === 'Send Funds') as HTMLButtonElement;
      component.selAmountUnit = 'USD';
      component.onSendFunds();
      component.onConfirmSend();
      expect(render()).not.toContain('29,905 Sats');
      expect(sendFundsButton().disabled).toBeTrue();
      // The second click of a double-click lands on Send Funds.
      component.onSendFunds();
      expect(render()).not.toContain('29,905 Sats');
      expect(sentPayloads().length).toBe(1);
      TestBed.inject(ScannedActionsSubject).next({ type: CLNActions.UPDATE_API_CALL_STATUS_CLN, payload: { action: 'SetChannelTransaction', status: APICallStatusEnum.ERROR, message: 'insufficient funds' } } as any);
      expect(render()).toContain('insufficient funds');
      expect(sendFundsButton().disabled).toBeFalse();
      component.onSendFunds();
      expect(render()).toContain('29,905 Sats');
    });

    it('sends an amount in Sats once while the send is in progress', () => {
      component.onSendFunds();
      component.onSendFunds();
      expect(sentPayloads().length).toBe(1);
    });
  });

  afterEach(() => {
    TestBed.resetTestingModule();
  });
});
