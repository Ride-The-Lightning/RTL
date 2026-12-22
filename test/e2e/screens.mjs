import { expect } from '@playwright/test';
import { afterReload, close, countInState, dialog, loaded, menu, rowAction, rows, settled, stateOf, tab } from './app.mjs';

const words = {
  LND: { version: /LND \d+\.\d+/, peerKey: 'Public Key', memo: 'Memo', activeState: 'Active', paidState: 'Succeeded', receivedState: 'Settled', closed: 'Close channel request has been submitted.' },
  CLN: { version: /Core Lightning v?\d+\.\d+/, peerKey: 'ID', peerState: 'Connected', memo: 'Description', paidState: 'Completed', receivedState: 'Paid', closed: 'Channel Closed Successfully!' },
  ECL: { version: /Eclair \d+\.\d+/, peerKey: 'Node ID', peerState: 'Connected', memo: 'Description', receivedState: 'Received', closed: 'Channel Closed Successfully!' }
};

const screens = (word) => {
  const peers = async (page) => {
    await menu(page, 'Lightning', 'Peers/Channels');
    await tab(page, 'Peers');
    await expect(page.getByRole('columnheader', { name: word.peerKey })).toBeVisible();
    await loaded(page);
  };
  const channels = async (page) => {
    await menu(page, 'Lightning', 'Peers/Channels');
    await tab(page, 'Channels');
    await tab(page, 'Open');
    await expect(page.getByRole('columnheader', { name: 'Actions' })).toBeVisible();
    await loaded(page);
  };
  const transactions = async (page, table) => {
    await menu(page, 'Lightning', 'Transactions');
    await tab(page, table);
    await expect(page.getByRole('columnheader', { name: 'Actions' })).toBeVisible();
    await loaded(page);
  };
  // A peer is listed by its alias once the node knows it, and by its public key (LND: the start of it) until then.
  const named = (peer) => new RegExp(peer.name + '|' + peer.pubkey.slice(0, 20));
  // LND lists the peers it is connected to; the other two also list a peer they have lost, and mark which it is.
  const connected = (page, peer) => (word.peerState ? countInState(rows(page, peer.pubkey), word.peerState) : rows(page, peer.pubkey).count());
  // LND lists a channel as open before it is usable and marks it active; the other two list it once it is.
  const usable = (page, peer) => (word.activeState ? countInState(rows(page, named(peer)), word.activeState) : rows(page, named(peer)).count());

  return {
    dashboard: async (page, node) => {
      await expect(page.getByText('Welcome ' + node.name + '!')).toBeVisible();
      await expect(page.getByText(word.version)).toBeVisible();
      await expect(page.getByText('Bitcoin Regtest')).toBeVisible();
    },

    newAddress: async (page) => {
      await menu(page, 'On-chain');
      await tab(page, 'Receive');
      await page.getByRole('button', { name: 'Generate Address' }).click();
      const generated = dialog(page, 'Generated Address');
      await settled(page, generated.getByText(/bcrt1[a-z0-9]{20,}/));
      const address = (/bcrt1[a-z0-9]+/).exec(await generated.innerText())[0];
      await close(generated);
      return address;
    },

    connectPeer: async (page, peer) => {
      await peers(page);
      if (await connected(page, peer)) { return; }
      await page.getByRole('button', { name: 'Add Peer' }).click();
      const form = dialog(page, 'Connect to a new peer');
      await form.getByLabel('Lightning Address').fill(peer.uri);
      await form.getByRole('button', { name: 'Add Peer' }).click();
      await settled(page, form.getByRole('button', { name: 'Do It Later' }));
      await form.getByRole('button', { name: 'Do It Later' }).click();
      await expect.poll(() => connected(page, peer)).toBe(1);
    },

    usableChannels: async (page, peer) => {
      await channels(page);
      return usable(page, peer);
    },

    openChannel: async (page, peer, sats) => {
      await peers(page);
      await rowAction(rows(page, peer.pubkey), 'Open Channel');
      const form = dialog(page, 'Open Channel');
      await form.getByLabel('Amount').fill(String(sats));
      await form.getByRole('button', { name: 'Open Channel' }).click();
      await settled(page, page.getByText('Channel Added Successfully!'));
      await expect(form).toHaveCount(0);
    },

    channelUsable: (page, peer, expected) => afterReload(page, () => channels(page), async () => expect(await usable(page, peer)).toBe(expected)),

    createInvoice: async (page, { memo, sats }) => {
      await transactions(page, 'Invoices');
      await page.getByRole('button', { name: 'Create Invoice' }).click();
      const form = dialog(page, 'Create Invoice');
      await form.getByLabel(word.memo).fill(memo);
      await form.getByLabel('Amount').fill(String(sats));
      await form.getByRole('button', { name: 'Create Invoice' }).click();
      const created = dialog(page, 'Invoice Created');
      await settled(page, created.getByText(/lnbcrt[a-z0-9]{50,}/));
      const hash = created.getByText(/^[0-9a-f]{64}$/);
      if (!(await hash.count())) { await created.getByRole('button', { name: 'Show Advanced' }).click(); }
      const invoice = { request: (/lnbcrt[a-z0-9]+/).exec(await created.innerText())[0], hash: await hash.innerText() };
      await close(created);
      return invoice;
    },

    payInvoice: async (page, request) => {
      await transactions(page, 'Payments');
      await page.getByRole('button', { name: 'Send Payment' }).click();
      const form = dialog(page, 'Send Payment');
      await form.getByLabel('Payment Request').fill(request);
      await form.getByRole('button', { name: 'Send Payment' }).click();
      await settled(page, page.getByText(/Payment Sent/));
    },

    // A payment is found by its hash, which the receiver's invoice shows and every payments table can be filtered on.
    paid: (page, { hash }) => afterReload(page, () => transactions(page, 'Payments'), async () => {
      await page.getByLabel('Filter', { exact: true }).fill(hash);
      await expect(rows(page, 'View Info')).toHaveCount(1, { timeout: 5000 });
      if (word.paidState) { await expect(stateOf(rows(page, 'View Info'))).toHaveAccessibleDescription(word.paidState, { timeout: 5000 }); }
    }),

    received: (page, { memo }) => afterReload(page, () => transactions(page, 'Invoices'), async () => {
      await expect(rows(page, memo)).toHaveCount(1, { timeout: 5000 });
      await expect(stateOf(rows(page, memo))).toHaveAccessibleDescription(word.receivedState, { timeout: 5000 });
    }),

    closeChannel: async (page, peer) => {
      await channels(page);
      const open = await rows(page, named(peer)).count();
      await rowAction(rows(page, named(peer)).first(), 'Close Channel');
      await dialog(page, 'Close Channel').getByRole('button', { name: 'Close Channel' }).click();
      await settled(page, page.getByText(word.closed));
      return open;
    },

    channelGone: (page, peer, expected) => afterReload(page, () => channels(page), async () => expect(await rows(page, named(peer)).count()).toBe(expected))
  };
};

export default Object.fromEntries(Object.entries(words).map(([implementation, word]) => [implementation, screens(word)]));
