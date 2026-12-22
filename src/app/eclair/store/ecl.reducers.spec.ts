import { ECLReducer } from './ecl.reducers';
import {
  addInvoice, removeChannel, removePeer, resetECLStore, setActiveChannels, setChannelsStatus,
  setFees, setInactiveChannels, setInfo, setInvoices, setLightningBalance, setOnchainBalance,
  setPageSettings, setPayments, setPeers, setPendingChannels, setTransactions,
  updateChannelState, updateECLAPICallStatus, updateInvoice, updateRelayedPayment
} from './ecl.actions';
import { ECLState, initECLState } from './ecl.state';
import { Channel, Invoice, PaymentReceived, PaymentRelayed, Peer, Transaction } from '../../shared/models/eclModels';
import { APICallStatusEnum, ECL_DEFAULT_PAGE_SETTINGS } from '../../shared/services/consts-enums-functions';

const fromChannel = { channelId: 'chan-from', alias: 'alice', shortChannelId: '111x1x0' } as Channel;
const toChannel = { channelId: 'chan-to', alias: 'bob', shortChannelId: '222x1x0' } as Channel;

const relay = (type: string): PaymentRelayed => ({
  type, amountIn: 0, amountOut: 0,
  incoming: [{ channelId: 'chan-from', amount: 5000000 }],
  outgoing: [{ channelId: 'chan-to', amount: 4000000 }]
});

