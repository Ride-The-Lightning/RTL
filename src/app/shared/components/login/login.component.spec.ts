import { ComponentFixture, TestBed } from '@angular/core/testing';
import { BrowserAnimationsModule } from '@angular/platform-browser/animations';
import { ReplaySubject, Subject } from 'rxjs';
import { MockStore, provideMockStore } from '@ngrx/store/testing';
import { provideMockActions } from '@ngrx/effects/testing';
import * as sha256 from 'sha256';

import { SharedModule } from '../../shared.module';
import { mockRTLStoreState } from '../../test-helpers/test-data';
import { mockDataService, mockLoggerService } from '../../test-helpers/mock-services';
import { CommonService } from '../../services/common.service';
import { DataService } from '../../services/data.service';
import { LoggerService } from '../../services/logger.service';
import { SessionService } from '../../services/session.service';
import { APICallStatusEnum, RTLActions } from '../../services/consts-enums-functions';
import { LoginTokenComponent } from '../data-modal/login-2fa-token/login-2fa-token.component';
import { RTLEffects } from '../../../store/rtl.effects';
import { initRootState } from '../../../store/rtl.state';
import { login, openAlert } from '../../../store/rtl.actions';
import { authorizedStatus, loginStatus, rootAppConfig } from '../../../store/rtl.selector';
import { LoginComponent } from './login.component';

describe('LoginComponent', () => {
  let fixture: ComponentFixture<LoginComponent>;
  let component: LoginComponent;
  let store: MockStore;
  let actions: ReplaySubject<any>;
  let closeAlert$: Subject<any>;
  let sessionData: { [key: string]: string };
  let dispatchSpy: jasmine.Spy;

  beforeEach(() => {
    actions = new ReplaySubject(1);
    closeAlert$ = new Subject();
    sessionData = {};

    TestBed.configureTestingModule({
      imports: [BrowserAnimationsModule, SharedModule],
      providers: [
        CommonService,
        { provide: DataService, useClass: mockDataService },
        { provide: LoggerService, useClass: mockLoggerService },
        { provide: RTLEffects, useValue: { closeAlert: closeAlert$.asObservable() } },
        {
          provide: SessionService,
          useValue: {
            getItem: (key: string) => sessionData[key],
            removeItem: (key: string) => { delete sessionData[key]; }
          }
        },
        provideMockStore({ initialState: mockRTLStoreState }),
        provideMockActions(() => actions)
      ]
    });

    store = TestBed.inject(MockStore);
    dispatchSpy = spyOn(store, 'dispatch').and.callThrough();
  });

  afterEach(() => {
    fixture?.destroy();
    store.resetSelectors();
  });

  const createComponent = () => {
    fixture = TestBed.createComponent(LoginComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  };

  it('should not dispatch login when password is empty', () => {
    createComponent();
    component.password = '';
    expect(component.onLogin()).toBeTrue();
    expect(dispatchSpy).not.toHaveBeenCalled();
  });

  it('should dispatch login with SHA-256 hashed password and defaultPassword false for a non-blacklisted password', () => {
    createComponent();
    component.password = 'MyStr0ngPassphrase!';
    component.onLogin();

    expect(dispatchSpy).toHaveBeenCalledOnceWith(login({
      payload: { password: sha256('MyStr0ngPassphrase!'), defaultPassword: false }
    }));
  });

  it('should flag blacklisted default passwords regardless of case', () => {
    createComponent();
    component.password = 'Password';
    component.onLogin();

    expect(dispatchSpy).toHaveBeenCalledOnceWith(login({
      payload: { password: sha256('Password'), defaultPassword: true }
    }));
  });

  it('should prompt for 2FA token when enable2FA is true and dispatch login only when a token is submitted', () => {
    store.overrideSelector(rootAppConfig, { ...initRootState.appConfig, enable2FA: true });
    createComponent();
    component.password = 'MyStr0ngPassphrase!';

    component.onLogin();

    expect(dispatchSpy).toHaveBeenCalledOnceWith(openAlert({
      payload: { maxWidth: '35rem', data: { component: LoginTokenComponent } }
    }));

    closeAlert$.next({ twoFAToken: '123456' });
    expect(dispatchSpy).toHaveBeenCalledWith(login({
      payload: { password: sha256('MyStr0ngPassphrase!'), defaultPassword: false, twoFAToken: '123456' }
    }));
  });

  it('should not dispatch login when the 2FA dialog is dismissed without a result', () => {
    store.overrideSelector(rootAppConfig, { ...initRootState.appConfig, enable2FA: true });
    createComponent();
    component.password = 'MyStr0ngPassphrase!';

    component.onLogin();
    dispatchSpy.calls.reset();
    closeAlert$.next(null);

    expect(dispatchSpy).not.toHaveBeenCalled();
  });

  it('should display login and authorization error messages from the store', () => {
    store.overrideSelector(loginStatus, { status: APICallStatusEnum.ERROR, message: 'Bad credentials.' });
    store.overrideSelector(authorizedStatus, { status: APICallStatusEnum.ERROR, message: { reason: 'expired' } as any });
    createComponent();

    expect(component.loginErrorMessage).toBe('Bad credentials.{"reason":"expired"}');
  });

  it('should read and clear logoutReason from sessionStorage and also accept logout action payloads', () => {
    sessionData.logoutReason = 'Session timed out.';
    createComponent();

    expect(component.logoutReason).toBe('Session timed out.');
    expect(sessionData.logoutReason).toBeUndefined();

    actions.next({ type: RTLActions.LOGOUT, payload: 'Authentication Failed' });
    expect(component.logoutReason).toBe('Authentication Failed');
  });

  it('should clear password, error, logoutReason, and visibility flag on resetData', () => {
    createComponent();
    component.password = 'secret';
    component.loginErrorMessage = 'Invalid';
    component.logoutReason = 'Timed out';
    component.flgShow = true;

    component.resetData();

    expect(component.password).toBe('');
    expect(component.loginErrorMessage).toBe('');
    expect(component.logoutReason).toBe('');
    expect(component.flgShow).toBeFalse();
  });
});
