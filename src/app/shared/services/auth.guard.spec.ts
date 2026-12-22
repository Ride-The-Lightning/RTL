import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router } from '@angular/router';
import { of } from 'rxjs';

import { AuthGuard, CLNUnlockedGuard, ECLUnlockedGuard, LNDUnlockedGuard } from './auth.guard';
import { SessionService } from './session.service';

describe('AuthGuard', () => {
  let routerSpy: jasmine.SpyObj<Router>;
  let sessionData: { [key: string]: any };

  const runGuard = (urlPath: string) => {
    routerSpy = jasmine.createSpyObj('Router', ['navigate']);
    TestBed.configureTestingModule({
      providers: [
        { provide: Router, useValue: routerSpy },
        { provide: ActivatedRoute, useValue: { snapshot: { url: urlPath ? [{ path: urlPath }] : [] } } },
        {
          provide: SessionService,
          useValue: {
            getItem: (key: string) => sessionData[key],
            watchSession: () => of(sessionData)
          }
        }
      ]
    });
    return TestBed.runInInjectionContext(() => AuthGuard()({} as any, {} as any));
  };

  beforeEach(() => {
    sessionData = {};
  });

  afterEach(() => {
    TestBed.resetTestingModule();
  });

  it('should block navigation when there is no session token', () => {
    expect(runGuard('lnd')).toBeFalse();
    expect(routerSpy.navigate).not.toHaveBeenCalled();
  });

  it('should allow navigation when a token is present and password change is not required', () => {
    sessionData = { token: 'valid-jwt', defaultPassword: 'false' };
    expect(runGuard('lnd')).toBeTrue();
    expect(routerSpy.navigate).not.toHaveBeenCalled();
  });

  it('should redirect to /settings/auth and block navigation when defaultPassword is true on non-auth routes', () => {
    sessionData = { token: 'limited-jwt', defaultPassword: 'true' };
    expect(runGuard('lnd')).toBeFalse();
    expect(routerSpy.navigate).toHaveBeenCalledOnceWith(['/settings/auth']);
  });

  it('should allow /settings and /auth routes while defaultPassword is true', () => {
    sessionData = { token: 'limited-jwt', defaultPassword: 'true' };
    expect(runGuard('settings')).toBeTrue();
    expect(routerSpy.navigate).not.toHaveBeenCalled();

    TestBed.resetTestingModule();
    expect(runGuard('auth')).toBeTrue();
    expect(routerSpy.navigate).not.toHaveBeenCalled();
  });

  it('should allow navigation when url snapshot is empty and token exists', () => {
    sessionData = { token: 'valid-jwt', defaultPassword: 'true' };
    expect(runGuard('')).toBeTrue();
    expect(routerSpy.navigate).not.toHaveBeenCalled();
  });

  it('should evaluate node unlock guards against SessionService.watchSession', () => {
    sessionData = { lndUnlocked: true, clnUnlocked: true, eclUnlocked: true };
    TestBed.configureTestingModule({
      providers: [
        { provide: SessionService, useValue: { watchSession: () => of(sessionData) } }
      ]
    });
    expect(TestBed.runInInjectionContext(() => LNDUnlockedGuard()({} as any, {} as any))).toBeTrue();
    expect(TestBed.runInInjectionContext(() => CLNUnlockedGuard()({} as any, {} as any))).toBeTrue();
    expect(TestBed.runInInjectionContext(() => ECLUnlockedGuard()({} as any, {} as any))).toBeTrue();
  });
});
