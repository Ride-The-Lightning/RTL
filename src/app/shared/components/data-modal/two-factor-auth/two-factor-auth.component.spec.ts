import { waitForAsync, ComponentFixture, TestBed } from '@angular/core/testing';
import { HttpClientTestingModule, HttpTestingController } from '@angular/common/http/testing';
import { TitleCasePipe } from '@angular/common';
import { MatDialogRef, MAT_DIALOG_DATA } from '@angular/material/dialog';
import { BrowserAnimationsModule } from '@angular/platform-browser/animations';
import { Store, StoreModule } from '@ngrx/store';

import { RootReducer } from '../../../../store/rtl.reducers';
import { LNDReducer } from '../../../../lnd/store/lnd.reducers';
import { CLNReducer } from '../../../../cln/store/cln.reducers';
import { ECLReducer } from '../../../../eclair/store/ecl.reducers';
import { RTLEffects } from '../../../../store/rtl.effects';
import { API_END_POINTS, RTLActions } from '../../../services/consts-enums-functions';
import { DataService } from '../../../services/data.service';
import { LoggerService } from '../../../services/logger.service';
import { mockLoggerService, mockMatDialogRef, mockRTLEffects } from '../../../test-helpers/mock-services';
import { SharedModule } from '../../../shared.module';
import { TwoFactorAuthComponent } from './two-factor-auth.component';

describe('TwoFactorAuthComponent: verifying the code while enabling 2FA', () => {
  const VERIFY_URL = API_END_POINTS.AUTHENTICATE_API + '/2fa/verify';
  let component: TwoFactorAuthComponent;
  let fixture: ComponentFixture<TwoFactorAuthComponent>;
  let http: HttpTestingController;
  let dispatchSpy: jasmine.Spy;

  beforeEach(waitForAsync(() => {
    TestBed.configureTestingModule({
      declarations: [TwoFactorAuthComponent],
      imports: [
        BrowserAnimationsModule,
        SharedModule,
        HttpClientTestingModule,
        StoreModule.forRoot({ root: RootReducer, lnd: LNDReducer, cln: CLNReducer, ecl: ECLReducer })
      ],
      providers: [
        DataService,
        TitleCasePipe,
        { provide: LoggerService, useClass: mockLoggerService },
        { provide: MatDialogRef, useClass: mockMatDialogRef },
        { provide: MAT_DIALOG_DATA, useValue: { appConfig: { enable2FA: false, secret2FA: '', nodes: [] } } },
        { provide: RTLEffects, useClass: mockRTLEffects }
      ]
    }).
      compileComponents();
  }));

  beforeEach(() => {
    fixture = TestBed.createComponent(TwoFactorAuthComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
    http = TestBed.inject(HttpTestingController);
    dispatchSpy = spyOn(TestBed.inject(Store), 'dispatch').and.callThrough();
  });

  afterEach(() => {
    http.verify();
    TestBed.resetTestingModule();
  });

  const settingsSaves = () => dispatchSpy.calls.allArgs().map(([action]) => action).filter((action) => action.type === RTLActions.UPDATE_APPLICATION_SETTINGS);
  const verify = (token: string) => {
    component.tokenFormGroup.controls.token.setValue(token);
    component.onVerifyToken();
    return http.expectOne(VERIFY_URL);
  };

  it('should ask the server whether the code matches the secret shown, also where the page has no WebCrypto', () => {
    // A page opened over plain http on anything but localhost has no crypto.subtle.
    spyOnProperty(Crypto.prototype, 'subtle', 'get').and.returnValue(undefined);
    const secret = component.secretFormGroup.controls.secret.value;

    const request = verify('123456');

    expect(secret).toMatch(/^[A-Z2-7]{16}$/);
    expect(request.request.method).toBe('POST');
    expect(request.request.body).toEqual({ secret: secret, token: '123456' });
    request.flush({ valid: true });
  });

  it('should enable 2FA with the secret shown once the server says the code is valid', () => {
    const secret = component.secretFormGroup.controls.secret.value;

    verify('123456').flush({ valid: true });

    expect(settingsSaves().length).toBe(1);
    expect(settingsSaves()[0].payload.config.enable2FA).toBeTrue();
    expect(settingsSaves()[0].payload.config.secret2FA).toBe(secret);
    expect(component.flgValidated).toBeTrue();
    expect(component.isTokenValid).toBeTrue();
  });

  it('should call a code the server says is not valid invalid, and save nothing', () => {
    verify('123456').flush({ valid: false });

    expect(component.tokenFormGroup.controls.token.errors).toEqual({ notValid: true });
    expect(settingsSaves().length).toBe(0);
    expect(component.flgValidated).toBeFalse();
    expect(component.appConfig.enable2FA).toBeFalse();
  });

  it('should say the code could not be verified when the request fails, not that it is invalid', () => {
    verify('123456').flush({ message: '2FA Verification Error', error: 'Server unreachable.' }, { status: 500, statusText: 'Internal Server Error' });

    expect(component.tokenFormGroup.controls.token.errors).toEqual({ notVerified: true });
    expect(settingsSaves().length).toBe(0);
    expect(component.flgValidated).toBeFalse();
  });

  it('should log out, as other requests do, when the session has ended by the time the code is sent', () => {
    verify('123456').flush({ message: 'Authentication Error', error: 'Authentication Failed! Please Login First!' }, { status: 401, statusText: 'Unauthorized' });

    const types = dispatchSpy.calls.allArgs().map(([action]) => action.type);
    expect(types).toContain(RTLActions.CLOSE_ALL_DIALOGS);
    expect(types).toContain(RTLActions.LOGOUT);
    expect(settingsSaves().length).toBe(0);
  });

  it('should send a code once while the answer is due, and again after it', () => {
    const first = verify('123456');
    component.onVerifyToken();
    first.flush({ valid: false });

    verify('654321').flush({ valid: true });

    expect(settingsSaves().length).toBe(1);
  });
});
