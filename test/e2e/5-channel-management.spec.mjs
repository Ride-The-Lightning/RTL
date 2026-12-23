import { expect, test } from '@playwright/test';
import { asPeer, login, selectNode, step } from './app.mjs';
import { cases, titleOf } from './define.mjs';
import { inMempool, mempoolFeeRates, mine, nodes, startNode, stopNode } from './fixture.mjs';
import screens from './screens.mjs';

// No node of the fixture picks this rate by itself, so a funding transaction that pays it was told to.
const feeRate = 7;
const policy = { base: 2100, rate: 250 };

test.describe(titleOf('manage'), () => {
  for (const { title, details, column, steps, index } of cases('manage')) {
    test(title, details, async ({ page }) => {
      const from = nodes[column.from];
      const to = nodes[column.to];
      const screen = screens[from.implementation];
      // Eclair lets a funding transaction cost 0.1% of the channel at most.
      const amount = (from.implementation === 'ECL' ? 9000000 : 400000) + (index * 10000);
      let peer = {};
      let usable = 0;
      let closing = 0;

      await step(page, steps.open, async () => {
        await login(page);
        peer = await asPeer(page, to);
        await selectNode(page, from);
        await screen.connectPeer(page, peer);
        usable = await screen.usableChannels(page, peer);
        await screen.openChannel(page, peer, amount, { unannounced: true, feeRate });
        await inMempool();
        expect(mempoolFeeRates().map(Math.round), 'the fee rates in the mempool, in sat/vB').toContain(feeRate);
      });
      await step(page, steps.pending, () => screen.channelPending(page, peer));
      await step(page, steps.active, async () => {
        mine(10);
        await screen.channelUsable(page, peer, usable + 1);
        await screen.channelIsPrivate(page, peer);
      });
      await step(page, steps.policy, async () => {
        await screen.updateFeePolicy(page, peer, policy);
        await screen.feePolicy(page, peer, policy);
      });
      await step(page, steps.backup, () => screen.backUpChannels(page));
      await step(page, steps.force, async () => {
        closing = await screen.closingChannels(page, peer);
        // LND offers a forced close only for a channel whose peer is away.
        if (from.implementation === 'LND') {
          stopNode(to.name);
          try {
            await screen.channelInactive(page, peer);
            await screen.forceClose(page, peer);
          } finally {
            await startNode(to.name);
          }
        } else {
          await screen.forceClose(page, peer);
        }
      });
      await step(page, steps.close, async () => {
        closing = await screen.closingChannels(page, peer);
        await screen.closeChannel(page, peer);
      });
      await step(page, steps.closing, async () => {
        await screen.channelClosing(page, peer, closing + 1);
        await inMempool();
        mine(6);
      });
    });
  }
});
