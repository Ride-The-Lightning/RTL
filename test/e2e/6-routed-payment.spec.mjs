import { test } from '@playwright/test';
import { asPeer, login, selectNode, step } from './app.mjs';
import { closeChannel, openChannel } from './channels.mjs';
import { apart, cases, titleOf } from './define.mjs';
import { nodes, run, runSats } from './fixture.mjs';
import screens from './screens.mjs';

// Eclair lets a funding transaction cost 0.1% of the channel at most, which a small channel does not cover on regtest.
const channelSats = 5000000;

test.describe(titleOf('route'), () => {
  // Two channels to open and to close, and a route that the payer learns of from gossip.
  test.describe.configure({ timeout: 900000 });

  for (const { title, details, column, steps } of cases('route')) {
    test(title, details, async ({ page }) => {
      const [from, through, to] = [column.from, column.through, column.to].map((name) => nodes[name]);
      const [payer, middle, receiver] = [from, through, to].map((node) => screens[node.implementation]);
      const invoice = { memo: 'e2e ' + column.id + ' ' + run, sats: 30000 + runSats };
      let peers = [];

      await step(page, steps.open, async () => {
        await login(page);
        peers = [await asPeer(page, from), await asPeer(page, through), await asPeer(page, to)];
        await openChannel(page, from, peers[1], channelSats);
        await openChannel(page, through, peers[2], channelSats + 100000);
      });
      await step(page, steps.query, async () => {
        await selectNode(page, from);
        await payer.routeFound(page, peers[2], invoice.sats, 2);
      });
      await step(page, steps.lookup, () => payer.nodeLookup(page, peers[2]));
      await step(page, steps.pay, async () => {
        await selectNode(page, to);
        Object.assign(invoice, await receiver.createInvoice(page, invoice));
        await selectNode(page, from);
        await payer.payInvoice(page, invoice.request);
        await payer.paid(page, invoice);
      });
      // What the screens show of the payment does not decide whether the channels can be closed.
      const each = apart(page);
      await each.step(steps.forward, async () => {
        await selectNode(page, through);
        await middle.forwarded(page, peers[0], peers[2], invoice.sats);
      });
      await each.step(steps.reports, async () => {
        await selectNode(page, through);
        await middle.routingReport(page, invoice.sats);
        await selectNode(page, from);
        await payer.paymentsReport(page);
      });
      await each.step(steps.sign, async () => {
        await selectNode(page, through);
        await middle.signAndVerify(page, 'e2e ' + run, peers[1].pubkey);
      });
      await each.step(steps.network, async () => {
        await selectNode(page, from);
        await payer.networkChannels(page, 2);
      });
      await each.step(steps.close, async () => {
        await closeChannel(page, from, peers[1]);
        await closeChannel(page, through, peers[2]);
      });
      each.done();
    });
  }
});
