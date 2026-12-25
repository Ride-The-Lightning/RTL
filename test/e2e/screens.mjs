import { expect } from '@playwright/test';
import { afterReload, close, closeDialogs, countInState, dialog, loaded, menu, rowAction, rows, sats, settled, stateOf, tab } from './app.mjs';

const words = {
  LND: {
    version: /LND \d+\.\d+/, peerKey: 'Public Key', memo: 'Memo', activeState: 'Active', paidState: 'Succeeded', receivedState: 'Settled', closed: 'Close channel request has been submitted.',
    sendBlocks: 'Number of Blocks', unpayable: /Insufficient Balance|Unable to find a path|No Route/i, feeType: ['Transaction Type', 'Fee'], feeField: 'Fee (Sats/vByte)',
    unverified: 'Verification failed, please check message and signature', pendingTab: 'Pending', closingTab: 'Pending', forceAction: 'Close Channel', forced: 'Close channel request has been submitted.', routeKey: 'Destination Pubkey', lookupKey: 'Pubkey'
  },
  CLN: {
    version: /Core Lightning v?\d+\.\d+/, peerKey: 'ID', peerState: 'Connected', memo: 'Description', paidState: 'Completed', receivedState: 'Paid', closed: 'Channel Closed Successfully!',
    // Core Lightning recovers a key no node has from a signature of another message, and RTL shows the node's error.
    unverified: 'Pubkey Not Found In The Graph',
    unpayable: /Failed: /, feeType: ['Fee Rate', 'Custom'], feeField: 'Fee Rate (Sats/vByte)', pendingTab: 'Pending/Inactive', pendingState: 'Pending Open',
    closingTab: 'Pending/Inactive', closingState: /Closed|Onchain|Closing/, routeKey: 'Destination Pubkey', lookupKey: 'Pubkey'
  },
  ECL: {
    version: /Eclair \d+\.\d+/, peerKey: 'Node ID', peerState: 'Connected', memo: 'Description', receivedState: 'Received', closed: 'Channel Closed Successfully!',
    sendBlocks: 'Target Confirmation Blocks', unpayable: /Payment Failed/, feeField: 'Fee (Sats/vByte)', pendingTab: 'Pending', pendingState: /Wait For .*Confirmed/,
    closingTab: 'Pending', closingState: 'Closing', forceAction: 'Force Close', forced: 'Channel Force Closed Successfully!', routeKey: 'Destination Node ID', lookupKey: 'Node ID', routesAsButtons: true,
    // Eclair's form closes once the payment is on its way, and a failure comes later.
    paysInBackground: true
  }
};

