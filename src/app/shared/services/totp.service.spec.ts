import { TestBed } from '@angular/core/testing';

import { TotpService } from './totp.service';

describe('TotpService', () => {
  let service: TotpService;
  // RFC 6238 appendix B secret ("12345678901234567890" ascii) in base32.
  const rfcSecret = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';

  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [TotpService] });
    service = TestBed.inject(TotpService);
  });

  it('should generate 16 character base32 secrets', () => {
    const secret = service.generateSecret();
    expect(secret.length).toBe(16);
    expect(secret).toMatch(/^[A-Z2-7]+$/);
    expect(service.generateSecret()).not.toBe(secret);
  });

  it('should build the same keyuri as otplib.authenticator.keyuri', () => {
    // Exact output of authenticator.keyuri('', 'Ride The Lightning (RTL)', secret).
    expect(service.keyuri('', 'Ride The Lightning (RTL)', rfcSecret)).toBe(
      'otpauth://totp/Ride%20The%20Lightning%20(RTL):?secret=' + rfcSecret +
      '&period=30&digits=6&algorithm=SHA1&issuer=Ride%20The%20Lightning%20(RTL)'
    );
  });
});
