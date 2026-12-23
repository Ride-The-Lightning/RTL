import { test } from '@playwright/test';
import { asPeer, login, selectNode, step } from './app.mjs';
import { closeChannel, openChannel } from './channels.mjs';
import { cases, titleOf } from './define.mjs';
import { nodes, run, runSats } from './fixture.mjs';
import screens from './screens.mjs';

test.describe(titleOf('offer'), () => {
  for (const { title, details, column, steps } of cases('offer', { pick: ['CLN'] })) {
    test(title, details, async ({ page }) => {
      const from = nodes[column.from];
      const to = nodes[column.to];
      const payer = screens[from.implementation];
      const receiver = screens[to.implementation];
      const offer = { description: 'e2e offer ' + run, amount: 3000 + runSats };
      let peer = {};

      await step(page, steps.enable, async () => {
        await login(page);
        peer = await asPeer(page, to);
        await receiver.enableOffers(page);
        await selectNode(page, from);
        await payer.enableOffers(page);
      });
      await step(page, steps.open, () => openChannel(page, from, peer, 1000000));
      await step(page, steps.create, async () => {
        await selectNode(page, to);
        offer.offer = await receiver.createOffer(page, offer);
      });
      await step(page, steps.pay, async () => {
        await selectNode(page, from);
        await payer.payOffer(page, offer.offer, offer.description);
      });
      await step(page, steps.paid, () => payer.offerPaid(page, offer.amount));
      await step(page, steps.used, async () => {
        await selectNode(page, to);
        await receiver.offerUsed(page, offer.offer);
        await receiver.received(page, { memo: offer.description });
      });
      await step(page, steps.close, () => closeChannel(page, from, peer));
    });
  }

  for (const { title, details, column, steps } of cases('offer', { pick: ['LND'] })) {
    test(title, details, async ({ page }) => {
      const node = nodes[column.node];
      const screen = screens[node.implementation];
      const offer = { description: 'e2e offer ' + run, amount: 4000 + runSats };

      await step(page, steps.create, async () => {
        await login(page);
        await selectNode(page, node);
        offer.offer = await screen.createOffer(page, offer);
      });
      await step(page, steps.listed, () => screen.offerListed(page, offer));
      await step(page, steps.disable, async () => {
        await screen.disableOffer(page, offer);
        await screen.enableOffer(page, offer);
      });
    });
  }
});