const screens = (word) => {
  const peers = async (page) => {
    await menu(page, 'Lightning', 'Peers/Channels');
    await tab(page, 'Peers');
    await expect(page.getByRole('columnheader', { name: word.peerKey })).toBeVisible();
    await loaded(page);
  };
  const channels = async (page, table = 'Open') => {
    await menu(page, 'Lightning', 'Peers/Channels');
    await tab(page, 'Channels');
    await tab(page, table);
    // LND's Pending tab has a table only inside each of its panels.
    if (table !== 'Pending' || word.pendingState) { await expect(page.getByRole('columnheader', { name: 'Actions' })).toBeVisible(); }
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

  // LND counts its closing channels in the titles of the Pending tab's panels; the other two list them with a state.
  const closing = async (page, peer) => {
    if (word.closingState) { return rows(page, named(peer)).filter({ hasText: word.closingState }).count(); }
    const panels = page.getByRole('button', { name: /^(Pending Force Closing|Waiting Close) \(\d+\)/ });
    await expect(panels).toHaveCount(2);
    return (await panels.allInnerTexts()).reduce((sum, title) => sum + +(/\((\d+)\)/).exec(title)[1], 0);
  };

  // The table shows a page of the closed channels, and counts all of those the filter leaves under it.
  const closed = async (page, peer) => {
    await page.getByLabel('Filter', { exact: true }).fill(peer.pubkey);
    return +(/of (\d+)\s*$/).exec(await page.getByText(/^\s*(\d+ – \d+|0) of \d+\s*$/).innerText())[1];
  };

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

    openChannel: async (page, peer, amount, { unannounced = false, feeRate = 0 } = {}) => {
      await peers(page);
      await rowAction(rows(page, peer.pubkey), 'Open Channel');
      const form = dialog(page, 'Open Channel');
      await form.getByLabel('Amount').fill(String(amount));
      if (unannounced) { await form.getByRole('switch', { name: 'Private Channel' }).click(); }
      if (feeRate) {
        await form.getByRole('button', { name: 'Advanced Options' }).click();
        if (word.feeType) {
          await form.getByRole('combobox', { name: word.feeType[0], exact: true }).click();
          await page.getByRole('option', { name: word.feeType[1], exact: true }).click();
        }
        await form.getByLabel(word.feeField, { exact: true }).fill(String(feeRate));
      }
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
      const hash = created.locator('div').filter({ has: page.getByRole('heading', { name: 'Payment Hash', exact: true }) }).last().getByText(/^[0-9a-f]{64}$/);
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
      await expect(form).toHaveCount(0);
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

    lookupInvoice: async (page, { hash, memo }) => {
      await menu(page, 'Lightning', 'Transactions');
      await tab(page, 'Lookup');
      await page.getByRole('radio', { name: 'Invoice' }).click();
      await page.getByLabel('Payment Hash').fill(hash);
      await page.getByRole('button', { name: 'Lookup', exact: true }).click();
      await settled(page, page.getByText('Invoice Details'));
      await expect(page.getByText(memo)).toBeVisible();
    },

    onChainBalance: async (page, confirmed) => {
      await menu(page, 'On-chain');
      await expect(page.getByRole('tabpanel', { name: 'Sats' })).toContainText(new RegExp('Confirmed\\s*' + sats(confirmed) + '(?![\\d,])'), { useInnerText: true });
    },

    sendOnChain: async (page, address, amount) => {
      await menu(page, 'On-chain');
      await tab(page, 'Send');
      await page.getByRole('button', { name: 'Send Funds' }).click();
      const form = dialog(page, 'Send Funds');
      await form.getByLabel('Bitcoin Address').fill(address);
      await form.getByLabel('Amount', { exact: true }).fill(String(amount));
      if (word.sendBlocks) { await form.getByLabel(word.sendBlocks).fill('2'); }
      await form.getByRole('button', { name: 'Send Funds' }).click();
      await settled(page, page.getByText('Fund Sent Successfully!'));
      await expect(form).toHaveCount(0);
    },

    // The address is not a column of every table, but each can be filtered on it.
    onChainReceived: (page, address, amount) => afterReload(page, () => menu(page, 'On-chain'), async () => {
      await expect(page.getByRole('tabpanel', { name: 'Sats' })).toContainText(/Unconfirmed\s*0(?![\d,])/, { useInnerText: true, timeout: 5000 });
      await page.getByLabel('Filter', { exact: true }).first().fill(address);
      await expect(rows(page, sats(amount)).first()).toBeVisible({ timeout: 5000 });
    }),

    unpayable: async (page, request) => {
      await transactions(page, 'Payments');
      await page.getByRole('button', { name: 'Send Payment' }).click();
      const form = dialog(page, 'Send Payment');
      await form.getByLabel('Payment Request').fill(request);
      await form.getByRole('button', { name: 'Send Payment' }).click();
      await expect(page.getByText(word.unpayable).first()).toBeVisible({ timeout: 60000 });
      await expect(page.getByText(/Payment Sent/)).toHaveCount(0);
      if (word.paysInBackground) { await expect(form).toHaveCount(0); } else { await closeDialogs(page); }
    },

    signAndVerify: async (page, message, pubkey) => {
      await menu(page, 'Lightning', 'Sign/Verify');
      await page.getByLabel('Message to sign').fill(message);
      await page.getByRole('button', { name: 'Sign', exact: true }).click();
      const signature = await page.getByText(/^[a-z0-9]{80,}$/).innerText();
      await tab(page, 'Verify');
      await page.getByLabel('Message to verify').fill(message);
      await page.getByLabel('Signature provided').fill(signature);
      await page.getByRole('button', { name: 'Verify', exact: true }).click();
      await expect(page.getByText('Pubkey Used')).toBeVisible();
      await expect(page.getByText(pubkey, { exact: true })).toBeVisible();
      await page.getByLabel('Message to verify').fill('not ' + message);
      await page.getByRole('button', { name: 'Verify', exact: true }).click();
      await expect(page.getByText(word.unverified)).toBeVisible();
      await closeDialogs(page);
    },

    feeRates: async (page) => {
      await menu(page, 'Lightning', 'Fee Rates');
      for (const unit of ['Fee Rate Per KB', 'Fee Rate Per KW']) { await expect(page.getByText(unit)).toBeVisible(); }
      await expect(page.getByRole('heading', { name: 'Opening' }).first().locator('..')).toContainText(/Opening\D*[1-9][\d,]*/, { useInnerText: true });
    },

    channelPending: (page, peer) => afterReload(page, () => channels(page, word.pendingTab), async () => {
      if (!word.pendingState) { await page.getByRole('button', { name: /^Pending Open \([1-9]/ }).click({ timeout: 5000 }); }
      await expect(rows(page, named(peer)).filter({ hasText: word.pendingState || /\d/ })).toHaveCount(1, { timeout: 5000 });
    }, { timeout: 45000 }),

    channelIsPrivate: async (page, peer) => {
      await channels(page);
      await rowAction(rows(page, named(peer)).first(), 'View Info');
      const info = dialog(page, 'Channel Information');
      await expect(info).toContainText(/Private\s*Yes/, { useInnerText: true });
      await close(info);
    },

    updateFeePolicy: async (page, peer, { base, rate }) => {
      await channels(page);
      await rowAction(rows(page, named(peer)).first(), 'Update Fee Policy');
      const form = dialog(page, 'Update Fee Policy');
      await form.getByLabel(/^Base Fee/).fill(String(base));
      await form.getByLabel(/^Fee Rate/).fill(String(rate));
      await form.getByRole('button', { name: /^Update/ }).click();
      await settled(page, page.getByText(/Channel Updated Successfully/));
    },

    // The dialog opens with the policy the node has, which is how RTL shows it for all three.
    feePolicy: (page, peer, { base, rate }) => afterReload(page, () => channels(page), async () => {
      await rowAction(rows(page, named(peer)).first(), 'Update Fee Policy');
      const form = dialog(page, 'Update Fee Policy');
      await expect(form.getByLabel(/^Base Fee/)).toHaveValue(String(base), { timeout: 5000 });
      await expect(form.getByLabel(/^Fee Rate/)).toHaveValue(String(rate), { timeout: 5000 });
      await close(form);
    }),

    backUpChannels: async (page) => {
      await menu(page, 'Lightning', 'Backup');
      await expect(rows(page, /[0-9a-f]{64}:\d+/).first()).toBeVisible();
      await page.getByRole('button', { name: 'Backup All' }).click();
      await settled(page, page.getByText('All Channels Backup Successful.').first());
      await page.getByRole('button', { name: 'Verify All' }).click();
      await settled(page, page.getByText('All Channels Verify Successful.').first());
    },

    channelInactive: (page, peer) => afterReload(page, () => channels(page), async () => expect(await countInState(rows(page, named(peer)), 'Inactive')).toBe(1)),

    // LND offers a forced close for a channel whose peer is away, as the close of that channel; Eclair as an action of its own.
    forceClose: async (page, peer) => {
      await channels(page);
      await rowAction(rows(page, named(peer)).first(), word.forceAction);
      await dialog(page, 'Force Close Channel').getByRole('button', { name: 'Force Close' }).click();
      await settled(page, page.getByText(word.forced));
    },

    closingChannels: async (page, peer) => {
      await channels(page, word.closingTab);
      return closing(page, peer);
    },

    channelClosing: (page, peer, expected) => afterReload(page, () => channels(page, word.closingTab), async () => expect(await closing(page, peer)).toBe(expected)),

    closedChannels: async (page, peer) => {
      await channels(page, 'Closed');
      return closed(page, peer);
    },

    channelClosed: (page, peer, expected) => afterReload(page, () => channels(page, 'Closed'), async () => {
      expect(await closed(page, peer)).toBe(expected);
      await expect(rows(page, named(peer)).filter({ hasText: 'Co-operative Close' }).first()).toBeVisible({ timeout: 5000 });
    }),

    routeFound: (page, to, amount, hops) => afterReload(page, async () => {
      await menu(page, 'Lightning', 'Graph Lookup');
      await tab(page, 'Query Routes');
    }, async () => {
      await page.getByLabel(word.routeKey).fill(to.pubkey);
      await page.getByLabel('Amount (Sats)').fill(String(amount));
      await page.getByRole('button', { name: 'Query Route' }).click();
      // Eclair shows a route as one button to open, the other two as a row for each hop.
      if (word.routesAsButtons) {
        await expect(page.getByRole('button', { name: /^Route 1 / })).toBeVisible({ timeout: 8000 });
      } else {
        await expect(rows(page, 'View Info')).toHaveCount(hops, { timeout: 8000 });
      }
    }, { timeout: 240000 }),

    nodeLookup: async (page, node) => {
      await menu(page, 'Lightning', 'Graph Lookup');
      await tab(page, 'Lookup');
      await page.getByLabel(word.lookupKey, { exact: true }).fill(node.pubkey);
      await page.getByRole('button', { name: 'Lookup', exact: true }).click();
      await settled(page, page.getByText('Node Details'));
      await expect(page.getByText(node.pubkey, { exact: true }).last()).toBeVisible();
    },

    forwarded: (page, from, to, amount) => afterReload(page, () => menu(page, 'Lightning', 'Routing'), async () => {
      await expect(rows(page, sats(amount)).first()).toBeVisible({ timeout: 5000 });
      await tab(page, 'Routing Peers');
      await expect(rows(page, named(from)).first()).toBeVisible({ timeout: 5000 });
      await expect(rows(page, named(to)).first()).toBeVisible({ timeout: 5000 });
    }),

    routingReport: async (page, amount) => {
      await menu(page, 'Lightning', 'Reports');
      await tab(page, 'Routing');
      await settled(page, page.getByText(/[\d.,]+ Sats\/[1-9]\d* Events/));
      await expect(rows(page, sats(amount)).first()).toBeVisible();
    },

    paymentsReport: async (page) => {
      await menu(page, 'Lightning', 'Reports');
      await tab(page, 'Transactions');
      await settled(page, page.getByText(/Paid [1-9][\d.,]* Sats\/[1-9]\d* Payments/));
    },

    networkChannels: async (page, atLeast) => {
      await menu(page, 'Lightning', 'Network');
      const shown = page.getByRole('heading', { name: 'Number of Channels' }).locator('..');
      await expect.poll(async () => +((/Number of Channels\D*([\d,]+)/).exec(await shown.innerText())?.[1] || '0').replace(/,/g, '')).toBeGreaterThanOrEqual(atLeast);
    },

    enableOffers: async (page) => {
      await menu(page, 'Node Config');
      await tab(page, 'Experimental');
      const panel = page.getByRole('button', { name: /^Offers/ });
      if (await panel.getAttribute('aria-expanded') !== 'true') { await panel.click(); }
      const toggle = page.getByRole('switch', { name: /^Enable Offers/ });
      if (!(await toggle.isChecked())) { await toggle.click(); }
      await expect(page.getByRole('button', { name: /^Offers Enabled/ })).toBeVisible();
    },

    createOffer: async (page, { description, amount }) => {
      await transactions(page, 'Offers');
      await page.getByRole('button', { name: 'Create Offer' }).click();
      const form = dialog(page, 'Create Offer');
      await form.getByLabel('Description').fill(description);
      await form.getByLabel(/^Amount/).fill(String(amount));
      // LND builds a blinded path through a channel peer, and the node of this check has no channel.
      const blinded = form.getByRole('switch', { name: 'Blinded Path' });
      if (await blinded.count() && await blinded.isChecked()) { await blinded.click(); }
      await form.getByRole('button', { name: 'Create Offer' }).click();
      const created = dialog(page, 'Offer Created');
      await settled(page, created.getByText(/lno1[a-z0-9]{50,}/));
      const offer = (/lno1[a-z0-9]+/).exec(await created.innerText())[0];
      await close(created);
      return offer;
    },

    payOffer: async (page, offer, description) => {
      await transactions(page, 'Payments');
      await page.getByRole('button', { name: 'Send Payment' }).click();
      const form = dialog(page, 'Send Payment');
      await form.getByRole('radio', { name: 'Offer' }).click();
      await form.getByLabel('Offer Request').fill(offer);
      await expect(form.getByText('Description: ' + description)).toBeVisible();
      await form.getByRole('button', { name: 'Send Payment' }).click();
      await settled(page, page.getByText(/Payment Sent/), { timeout: 60000 });
    },

    offerPaid: (page, amount) => afterReload(page, () => transactions(page, 'Payments'), async () => {
      await expect(rows(page, 'Bolt12').filter({ hasText: sats(amount) })).toHaveCount(1, { timeout: 5000 });
    }),

    // Core Lightning's table lists an offer by its id, and can be filtered on the offer itself.
    offerUsed: (page, offer) => afterReload(page, () => transactions(page, 'Offers'), async () => {
      await page.getByLabel('Filter', { exact: true }).fill(offer);
      await expect(rows(page, /[0-9a-f]{64}/)).toHaveCount(1, { timeout: 5000 });
      await expect(rows(page, /[0-9a-f]{64}/)).toContainText(/No\s*Yes/, { timeout: 5000 });
    }),

    offerListed: async (page, { description, offer }) => {
      await transactions(page, 'Offers');
      await expect(rows(page, description)).toHaveCount(1);
      await expect(stateOf(rows(page, description))).toHaveAccessibleDescription(/^active$/i);
      await rowAction(rows(page, description), 'View Info');
      const info = dialog(page, 'Offer Information');
      await expect(info.getByText(description)).toBeVisible();
      await expect(info.getByText(offer)).toBeVisible();
      await close(info);
    },

    disableOffer: async (page, { description }) => {
      await rowAction(rows(page, description), 'Disable Offer');
      await dialog(page, 'Disable Offer').getByRole('button', { name: 'Disable', exact: true }).click();
      await settled(page, page.getByText('Offer Disabled Successfully.'));
      await expect(stateOf(rows(page, description))).toHaveAccessibleDescription(/^disabled$/i);
    },

    enableOffer: async (page, { description }) => {
      await rowAction(rows(page, description), 'Enable Offer');
      await settled(page, page.getByText('Offer Enabled Successfully.'));
      await expect(stateOf(rows(page, description))).toHaveAccessibleDescription(/^active$/i);
    },

    channelGone: (page, peer, expected) => afterReload(page, () => channels(page), async () => expect(await rows(page, named(peer)).count()).toBe(expected))
  };
};

export default Object.fromEntries(Object.entries(words).map(([implementation, word]) => [implementation, screens(word)]));
