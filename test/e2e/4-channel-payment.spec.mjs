import { test } from '@playwright/test';
import { login, publicKey, selectNode, step } from './app.mjs';
import { cases, titleOf } from './define.mjs';
import { inMempool, mine, nodes, run } from './fixture.mjs';
import screens from './screens.mjs';

// Eclair lets a funding transaction cost 0.1% of the channel at most, which a small channel does not cover on regtest.
const channelSats = 5000000;

test.describe(titleOf('flow'), () => {
  for (const { title, details, column, steps, index } of cases('flow')) {
    test(title, details, async ({ page }) => {
      const from = nodes[column.from];
      const to = nodes[column.to];
      const sender = screens[from.implementation];
      const receiver = screens[to.implementation];
      const peer = { ...to };
      const invoice = { memo: 'e2e ' + column.id + ' ' + run, sats: 20000 + (index * 1000) };
      let channels = 0;
      let closed = 0;

      await step(page, steps.select, async () => {
        await login(page);
        await selectNode(page, to);
        peer.pubkey = await publicKey(page);
        peer.uri = peer.pubkey + '@' + to.name + ':9735';
        await selectNode(page, from);
      });
      await step(page, steps.connect, () => sender.connectPeer(page, peer));
      await step(page, steps.open, async () => {
        channels = await sender.usableChannels(page, peer);
        await sender.openChannel(page, peer, channelSats + (index * 10000));
      });
      await step(page, steps.active, async () => {
        await inMempool();
        mine(10);
        await sender.channelUsable(page, peer, channels + 1);
      });
      await step(page, steps.invoice, async () => {
        await selectNode(page, to);
        Object.assign(invoice, await receiver.createInvoice(page, invoice));
      });
      await step(page, steps.pay, async () => {
        await selectNode(page, from);
        await sender.payInvoice(page, invoice.request);
      });
      await step(page, steps.paid, () => sender.paid(page, invoice));
      await step(page, steps.received, async () => {
        await selectNode(page, to);
        await receiver.received(page, invoice);
      });
      await step(page, steps.close, async () => {
        await selectNode(page, from);
        if (steps.closed) { closed = await sender.closedChannels(page, peer); }
        const open = await sender.closeChannel(page, peer);
        await inMempool();
        mine(6);
        await sender.channelGone(page, peer, open - 1);
      });
      await step(page, steps.closed, () => sender.channelClosed(page, peer, closed + 1));
    });
  }
});