describe('ECLReducer', () => {
  const freshState = (): ECLState => JSON.parse(JSON.stringify(initECLState));

  describe('default, reset, and API call status', () => {
    it('should return initial state on unknown action and reset on resetECLStore', () => {
      const state = freshState();
      expect(ECLReducer(state, { type: 'VOID' })).toEqual(state);

      const modified = { ...state, information: { alias: 'ecl-node', nodeId: '02aaa' }, totalInvoices: 5 };
      expect(ECLReducer(modified, resetECLStore())).toEqual(initECLState);
    });

    it('should update an API call status without mutating prior state and ignore empty action names', () => {
      const state = freshState();
      const updated = ECLReducer(state, updateECLAPICallStatus({
        payload: {
          action: 'FetchPayments',
          status: APICallStatusEnum.ERROR,
          statusCode: '500',
          message: 'Audit failed',
          URL: '/api/ecl/payments',
          filePath: ''
        }
      }));
      expect(updated.apisCallStatus.FetchPayments.status).toBe(APICallStatusEnum.ERROR);
      expect(updated.apisCallStatus.FetchPayments.message).toBe('Audit failed');
      expect(state.apisCallStatus.FetchPayments.status).toBe(APICallStatusEnum.UN_INITIATED);

      const noop = ECLReducer(state, updateECLAPICallStatus({ payload: { action: '', status: APICallStatusEnum.COMPLETED } }));
      expect(noop.apisCallStatus).toEqual(state.apisCallStatus);
    });
  });

  describe('basic setters, peers, and channels', () => {
    it('should set info, fees, balances, channels status, channel buckets, and transactions', () => {
      let state = freshState();
      state = ECLReducer(state, setInfo({ payload: { alias: 'ecl-alice', nodeId: '02aaa' } }));
      state = ECLReducer(state, setFees({ payload: { daily_fee: 100, daily_txs: 2 } }));
      state = ECLReducer(state, setOnchainBalance({ payload: { total: 50000, confirmed: 40000, unconfirmed: 10000 } }));
      state = ECLReducer(state, setLightningBalance({ payload: { localBalance: 200000, remoteBalance: 300000 } }));
      state = ECLReducer(state, setActiveChannels({ payload: [fromChannel] }));
      state = ECLReducer(state, setPendingChannels({ payload: [toChannel] }));
      state = ECLReducer(state, setInactiveChannels({ payload: [{ channelId: 'chan-off' } as Channel] }));
      state = ECLReducer(state, setChannelsStatus({
        payload: { active: { channels: 1, capacity: 200000 }, inactive: { channels: 1, capacity: 0 }, pending: { channels: 1, capacity: 0 }, closing: { channels: 0, capacity: 0 } }
      }));
      state = ECLReducer(state, setTransactions({ payload: [{ txid: 'tx1', amount: 1000 } as Transaction] }));

      expect(state.information.alias).toBe('ecl-alice');
      expect(state.fees.daily_fee).toBe(100);
      expect(state.onchainBalance.confirmed).toBe(40000);
      expect(state.lightningBalance.localBalance).toBe(200000);
      expect(state.activeChannels.length).toBe(1);
      expect(state.pendingChannels.length).toBe(1);
      expect(state.inactiveChannels.length).toBe(1);
      expect(state.channelsStatus.active.channels).toBe(1);
      expect(state.transactions.length).toBe(1);
    });

    it('should remove a peer by nodeId and an active channel by channelId', () => {
      const peer1 = { nodeId: '02aaa', alias: 'alice' } as Peer;
      const peer2 = { nodeId: '03bbb', alias: 'bob' } as Peer;
      let state = ECLReducer(freshState(), setPeers({ payload: [peer1, peer2] }));
      state = ECLReducer(state, setActiveChannels({ payload: [fromChannel, toChannel] }));

      state = ECLReducer(state, removePeer({ payload: { nodeId: '02aaa' } }));
      expect(state.peers).toEqual([peer2]);
      expect(ECLReducer(state, removePeer({ payload: { nodeId: '03missing' } })).peers).toEqual([peer2]);

      state = ECLReducer(state, removeChannel({ payload: { channelId: 'chan-from' } }));
      expect(state.activeChannels).toEqual([toChannel]);
      expect(ECLReducer(state, removeChannel({ payload: { channelId: 'missing' } })).activeChannels).toEqual([toChannel]);
    });

    it('should update pending channel state replacing underscores with spaces when both channelId and remoteNodeId match', () => {
      const pending1 = { channelId: 'chan-1', nodeId: '02aaa', state: 'WAIT FOR FUNDING CONFIRMED' } as Channel;
      const pending2 = { channelId: 'chan-2', nodeId: '03bbb', state: 'WAIT FOR FUNDING CONFIRMED' } as Channel;
      const state = ECLReducer(freshState(), setPendingChannels({ payload: [pending1, pending2] }));

      const updated = ECLReducer(state, updateChannelState({
        payload: { channelId: 'chan-1', remoteNodeId: '02aaa', currentState: 'WAIT_FOR_CHANNEL_READY' }
      }));
      expect(updated.pendingChannels[0].state).toBe('WAIT FOR CHANNEL READY');
      expect(updated.pendingChannels[1].state).toBe('WAIT FOR FUNDING CONFIRMED');
    });
  });

  describe('setPayments', () => {
    it('keeps the type and fills amounts/aliases for parts-based relays in setPayments', () => {
      const state = { ...freshState(), activeChannels: [fromChannel, toChannel] };

      for (const type of ['on-the-fly-funding-payment-relayed', 'trampoline-payment-relayed']) {
        const result = ECLReducer(state, setPayments({ payload: { relayed: [relay(type)] } } as any));
        const stored = result.payments.relayed[0];

        expect(stored.type).toBe(type);
        expect(stored.amountIn).toBe(5000);
        expect(stored.amountOut).toBe(4000);
        expect(stored.fromChannelAlias).toBe('alice');
        expect(stored.toChannelAlias).toBe('bob');
        expect(stored.fromShortChannelId).toBe('111x1x0');
        expect(stored.toShortChannelId).toBe('222x1x0');
      }
    });

    it('should resolve sent payment recipient aliases from peers and part channel aliases from all channel lists', () => {
      const state: ECLState = {
        ...freshState(),
        peers: [{ nodeId: '02peer', alias: 'merchant' } as Peer],
        activeChannels: [fromChannel],
        inactiveChannels: [toChannel]
      };

      const result = ECLReducer(state, setPayments({
        payload: {
          sent: [
            {
              recipientNodeId: '02peer',
              parts: [{ toChannelId: 'chan-to', amount: 1000 }, { toChannelId: 'chan-unknown', amount: 500 }]
            },
            {
              recipientNodeId: '03unknown-node',
              parts: [{ toChannelId: 'chan-from', amount: 2000 }]
            }
          ]
        } as any
      }));

      expect(result.payments.sent[0].recipientNodeAlias).toBe('merchant');
      expect(result.payments.sent[0].parts[0].toChannelAlias).toBe('bob');
      expect(result.payments.sent[0].parts[1].toChannelAlias).toBe('chan-unknown');
      expect(result.payments.sent[1].recipientNodeAlias).toBe('03unknown-node');
      expect(result.payments.sent[1].parts[0].toChannelAlias).toBe('alice');
    });

    it('should resolve payment-relayed aliases and truncate unknown channel ids to 17 chars plus ellipsis', () => {
      const longUnknownId = 'abcdef0123456789abcdef0123456789';
      const state = { ...freshState(), activeChannels: [fromChannel] };

      const result = ECLReducer(state, setPayments({
        payload: {
          relayed: [
            { type: 'payment-relayed', fromChannelId: 'chan-from', toChannelId: longUnknownId, amountIn: 1000, amountOut: 990 }
          ]
        } as any
      }));

      const stored = result.payments.relayed[0];
      expect(stored.fromChannelAlias).toBe('alice');
      expect(stored.fromShortChannelId).toBe('111x1x0');
      expect(stored.toChannelAlias).toBe(longUnknownId.substring(0, 17) + '...');
      expect(stored.toShortChannelId).toBe('');
    });

    it('should sum multi-part relay incoming/outgoing msat amounts and truncate unknown channels when no channels are stored', () => {
      const longIn = '11111111111111111111111111111111';
      const longOut = '22222222222222222222222222222222';
      const result = ECLReducer(freshState(), setPayments({
        payload: {
          relayed: [{
            type: 'trampoline-payment-relayed',
            amountIn: 0,
            amountOut: 0,
            incoming: [{ channelId: longIn, amount: 2500000 }, { channelId: longIn, amount: 3500000 }],
            outgoing: [{ channelId: longOut, amount: 5500000 }]
          }]
        } as any
      }));

      const stored = result.payments.relayed[0];
      expect(stored.amountIn).toBe(6000);
      expect(stored.amountOut).toBe(5500);
      expect(stored.fromChannelAlias).toBe(longIn.substring(0, 17) + '...');
      expect(stored.toChannelAlias).toBe(longOut.substring(0, 17) + '...');
    });
  });

  describe('invoices', () => {
    it('should set invoices with defaults, prepend via addInvoice, and increment totalInvoices', () => {
      let state = ECLReducer(freshState(), setInvoices({ payload: { invoices: null as any, totalInvoices: 0 } }));
      expect(state.invoices).toEqual([]);
      expect(state.totalInvoices).toBe(0);

      const inv1 = { paymentHash: 'h1', status: 'unpaid', amount: 1000 } as Invoice;
      const inv2 = { paymentHash: 'h2', status: 'unpaid', amount: 2000 } as Invoice;
      state = ECLReducer(state, setInvoices({ payload: { invoices: [inv1], totalInvoices: 1 } }));
      state = ECLReducer(state, addInvoice({ payload: inv2 }));

      expect(state.invoices.map((i) => i.paymentHash)).toEqual(['h2', 'h1']);
      expect(state.totalInvoices).toBe(2);
    });

    it('should update an invoice from a WebSocket PaymentReceived event or a full Invoice payload', () => {
      const inv1 = { paymentHash: 'h1', status: 'unpaid', amount: 1000 } as Invoice;
      const inv2 = { paymentHash: 'h2', status: 'unpaid', amount: 2000 } as Invoice;
      const state = ECLReducer(freshState(), setInvoices({ payload: { invoices: [inv1, inv2], totalInvoices: 2 } }));

      const wsEvent: PaymentReceived = {
        type: 'payment-received',
        paymentHash: 'h1',
        parts: [{ amount: 1000000, timestamp: 1700000000500 }]
      };
      const afterWs = ECLReducer(state, updateInvoice({ payload: wsEvent }));
      expect(afterWs.invoices[0].status).toBe('received');
      expect(afterWs.invoices[0].amountSettled).toBe(1000);
      expect(afterWs.invoices[0].receivedAt).toBe(1700000001);
      expect(afterWs.invoices[1].status).toBe('unpaid');

      const replaced = ECLReducer(afterWs, updateInvoice({
        payload: { paymentHash: 'h2', status: 'expired', amount: 2000 } as Invoice
      }));
      expect(replaced.invoices[1].status).toBe('expired');
    });
  });

  describe('updateRelayedPayment', () => {
    it('should prepend the relayed event and update balances, fees, and channel balancedness', () => {
      const state: ECLState = {
        ...freshState(),
        payments: { relayed: [] },
        lightningBalance: { localBalance: 500000, remoteBalance: 500000 },
        channelsStatus: {
          active: { channels: 2, capacity: 500000 },
          inactive: { channels: 0, capacity: 0 },
          pending: { channels: 0, capacity: 0 },
          closing: { channels: 0, capacity: 0 }
        },
        fees: { daily_fee: 10, daily_txs: 1, weekly_fee: 20, weekly_txs: 2, monthly_fee: 30, monthly_txs: 3 },
        activeChannels: [
          { channelId: 'chan-from', alias: 'alice', shortChannelId: '111x1x0', toLocal: 200000, toRemote: 300000 } as Channel,
          { channelId: 'chan-to', alias: 'bob', shortChannelId: '222x1x0', toLocal: 300000, toRemote: 200000 } as Channel
        ]
      };

      const relayedEvent: PaymentRelayed = {
        type: 'payment-relayed',
        fromChannelId: 'chan-from',
        toChannelId: 'chan-to',
        amountIn: 50050,
        amountOut: 50000
      };

      const result = ECLReducer(state, updateRelayedPayment({ payload: relayedEvent }));

      expect(result.payments.relayed.length).toBe(1);
      expect(result.payments.relayed[0].fromChannelAlias).toBe('alice');
      expect(result.payments.relayed[0].toChannelAlias).toBe('bob');
      expect(result.lightningBalance).toEqual({ localBalance: 500050, remoteBalance: 499950 });
      expect(result.fees).toEqual({
        daily_fee: 60, daily_txs: 2,
        weekly_fee: 70, weekly_txs: 3,
        monthly_fee: 80, monthly_txs: 4
      });
      expect(result.activeChannels[0].toLocal).toBe(250050);
      expect(result.activeChannels[0].toRemote).toBe(249950);
      expect(result.activeChannels[0].balancedness).toBe(1);
      expect(result.activeChannels[1].toLocal).toBe(250000);
      expect(result.activeChannels[1].toRemote).toBe(250000);
      expect(result.activeChannels[1].balancedness).toBe(1);
    });
  });

  describe('setPageSettings', () => {
    it('should merge saved page settings in default order and fill missing pages/tables', () => {
      const txDefault = ECL_DEFAULT_PAGE_SETTINGS.find((p) => p.pageId === 'transactions')!;
      const customInvoices = {
        ...JSON.parse(JSON.stringify(txDefault.tables.find((t) => t.tableId === 'invoices')!)),
        recordsPerPage: 100
      };

      const result = ECLReducer(freshState(), setPageSettings({
        payload: [{ pageId: 'transactions', tables: [customInvoices] }]
      }));

      expect(result.pageSettings.map((p) => p.pageId)).toEqual(ECL_DEFAULT_PAGE_SETTINGS.map((p) => p.pageId));
      const txPage = result.pageSettings.find((p) => p.pageId === 'transactions')!;
      expect(txPage.tables.map((t) => t.tableId)).toEqual(txDefault.tables.map((t) => t.tableId));
      expect(txPage.tables.find((t) => t.tableId === 'invoices')!.recordsPerPage).toBe(100);
      expect(txPage.tables.find((t) => t.tableId === 'payments')).toEqual(txDefault.tables.find((t) => t.tableId === 'payments'));
    });
  });
});
