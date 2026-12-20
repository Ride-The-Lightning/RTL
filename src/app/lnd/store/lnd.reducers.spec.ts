import { LNDReducer } from './lnd.reducers';
import { initLNDState } from './lnd.state';
import { addOffer, saveOfferInvoice, setInvoices, setOffers, updateOffer } from './lnd.actions';

describe('LND reducer: offers', () => {
  const first = { offer: 'lno1first', offer_hash: 'aa', disabled: false, description: 'first' };
  const second = { offer: 'lno1second', offer_hash: 'bb', disabled: false, description: 'second' };
  const loaded = LNDReducer(initLNDState, setOffers({ payload: { offers: [first, second], unavailable: '' } }));

  it('should start with no offers and nothing unavailable', () => {
    expect(initLNDState.listOffers).toEqual({ offers: [], unavailable: '' });
  });

  it('should store the listed offers, and why a node has none', () => {
    expect(loaded.listOffers.offers).toEqual([first, second]);
    const unavailable = LNDReducer(loaded, setOffers({ payload: { offers: [], unavailable: 'OFFERS_DISABLED' } }));
    expect(unavailable.listOffers).toEqual({ offers: [], unavailable: 'OFFERS_DISABLED' });
  });

  it('should add a created offer and keep the others', () => {
    const third = { offer: 'lno1third', offer_hash: 'cc', disabled: false, description: 'third' };
    const added = LNDReducer(loaded, addOffer({ payload: third }));
    expect(added.listOffers.offers.length).toBe(3);
    expect(added.listOffers.offers).toContain(third);
    expect(added.listOffers.offers).toContain(first);
    expect(loaded.listOffers.offers.length).toBe(2);
  });

  it('should change only the disabled state of the offer with the given hash', () => {
    const updated = LNDReducer(loaded, updateOffer({ payload: { offer_hash: 'bb', disabled: true } }));
    expect(updated.listOffers.offers).toEqual([first, { ...second, disabled: true }]);
    expect(LNDReducer(updated, updateOffer({ payload: { offer_hash: 'bb', disabled: false } })).listOffers.offers).toEqual([first, second]);
  });

  it('should change nothing for a hash that is not listed', () => {
    expect(LNDReducer(loaded, updateOffer({ payload: { offer_hash: 'zz', disabled: true } })).listOffers.offers).toEqual([first, second]);
  });
});

describe('LND reducer: an offer\'s invoice', () => {
  const plain = { r_hash: 'ab', payment_request: 'lnbcrt1plain', state: 'OPEN' };
  const paid = { r_hash: 'cd', payment_request: '', state: 'OPEN', bolt12_detail: { offer_hash: 'aa' } };
  const otherPaid = { r_hash: 'ce', payment_request: '', state: 'SETTLED', bolt12_detail: { offer_hash: 'aa' } };
  const loaded = () => LNDReducer(initLNDState, setInvoices({ payload: { invoices: [otherPaid, plain], total_invoices: 2 } }));

  it('should put a new invoice first and count it', () => {
    const state = LNDReducer(loaded(), saveOfferInvoice({ payload: paid }));
    expect(state.listInvoices.invoices).toEqual([paid, otherPaid, plain]);
    expect(state.listInvoices.total_invoices).toBe(3);
  });

  it('should replace the invoice with the same hash, and only that one', () => {
    const added = LNDReducer(loaded(), saveOfferInvoice({ payload: paid }));
    const settled = { ...paid, state: 'SETTLED' };
    const state = LNDReducer(added, saveOfferInvoice({ payload: settled }));
    expect(state.listInvoices.invoices).toEqual([settled, otherPaid, plain]);
    expect(state.listInvoices.total_invoices).toBe(3);
  });

  it('should not change the list it was given', () => {
    const before = loaded();
    const invoicesBefore = before.listInvoices.invoices;
    LNDReducer(before, saveOfferInvoice({ payload: paid }));
    expect(invoicesBefore).toEqual([otherPaid, plain]);
  });
});

