import { CLNReducer } from './cln.reducers';
import { CLNState, initCLNState } from './cln.state';
import {
  addInvoice, addOffer, addPeer, addUpdateOfferBookmark, removeChannel, removeOfferBookmark,
  removePeer, resetCLNStore, setChannels, setFeeRates, setForwardingHistory, setInfo,
  setInvoices, setOfferBookmarks, setOffers, setPageSettings, setPayments, setPeers,
  setUTXOBalances, updateCLNAPICallStatus, updateInvoice, updateOffer
} from './cln.actions';
import { getoffer, nodeInfoAndBalanceAndNumPeers } from './cln.selector';
import { APICallStatusEnum, CLNForwardingEventsStatusEnum, CLN_DEFAULT_PAGE_SETTINGS, SortOrderEnum } from '../../shared/services/consts-enums-functions';
import { Channel, Invoice, Offer, OfferBookmark, Payment, Peer, UTXO } from '../../shared/models/clnModels';

describe('CLNReducer', () => {
  const freshState = (): CLNState => JSON.parse(JSON.stringify(initCLNState));

  describe('default and reset actions', () => {
    it('should return initial state on unknown action', () => {
      const state = freshState();
      expect(CLNReducer(state, { type: 'VOID' })).toEqual(state);
    });

    it('should reset modified state back to initCLNState', () => {
      const modified = {
        ...freshState(),
        information: { id: '02aaa', alias: 'cln-alice' },
        peers: [{ id: '03bbb', alias: 'bob' } as Peer]
      };
      expect(CLNReducer(modified, resetCLNStore())).toEqual(initCLNState);
    });
  });

  describe('updateCLNAPICallStatus', () => {
    it('should update the specified API call status without mutating prior state', () => {
      const state = freshState();
      const result = CLNReducer(state, updateCLNAPICallStatus({
        payload: {
          action: 'FetchChannels',
          status: APICallStatusEnum.ERROR,
          statusCode: '500',
          message: 'RPC failed',
          URL: '/api/cln/channels/listChannels',
          filePath: ''
        }
      }));

      expect(result.apisCallStatus.FetchChannels).toEqual({
        status: APICallStatusEnum.ERROR,
        statusCode: '500',
        message: 'RPC failed',
        URL: '/api/cln/channels/listChannels',
        filePath: ''
      });
      expect(state.apisCallStatus.FetchChannels.status).toBe(APICallStatusEnum.UN_INITIATED);
    });

    it('should leave apisCallStatus unchanged when payload.action is empty', () => {
      const state = freshState();
      const result = CLNReducer(state, updateCLNAPICallStatus({
        payload: { action: '', status: APICallStatusEnum.COMPLETED }
      }));
      expect(result.apisCallStatus).toEqual(state.apisCallStatus);
    });
  });

  describe('setInfo, setFeeRates, and setUTXOBalances', () => {
    it('should set node info and derive fees.feeCollected from fees_collected_msat', () => {
      const result = CLNReducer(freshState(), setInfo({
        payload: { id: '02aaa', alias: 'cln-node', fees_collected_msat: 125000 }
      }));

      expect(result.information.alias).toBe('cln-node');
      expect(result.fees).toEqual({ feeCollected: 125000 });
    });

    it('should store feeRates under perkb or perkw and leave state unchanged if neither is set', () => {
      const perKB = { perkb: { opening: 10000 } };
      const perKW = { perkw: { opening: 2500 } };

      let state = CLNReducer(freshState(), setFeeRates({ payload: perKB }));
      expect(state.feeRatesPerKB).toEqual(perKB);
      expect(state.feeRatesPerKW).toEqual({});

      state = CLNReducer(state, setFeeRates({ payload: perKW }));
      expect(state.feeRatesPerKW).toEqual(perKW);

      const unchanged = CLNReducer(state, setFeeRates({ payload: {} }));
      expect(unchanged.feeRatesPerKB).toEqual(perKB);
      expect(unchanged.feeRatesPerKW).toEqual(perKW);
    });

    it('should set utxos, balance, and localRemoteBalance, defaulting missing utxos to []', () => {
      const utxo = { txid: 'tx1', output: 0, value: 50000 } as UTXO;
      const withUtxos = CLNReducer(freshState(), setUTXOBalances({
        payload: {
          utxos: [utxo],
          balance: { totalBalance: 50000, confBalance: 50000, unconfBalance: 0 },
          localRemoteBalance: { localBalance: 100000, remoteBalance: 200000 }
        }
      }));
      expect(withUtxos.utxos).toEqual([utxo]);
      expect(withUtxos.balance.totalBalance).toBe(50000);
      expect(withUtxos.localRemoteBalance).toEqual({ localBalance: 100000, remoteBalance: 200000 });

      const missingUtxos = CLNReducer(freshState(), setUTXOBalances({
        payload: {
          utxos: null as any,
          balance: { totalBalance: 0 },
          localRemoteBalance: { localBalance: 0, remoteBalance: 0 }
        }
      }));
      expect(missingUtxos.utxos).toEqual([]);
    });
  });

  describe('peers and channels', () => {
    it('should set, add, and remove peers by id', () => {
      const peer1 = { id: '02aaa', alias: 'alice', connected: true, netaddr: ['10.0.0.1:9735'] } as Peer;
      const peer2 = { id: '03bbb', alias: 'bob', connected: true } as Peer;

      let state = CLNReducer(freshState(), setPeers({ payload: [peer1] }));
      state = CLNReducer(state, addPeer({ payload: peer2 }));
      expect(state.peers.map((p) => p.id)).toEqual(['02aaa', '03bbb']);

      state = CLNReducer(state, removePeer({ payload: { id: '02aaa' } }));
      expect(state.peers.map((p) => p.id)).toEqual(['03bbb']);

      const unchanged = CLNReducer(state, removePeer({ payload: { id: '03missing' } }));
      expect(unchanged.peers.map((p) => p.id)).toEqual(['03bbb']);
    });

    it('should store active, pending, and inactive channels', () => {
      const active = [{ short_channel_id: '100x1x0', alias: 'alice' } as Channel];
      const pending = [{ short_channel_id: '101x1x0', alias: 'bob' } as Channel];
      const inactive = [{ short_channel_id: '102x1x0', alias: 'carol' } as Channel];

      const result = CLNReducer(freshState(), setChannels({
        payload: { activeChannels: active, pendingChannels: pending, inactiveChannels: inactive }
      }));

      expect(result.activeChannels).toEqual(active);
      expect(result.pendingChannels).toEqual(pending);
      expect(result.inactiveChannels).toEqual(inactive);
    });

    it('should disconnect and clear netaddr on the matching peer when removeChannel is dispatched', () => {
      const peer1 = { id: '02aaa', alias: 'alice', connected: true, netaddr: ['10.0.0.1:9735'] } as Peer;
      const peer2 = { id: '03bbb', alias: 'bob', connected: true, netaddr: ['10.0.0.2:9735'] } as Peer;
      const state = CLNReducer(freshState(), setPeers({ payload: [peer1, peer2] }));

      const result = CLNReducer(state, removeChannel({ payload: { id: '02aaa', channelId: 'chan-1', force: false } }));

      expect(result.peers[0].connected).toBeFalse();
      expect(result.peers[0].netaddr).toBeUndefined();
      expect(result.peers[1].connected).toBeTrue();
      expect(result.peers[1].netaddr).toEqual(['10.0.0.2:9735']);
    });
  });

  describe('setForwardingHistory', () => {
    const stateWithChannels = (): CLNState => ({
      ...freshState(),
      fees: { feeCollected: 5000 },
      activeChannels: [{ short_channel_id: '100x1x0', alias: 'alice' } as Channel],
      pendingChannels: [{ short_channel_id: '200x1x0', alias: '' } as Channel],
      inactiveChannels: [{ short_channel_id: '300x1x0', alias: 'carol' } as Channel]
    });

    it('should map channel aliases across all channel buckets and store settled forwards with totalTxCount', () => {
      const result = CLNReducer(stateWithChannels(), setForwardingHistory({
        payload: {
          status: CLNForwardingEventsStatusEnum.SETTLED,
          totalForwards: 7,
          listForwards: [
            { in_channel: '100x1x0', out_channel: '300x1x0', fee_msat: 1000 },
            { in_channel: '200x1x0', out_channel: '999x1x0', fee_msat: 500 },
            { in_channel: '', out_channel: undefined as any }
          ]
        }
      }));

      expect(result.fees.totalTxCount).toBe(7);
      expect(result.forwardingHistory.listForwards[0].in_channel_alias).toBe('alice');
      expect(result.forwardingHistory.listForwards[0].out_channel_alias).toBe('carol');
      expect(result.forwardingHistory.listForwards[1].in_channel_alias).toBe('200x1x0');
      expect(result.forwardingHistory.listForwards[1].out_channel_alias).toBe('999x1x0');
      expect(result.forwardingHistory.listForwards[2].in_channel_alias).toBe('-');
      expect(result.forwardingHistory.listForwards[2].out_channel_alias).toBe('-');
    });

    it('should route FAILED and LOCAL_FAILED histories to their own slices and ignore unknown status', () => {
      const failed = CLNReducer(stateWithChannels(), setForwardingHistory({
        payload: {
          status: CLNForwardingEventsStatusEnum.FAILED,
          listForwards: [{ in_channel: '100x1x0', out_channel: '300x1x0' }]
        }
      }));
      expect(failed.failedForwardingHistory.listForwards.length).toBe(1);
      expect(failed.failedForwardingHistory.listForwards[0].in_channel_alias).toBe('alice');

      const localFailed = CLNReducer(freshState(), setForwardingHistory({
        payload: {
          status: CLNForwardingEventsStatusEnum.LOCAL_FAILED,
          listForwards: [{ in_channel: '500x1x0', out_channel: '' }]
        }
      }));
      expect(localFailed.localFailedForwardingHistory.listForwards[0].in_channel_alias).toBe('500x1x0');
      expect(localFailed.localFailedForwardingHistory.listForwards[0].out_channel_alias).toBe('-');

      const unknown = CLNReducer(freshState(), setForwardingHistory({
        payload: { status: 'UNKNOWN' as any, listForwards: [] }
      }));
      expect(unknown.forwardingHistory).toEqual({});
      expect(unknown.failedForwardingHistory).toEqual({});
      expect(unknown.localFailedForwardingHistory).toEqual({});
    });
  });

  describe('payments and invoices', () => {
    it('should set payments, set/add invoices, and mark a matching invoice paid on updateInvoice', () => {
      const payment = { payment_hash: 'ph1', amount_msat: 10000 } as Payment;
      const inv1 = { label: 'inv-1', status: 'unpaid', amount_msat: 5000 } as Invoice;
      const inv2 = { label: 'inv-2', status: 'unpaid', amount_msat: 8000 } as Invoice;

      let state = CLNReducer(freshState(), setPayments({ payload: [payment] }));
      expect(state.payments).toEqual([payment]);

      state = CLNReducer(state, setInvoices({ payload: { invoices: [inv1] } }));
      state = CLNReducer(state, addInvoice({ payload: inv2 }));
      expect(state.invoices.invoices.map((i) => i.label)).toEqual(['inv-2', 'inv-1']);

      state = CLNReducer(state, updateInvoice({
        payload: { label: 'inv-1', msat: 5000, preimage: 'preimage-abc' }
      }));
      expect(state.invoices.invoices[1].status).toBe('paid');
      expect(state.invoices.invoices[1].amount_received_msat).toBe(5000);
      expect(state.invoices.invoices[1].payment_preimage).toBe('preimage-abc');
      expect(state.invoices.invoices[0].status).toBe('unpaid');
    });
  });

  describe('offers and offer bookmarks', () => {
    it('should set, add, and update offers by offer_id', () => {
      const offer1 = { offer_id: 'off-1', bolt12: 'lno1aaa', active: true } as Offer;
      const offer2 = { offer_id: 'off-2', bolt12: 'lno1bbb', active: true } as Offer;

      let state = CLNReducer(freshState(), setOffers({ payload: [offer1] }));
      state = CLNReducer(state, addOffer({ payload: offer2 }));
      expect(state.offers.map((o) => o.offer_id)).toEqual(['off-2', 'off-1']);

      state = CLNReducer(state, updateOffer({ payload: { offer: { ...offer1, active: false } } }));
      expect(state.offers[1].active).toBeFalse();

      const unchanged = CLNReducer(state, updateOffer({ payload: { offer: { offer_id: 'missing', active: false } as Offer } }));
      expect(unchanged.offers.length).toBe(2);
    });

    it('should set, prepend, update in-place, and remove offer bookmarks by bolt12', () => {
      const bm1: OfferBookmark = { bolt12: 'lno1aaa', title: 'Coffee', amountMSat: 1000, lastUpdatedAt: '100', description: 'Espresso', issuer: 'Cafe' };
      const bm2: OfferBookmark = { bolt12: 'lno1bbb', title: 'Tea', amountMSat: 2000, lastUpdatedAt: '200', description: 'Green', issuer: 'Shop' };

      let state = CLNReducer(freshState(), setOfferBookmarks({ payload: [bm1] }));
      state = CLNReducer(state, addUpdateOfferBookmark({ payload: bm2 }));
      expect(state.offersBookmarks.map((b) => b.bolt12)).toEqual(['lno1bbb', 'lno1aaa']);

      state = CLNReducer(state, addUpdateOfferBookmark({
        payload: { bolt12: 'lno1aaa', title: 'Latte', amountMSat: 3000, lastUpdatedAt: '300', description: 'Oat latte', issuer: 'Roaster' }
      }));
      expect(state.offersBookmarks.length).toBe(2);
      expect(state.offersBookmarks[1]).toEqual({
        bolt12: 'lno1aaa',
        title: 'Latte',
        amountMSat: 3000,
        lastUpdatedAt: '300',
        description: 'Oat latte',
        issuer: 'Roaster'
      });

      state = CLNReducer(state, removeOfferBookmark({ payload: { bolt12: 'lno1bbb' } }));
      expect(state.offersBookmarks.map((b) => b.bolt12)).toEqual(['lno1aaa']);

      const unchanged = CLNReducer(state, removeOfferBookmark({ payload: { bolt12: 'lno1missing' } }));
      expect(unchanged.offersBookmarks.length).toBe(1);
    });
  });

  describe('setPageSettings', () => {
    it('should merge saved page settings in default order and fill missing tables/pages', () => {
      const routingDefault = CLN_DEFAULT_PAGE_SETTINGS.find((p) => p.pageId === 'routing')!;
      const firstTable = routingDefault.tables[0];
      const customTable = { ...JSON.parse(JSON.stringify(firstTable)), recordsPerPage: 25 };

      const result = CLNReducer(freshState(), setPageSettings({
        payload: [{ pageId: 'routing', tables: [customTable] }]
      }));

      expect(result.pageSettings.map((p) => p.pageId)).toEqual(CLN_DEFAULT_PAGE_SETTINGS.map((p) => p.pageId));
      const routingPage = result.pageSettings.find((p) => p.pageId === 'routing')!;
      expect(routingPage.tables.map((t) => t.tableId)).toEqual(routingDefault.tables.map((t) => t.tableId));
      expect(routingPage.tables[0].recordsPerPage).toBe(25);
    });

    it('should drop a saved page of a removed service', () => {
      const saved = [{ pageId: 'peerswap', tables: [{ tableId: 'swaps', recordsPerPage: 10, sortBy: 'created_at', sortOrder: SortOrderEnum.DESCENDING, columnSelectionSM: ['id', 'state'], columnSelection: ['id', 'alias', 'state'] }] }];

      const result = CLNReducer(freshState(), setPageSettings({ payload: saved }));

      expect(result.pageSettings).toEqual(CLN_DEFAULT_PAGE_SETTINGS);
    });
  });
});

describe('CLN selectors', () => {
  it('should find an offer by bolt12 string and compute peer count in nodeInfoAndBalanceAndNumPeers', () => {
    const offer = { offer_id: 'off-1', bolt12: 'lno1target' } as Offer;
    const state: CLNState = {
      ...JSON.parse(JSON.stringify(initCLNState)),
      information: { alias: 'cln-alice' },
      balance: { totalBalance: 1000 },
      peers: [{ id: 'p1' } as Peer, { id: 'p2' } as Peer],
      offers: [offer]
    };

    expect(getoffer('lno1target').projector(state)).toEqual(offer);
    expect(getoffer('lno1missing').projector(state)).toBeUndefined();
    expect(nodeInfoAndBalanceAndNumPeers.projector(state)).toEqual({
      information: { alias: 'cln-alice' },
      balance: { totalBalance: 1000 },
      numPeers: 2
    });
  });
});
