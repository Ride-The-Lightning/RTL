import { Component, OnInit, OnDestroy, Inject, ViewChild } from '@angular/core';
import { UntypedFormGroup, UntypedFormBuilder, Validators } from '@angular/forms';
import { Subject } from 'rxjs';
import { take, takeUntil } from 'rxjs/operators';
import { Store } from '@ngrx/store';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { MatSnackBar } from '@angular/material/snack-bar';
import { MatStepper } from '@angular/material/stepper';
import { faInfoCircle, faCopy, faExclamationTriangle } from '@fortawesome/free-solid-svg-icons';
import * as sha256 from 'sha256';

import { RTLConfiguration } from '../../../models/RTLconfig';
import { AuthConfig } from '../../../models/alertData';
import { RTLEffects } from '../../../../store/rtl.effects';
import { RTLState } from '../../../../store/rtl.state';
import { isAuthorized, updateApplicationSettings } from '../../../../store/rtl.actions';
import { TotpService } from '../../../services/totp.service';
import { DataService } from '../../../services/data.service';

@Component({
  standalone: false,
  selector: 'rtl-two-factor-auth',
  templateUrl: './two-factor-auth.component.html',
  styleUrls: ['./two-factor-auth.component.scss']
})
export class TwoFactorAuthComponent implements OnInit, OnDestroy {

  @ViewChild('stepper', { static: false }) stepper: MatStepper;
  public faExclamationTriangle = faExclamationTriangle;
  public faCopy = faCopy;
  public faInfoCircle = faInfoCircle;
  public flgValidated = false;
  public isTokenValid = true;
  private verifyingToken = false;
  public otpauth = '';
  public appConfig: RTLConfiguration | null = null;
  public flgEditable = true;
  public showDisableStepper = false;
  public passwordFormLabel = 'Authenticate with your RTL password';
  public secretFormLabel = 'Scan or copy the secret';
  public tokenFormLabel = 'Verify your authentication is working';
  public disableFormLabel = 'Disable two factor authentication';
  passwordFormGroup: UntypedFormGroup = this.formBuilder.group({
    hiddenPassword: ['', [Validators.required]],
    password: ['', [Validators.required]]
  });
  secretFormGroup: UntypedFormGroup = this.formBuilder.group({
    secret: [{ value: '', disabled: true }, Validators.required]
  });
  tokenFormGroup: UntypedFormGroup = this.formBuilder.group({
    token: ['', Validators.required]
  });
  disableFormGroup: UntypedFormGroup = this.formBuilder.group({});
  unSubs: Array<Subject<void>> = [new Subject(), new Subject()];

  constructor(
    public dialogRef: MatDialogRef<TwoFactorAuthComponent>, @Inject(MAT_DIALOG_DATA) public data: AuthConfig, private store: Store<RTLState>, private formBuilder: UntypedFormBuilder,
    private rtlEffects: RTLEffects, private snackBar: MatSnackBar, private totpService: TotpService, private dataService: DataService
  ) { }

  ngOnInit() {
    this.appConfig = this.data.appConfig || null;
    this.showDisableStepper = !!this.appConfig?.enable2FA;
    this.secretFormGroup = this.formBuilder.group({
      secret: [{ value: !this.appConfig?.enable2FA ? this.generateSecret() : '', disabled: true }, Validators.required]
    });
  }

  generateSecret() {
    const secret2fa = this.totpService.generateSecret();
    this.otpauth = this.totpService.keyuri('', 'Ride The Lightning (RTL)', secret2fa);
    return secret2fa;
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

  onCopySecret(payload: string) {
    this.snackBar.open('Secret code ' + this.secretFormGroup.controls.secret.value + ' copied.');
  }

  onVerifyToken(): boolean | void {
    if (this.appConfig?.enable2FA) {
      this.appConfig.enable2FA = false;
      this.appConfig.secret2FA = '';
      this.store.dispatch(updateApplicationSettings({ payload: { showSnackBar: false, message: 'Two factor authentication disabled successfully.', config: this.appConfig } }));
      this.generateSecret();
      this.isTokenValid = true;
    } else {
      if (!this.tokenFormGroup.controls.token.value || this.verifyingToken) {
        return true;
      }
      // The server checks the code, with the clock and the window a login will use. A check in
      // the browser needs WebCrypto, which a page opened over plain http does not have (#1850).
      // The answer takes a moment, so guard against a second click dispatching the update twice.
      this.verifyingToken = true;
      this.dataService.verify2FASetupToken(this.secretFormGroup.controls.secret.value, this.tokenFormGroup.controls.token.value).
        pipe(takeUntil(this.unSubs[0])).
        subscribe({
          next: (isTokenValid) => {
            this.verifyingToken = false;
            this.isTokenValid = isTokenValid;
            if (!this.isTokenValid) {
              this.tokenFormGroup.controls.token.setErrors({ notValid: true });
              return;
            }
            this.appConfig.enable2FA = true;
            this.appConfig.secret2FA = this.secretFormGroup.controls.secret.value;
            this.store.dispatch(updateApplicationSettings({ payload: { showSnackBar: false, message: 'Two factor authentication enabled successfully.', config: this.appConfig } }));
            this.tokenFormGroup.controls.token.setValue('');
            this.flgValidated = true;
          },
          error: () => {
            // Not an answer about the code: the request did not get one.
            this.verifyingToken = false;
            this.tokenFormGroup.controls.token.setErrors({ notVerified: true });
          }
        });
      return;
    }
    this.flgValidated = true;
  }

  stepSelectionChanged(event: any) {
    switch (event.selectedIndex) {
      case 0:
        this.passwordFormLabel = 'Authenticate with your RTL password';
        break;

      case 1:
        this.passwordFormLabel = 'User authenticated successfully';
        break;

      case 2:
        this.passwordFormLabel = 'User authenticated successfully';
        break;

      default:
        this.passwordFormLabel = 'Authenticate with your RTL password';
        break;
    }
    if (event.selectedIndex < event.previouslySelectedIndex) {
      if (event.selectedIndex === 0) {
        this.passwordFormGroup.controls.hiddenPassword.setValue('');
      }
    }
  }

  ngOnDestroy() {
    this.unSubs.forEach((unsub) => {
      unsub.next();
      unsub.complete();
    });
  }

}
