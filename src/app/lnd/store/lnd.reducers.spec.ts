import { LNDReducer } from './lnd.reducers';
import { initLNDState, LNDState } from './lnd.state';
import {
  addInvoice, addOffer, removeChannel, removePeer, resetLNDStore, saveOfferInvoice,
  setAllLightningTransactions, setBalanceBlockchain, setChannels, setClosedChannels, setFees,
  setForwardingHistory, setInfo, setInvoices, setNetwork, setOffers, setPageSettings, setPayments,
  setPeers, setPendingChannels, setTransactions, setUTXOs, updateInvoice, updateLNDAPICallStatus,
  updateOffer, updatePayment
} from './lnd.actions';
import { getSpendableBalance } from './lnd.selector';
import { APICallStatusEnum, LND_DEFAULT_PAGE_SETTINGS, SortOrderEnum } from '../../shared/services/consts-enums-functions';
import { Channel, ClosedChannel, Invoice, Payment, Peer, Transaction, UTXO } from '../../shared/models/lndModels';

describe('LNDReducer', () => {
  const freshState = (): LNDState => JSON.parse(JSON.stringify(initLNDState));

  describe('default and reset actions', () => {
    it('should return initial state on unknown action', () => {
      const state = freshState();
      const result = LNDReducer(state, { type: 'VOID' });
      expect(result).toEqual(state);
    });

    it('should reset modified state back to initLNDState', () => {
      const modified = {
        ...freshState(),
        information: { alias: 'alice', identity_pubkey: '02aaa' },
        peers: [{ pub_key: '02bbb', alias: 'bob' } as Peer],
        channels: [{ chan_id: '100', active: true } as Channel]
      };
      const result = LNDReducer(modified, resetLNDStore());
      expect(result).toEqual(initLNDState);
    });
  });

  describe('updateLNDAPICallStatus', () => {
    it('should update the specified API call status without mutating the prior state', () => {
      const state = freshState();
      const result = LNDReducer(state, updateLNDAPICallStatus({
        payload: {
          action: 'FetchInfo',
          status: APICallStatusEnum.ERROR,
          statusCode: '503',
          message: 'Node unavailable',
          URL: '/api/lnd/getinfo',
          filePath: ''
        }
      }));

      expect(result.apisCallStatus.FetchInfo).toEqual({
        status: APICallStatusEnum.ERROR,
        statusCode: '503',
        message: 'Node unavailable',
        URL: '/api/lnd/getinfo',
        filePath: ''
      });
      expect(result.apisCallStatus.FetchPeers).toEqual(state.apisCallStatus.FetchPeers);
      expect(state.apisCallStatus.FetchInfo.status).toBe(APICallStatusEnum.UN_INITIATED);
    });

    it('should leave apisCallStatus unchanged when payload.action is empty', () => {
      const state = freshState();
      const result = LNDReducer(state, updateLNDAPICallStatus({
        payload: { action: '', status: APICallStatusEnum.COMPLETED }
      }));
      expect(result.apisCallStatus).toEqual(state.apisCallStatus);
    });
  });

  describe('basic setters', () => {
    it('should set info, fees, network, blockchain balance, closed channels, and pending channels', () => {
      let state = freshState();
      state = LNDReducer(state, setInfo({ payload: { alias: 'alice', identity_pubkey: '02aaa' } }));
      state = LNDReducer(state, setFees({ payload: { day_fee_sum: 120, daily_tx_count: 3 } }));
      state = LNDReducer(state, setNetwork({ payload: { num_nodes: 15000, num_channels: 50000 } }));
      state = LNDReducer(state, setBalanceBlockchain({ payload: { total_balance: 100000, confirmed_balance: 80000, unconfirmed_balance: 20000 } }));
      state = LNDReducer(state, setClosedChannels({ payload: [{ chan_id: '999', remote_alias: 'carol' } as ClosedChannel] }));
      state = LNDReducer(state, setPendingChannels({
        payload: {
          pendingChannels: { total_limbo_balance: 5000 },
          pendingChannelsSummary: {
            open: { num_channels: 1, limbo_balance: 5000 },
            closing: { num_channels: 0, limbo_balance: 0 },
            force_closing: { num_channels: 0, limbo_balance: 0 },
            waiting_close: { num_channels: 0, limbo_balance: 0 },
            total_channels: 1,
            total_limbo_balance: 5000
          }
        }
      }));

      expect(state.information.alias).toBe('alice');
      expect(state.fees.day_fee_sum).toBe(120);
      expect(state.networkInfo.num_nodes).toBe(15000);
      expect(state.blockchainBalance.confirmed_balance).toBe(80000);
      expect(state.closedChannels.length).toBe(1);
      expect(state.pendingChannels.total_limbo_balance).toBe(5000);
      expect(state.pendingChannelsSummary.total_channels).toBe(1);
    });
  });

  describe('peers', () => {
    it('should set and remove a peer by pub_key', () => {
      const peer1 = { pub_key: '02aaa', alias: 'alice' } as Peer;
      const peer2 = { pub_key: '03bbb', alias: 'bob' } as Peer;
      let state = LNDReducer(freshState(), setPeers({ payload: [peer1, peer2] }));
      expect(state.peers).toEqual([peer1, peer2]);

      state = LNDReducer(state, removePeer({ payload: { pubkey: '02aaa' } }));
      expect(state.peers).toEqual([peer2]);
    });

    it('should keep peers unchanged when removing a pubkey that does not exist', () => {
      const peer1 = { pub_key: '02aaa', alias: 'alice' } as Peer;
      const state = LNDReducer(freshState(), setPeers({ payload: [peer1] }));
      const result = LNDReducer(state, removePeer({ payload: { pubkey: '03unknown' } }));
      expect(result.peers).toEqual([peer1]);
    });
  });

  describe('channels', () => {
    it('should compute active/inactive channel summaries and lightning balances, coercing numeric strings', () => {
      const channels = [
        { chan_id: '1', channel_point: 'tx1:0', active: true, local_balance: '400000' as any, remote_balance: '100000' as any },
        { chan_id: '2', channel_point: 'tx2:0', active: true, local_balance: 250000, remote_balance: undefined },
        { chan_id: '3', channel_point: 'tx3:0', active: false, local_balance: '300000' as any, remote_balance: '200000' as any },
        { chan_id: '4', channel_point: 'tx4:0', active: false }
      ] as Channel[];

      const result = LNDReducer(freshState(), setChannels({ payload: channels }));

      expect(result.channels.length).toBe(4);
      expect(result.channelsSummary).toEqual({
        active: { num_channels: 2, capacity: 650000 },
        inactive: { num_channels: 2, capacity: 300000 }
      });
      // Inactive channels must not contribute to active lightning balance.
      expect(result.lightningBalance).toEqual({ local: 650000, remote: 100000 });
      expect(result.channels[1].remote_balance).toBe(0);
      expect(result.channels[3].local_balance).toBe(0);
    });

    it('should produce zeroed summaries and balances for an empty or null channel list', () => {
      const emptyResult = LNDReducer(freshState(), setChannels({ payload: [] }));
      expect(emptyResult.channelsSummary).toEqual({ active: { num_channels: 0, capacity: 0 }, inactive: { num_channels: 0, capacity: 0 } });
      expect(emptyResult.lightningBalance).toEqual({ local: 0, remote: 0 });

      const nullResult = LNDReducer(freshState(), setChannels({ payload: null as any }));
      expect(nullResult.lightningBalance).toEqual({ local: 0, remote: 0 });
    });

    it('should remove a channel by channel_point and ignore missing channel points', () => {
      const ch1 = { chan_id: '1', channel_point: 'tx1:0', active: true, local_balance: 1000 } as Channel;
      const ch2 = { chan_id: '2', channel_point: 'tx2:1', active: true, local_balance: 2000 } as Channel;
      let state = LNDReducer(freshState(), setChannels({ payload: [ch1, ch2] }));

      state = LNDReducer(state, removeChannel({ payload: { channelPoint: 'tx1:0' } }));
      expect(state.channels.map((c) => c.channel_point)).toEqual(['tx2:1']);

      const unchanged = LNDReducer(state, removeChannel({ payload: { channelPoint: 'missing:0' } }));
      expect(unchanged.channels.map((c) => c.channel_point)).toEqual(['tx2:1']);
    });
  });

  describe('invoices and payments', () => {
    it('should preserve total_invoices when setInvoices payload omits it, and overwrite when provided', () => {
      let state = LNDReducer(freshState(), setInvoices({
        payload: { invoices: [{ payment_request: 'lnbc1', state: 'OPEN' } as Invoice], total_invoices: 42 }
      }));
      expect(state.listInvoices.total_invoices).toBe(42);

      state = LNDReducer(state, setInvoices({
        payload: { invoices: [{ payment_request: 'lnbc2', state: 'SETTLED' } as Invoice] }
      }));
      expect(state.listInvoices.total_invoices).toBe(42);
      expect(state.listInvoices.invoices[0].payment_request).toBe('lnbc2');
    });

    it('should prepend an invoice with addInvoice and update matching payment_request with updateInvoice', () => {
      const existing = { payment_request: 'lnbc1', memo: 'first', state: 'OPEN' } as Invoice;
      const added = { payment_request: 'lnbc2', memo: 'second', state: 'OPEN' } as Invoice;
      let state = LNDReducer(freshState(), setInvoices({ payload: { invoices: [existing], total_invoices: 1 } }));

      state = LNDReducer(state, addInvoice({ payload: added }));
      expect(state.listInvoices.invoices.map((i) => i.payment_request)).toEqual(['lnbc2', 'lnbc1']);

      state = LNDReducer(state, updateInvoice({ payload: { ...existing, state: 'SETTLED' } }));
      expect(state.listInvoices.invoices[1].state).toBe('SETTLED');
      expect(state.listInvoices.invoices[0].state).toBe('OPEN');
    });

    it('should update a payment matching payment_hash and keep allLightningTransactions in sync', () => {
      const pay1 = { payment_hash: 'hash1', status: 'IN_FLIGHT' } as Payment;
      const pay2 = { payment_hash: 'hash2', status: 'SUCCEEDED' } as Payment;
      let state = LNDReducer(freshState(), setPayments({ payload: { payments: [pay1, pay2] } }));
      expect(state.allLightningTransactions.listPaymentsAll.payments).toEqual([pay1, pay2]);

      state = LNDReducer(state, setAllLightningTransactions({
        payload: { listInvoicesAll: { invoices: [{ payment_request: 'lnbc1' } as Invoice], total_invoices: 1 }, listPaymentsAll: { payments: [] } }
      }));
      expect(state.allLightningTransactions.listInvoicesAll.total_invoices).toBe(1);
      expect(state.allLightningTransactions.listPaymentsAll.payments).toEqual([pay1, pay2]);

      state = LNDReducer(state, updatePayment({ payload: { ...pay1, status: 'SUCCEEDED' } }));
      expect(state.listPayments.payments[0].status).toBe('SUCCEEDED');
      expect(state.listPayments.payments[1].payment_hash).toBe('hash2');
    });
  });

  describe('UTXO and transaction label correlation', () => {
    it('should label UTXOs from matching transactions when transactions arrive before UTXOs', () => {
      const txs = [
        { tx_hash: 'tx-labeled', label: 'channel funding' } as Transaction,
        { tx_hash: 'tx-unlabeled', label: '' } as Transaction
      ];
      const utxos = [
        { outpoint: { txid_str: 'tx-labeled', output_index: 0 }, amount_sat: '50000' } as UTXO,
        { outpoint: { txid_str: 'tx-unlabeled', output_index: 1 }, amount_sat: '10000', label: 'stale' } as UTXO,
        { outpoint: { txid_str: 'tx-other', output_index: 0 }, amount_sat: '20000' } as UTXO
      ];

      let state = LNDReducer(freshState(), setTransactions({ payload: txs }));
      state = LNDReducer(state, setUTXOs({ payload: utxos }));

      expect(state.utxos[0].label).toBe('channel funding');
      expect(state.utxos[1].label).toBe('');
      expect(state.utxos[2].label).toBe('');
    });

    it('should label existing UTXOs when UTXOs arrive before transactions', () => {
      const utxos = [
        { outpoint: { txid_str: 'tx-late', output_index: 0 }, amount_sat: '75000' } as UTXO,
        { amount_sat: '15000' } as UTXO
      ];
      const txs = [{ tx_hash: 'tx-late', label: 'cold storage' } as Transaction];

      let state = LNDReducer(freshState(), setUTXOs({ payload: utxos }));
      state = LNDReducer(state, setTransactions({ payload: txs }));

      expect(state.utxos[0].label).toBe('cold storage');
      expect(state.utxos[1].label).toBe('');
    });
  });

  describe('setForwardingHistory', () => {
    it('should map alias_in and alias_out from open and closed channels with chan_id fallback', () => {
      const state: LNDState = {
        ...freshState(),
        channels: [
          { chan_id: '111', remote_alias: 'alice' } as Channel,
          { chan_id: '222', remote_alias: '' } as Channel
        ],
        closedChannels: [
          { chan_id: '333', remote_alias: 'closed-bob' } as ClosedChannel
        ]
      };

      const result = LNDReducer(state, setForwardingHistory({
        payload: {
          last_offset_index: 2,
          forwarding_events: [
            { chan_id_in: '111', chan_id_out: '333', amt_in: '1000', amt_out: '999', fee: '1' },
            { chan_id_in: '222', chan_id_out: '999', amt_in: '500', amt_out: '499', fee: '1' }
          ]
        }
      }));

      expect(result.forwardingHistory.forwarding_events[0].alias_in).toBe('alice');
      expect(result.forwardingHistory.forwarding_events[0].alias_out).toBe('closed-bob');
      expect(result.forwardingHistory.forwarding_events[1].alias_in).toBe('222');
      expect(result.forwardingHistory.forwarding_events[1].alias_out).toBe('999');
    });

    it('should fall back to channel ids when no channels are stored, and return {} when forwarding_events is missing', () => {
      const state = freshState();
      const withNoChannels = LNDReducer(state, setForwardingHistory({
        payload: {
          forwarding_events: [{ chan_id_in: '111', chan_id_out: '222' }]
        }
      }));
      expect(withNoChannels.forwardingHistory.forwarding_events[0].alias_in).toBe('111');
      expect(withNoChannels.forwardingHistory.forwarding_events[0].alias_out).toBe('222');

      const empty = LNDReducer(state, setForwardingHistory({ payload: {} }));
      expect(empty.forwardingHistory).toEqual({});
    });
  });

  describe('setPageSettings', () => {
    it('should merge saved settings in default page/table order and fill missing entries with defaults', () => {
      const txDefault = LND_DEFAULT_PAGE_SETTINGS.find((p) => p.pageId === 'transactions')!;
      const customInvoicesTable = {
        ...JSON.parse(JSON.stringify(txDefault.tables.find((t) => t.tableId === 'invoices')!)),
        recordsPerPage: 50
      };
      const saved = [{ pageId: 'transactions', tables: [customInvoicesTable] }];

      const result = LNDReducer(freshState(), setPageSettings({ payload: saved }));

      expect(result.pageSettings.map((p) => p.pageId)).toEqual(LND_DEFAULT_PAGE_SETTINGS.map((p) => p.pageId));
      const txPage = result.pageSettings.find((p) => p.pageId === 'transactions')!;
      expect(txPage.tables.map((t) => t.tableId)).toEqual(txDefault.tables.map((t) => t.tableId));
      expect(txPage.tables.find((t) => t.tableId === 'invoices')!.recordsPerPage).toBe(50);
      expect(txPage.tables.find((t) => t.tableId === 'payments')).toEqual(txDefault.tables.find((t) => t.tableId === 'payments'));
    });

    it('should fall back to all defaults when payload is empty', () => {
      const result = LNDReducer(freshState(), setPageSettings({ payload: [] }));
      expect(result.pageSettings).toEqual(LND_DEFAULT_PAGE_SETTINGS);
    });

    it('should drop a saved page of a removed service', () => {
      const saved = [{ pageId: 'boltz', tables: [{ tableId: 'swap_out', recordsPerPage: 10, sortBy: 'status', sortOrder: SortOrderEnum.DESCENDING, columnSelectionSM: ['status'], columnSelection: ['status', 'id'] }] }];

      const result = LNDReducer(freshState(), setPageSettings({ payload: saved }));

      expect(result.pageSettings).toEqual(LND_DEFAULT_PAGE_SETTINGS);
    });
  });
});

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

describe('LND selector: getSpendableBalance', () => {
  it('should subtract anchor channel reserve from confirmed balance by default', () => {
    expect(getSpendableBalance({
      total_balance: 100000,
      confirmed_balance: 60000,
      unconfirmed_balance: 40000,
      reserved_balance_anchor_chan: 10000
    }, false)).toBe(50000);
  });

  it('should use total balance minus anchor reserve when spendUnconfirmed is true, including string values', () => {
    expect(getSpendableBalance({
      total_balance: '100000' as any,
      confirmed_balance: '60000' as any,
      unconfirmed_balance: '40000' as any,
      reserved_balance_anchor_chan: '10000' as any
    }, true)).toBe(90000);
  });

  it('should handle missing or zero balance fields safely', () => {
    expect(getSpendableBalance({}, false)).toBe(0);
    expect(getSpendableBalance(null as any, true)).toBe(0);
    expect(getSpendableBalance({ confirmed_balance: 10000, reserved_balance_anchor_chan: 10000 }, false)).toBe(0);
  });
});
