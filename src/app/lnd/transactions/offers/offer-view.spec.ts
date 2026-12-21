import { OFFER_STATUS, offerAmountSat, offerForDisplay, offerStatus } from './offer-view';

describe('LND offer view', () => {
  const NOW = 1800000000;

  it('should call an offer active while it is enabled and not expired', () => {
    expect(offerStatus({ disabled: false, absolute_expiry: '0' }, NOW)).toBe(OFFER_STATUS.ACTIVE);
    expect(offerStatus({ disabled: false, absolute_expiry: String(NOW + 1) }, NOW)).toBe(OFFER_STATUS.ACTIVE);
    expect(offerStatus({ disabled: false }, NOW)).toBe(OFFER_STATUS.ACTIVE);
  });

  it('should call an offer expired from its expiry time on', () => {
    expect(offerStatus({ disabled: false, absolute_expiry: String(NOW) }, NOW)).toBe(OFFER_STATUS.EXPIRED);
    expect(offerStatus({ disabled: false, absolute_expiry: String(NOW - 60) }, NOW)).toBe(OFFER_STATUS.EXPIRED);
  });

  it('should call a disabled offer disabled, expired or not', () => {
    expect(offerStatus({ disabled: true, absolute_expiry: '0' }, NOW)).toBe(OFFER_STATUS.DISABLED);
    expect(offerStatus({ disabled: true, absolute_expiry: String(NOW - 60) }, NOW)).toBe(OFFER_STATUS.DISABLED);
  });

  it('should give the amount in Sats, a fraction for less than one, and 0 only for an offer of any amount', () => {
    expect(offerAmountSat({ amount_msat: '21000000' })).toBe(21000);
    expect(offerAmountSat({ amount_msat: '1999' })).toBe(1.999);
    expect(offerAmountSat({ amount_msat: '500' })).toBe(0.5);
    expect(offerAmountSat({ amount_msat: '1' })).toBeGreaterThan(0);
    expect(offerAmountSat({ amount_msat: '0' })).toBe(0);
    expect(offerAmountSat({})).toBe(0);
  });

  it('should add the amount and status to an offer without changing the rest', () => {
    const offer = { offer: 'lno1abc', offer_hash: 'aa', disabled: true, amount_msat: '5000', decoded: true };
    expect(offerForDisplay(offer, NOW)).toEqual({ ...offer, amount_sat: 5, status: OFFER_STATUS.DISABLED });
  });
});
