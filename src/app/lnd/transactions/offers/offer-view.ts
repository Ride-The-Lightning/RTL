import { Offer } from '../../../shared/models/lndModels';

// What the offers screens show for an offer, worked out once per offer and not in a template.

export const OFFER_STATUS = { ACTIVE: 'Active', DISABLED: 'Disabled', EXPIRED: 'Expired' };

// Disabled wins over expired: enabling an expired offer still leaves it unusable, and the row
// then says so.
export const offerStatus = (offer: Offer, nowSeconds: number): string => {
  if (offer.disabled) { return OFFER_STATUS.DISABLED; }
  const expiry = +(offer.absolute_expiry || 0);
  return (expiry > 0 && expiry <= nowSeconds) ? OFFER_STATUS.EXPIRED : OFFER_STATUS.ACTIVE;
};

// Sats for display and sorting, with a fraction for an amount below one; 0 only for an offer
// that leaves the amount to the payer.
export const offerAmountSat = (offer: Offer): number => +(offer.amount_msat || 0) / 1000;

export const offerForDisplay = (offer: Offer, nowSeconds: number): Offer => ({ ...offer, amount_sat: offerAmountSat(offer), status: offerStatus(offer, nowSeconds) });
