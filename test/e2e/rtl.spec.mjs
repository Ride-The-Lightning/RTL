import { expect, test } from '@playwright/test';
import { login, publicKey, selectNode, step } from './app.mjs';
import { mempoolSize, mine, nodeInfo, nodes, until } from './fixture.mjs';
import { flowSteps, pairs, pairTitle, singleNodes, singleSteps } from './plan.mjs';
import screens from './screens.mjs';

const byId = (steps) => Object.fromEntries(steps.map((entry) => [entry.id, entry]));
const run = Date.now().toString(36);
// Eclair lets a funding transaction cost 0.1% of the channel at most, which a small channel does not cover on regtest.
const channelSats = 5000000;
const inMempool = () => until('a transaction to reach the mempool', () => mempoolSize() > 0, { timeout: 30000 });

test.describe('One node', () => {
  const steps = byId(singleSteps);
  singleNodes.forEach((single, index) => {
    test(single.id + ' (' + single.node + ')', { annotation: { type: 'e2e', description: 'single:' + single.id } }, async ({ page }) => {
      const node = nodes[single.node];
      const screen = screens[node.implementation];
      await step(page, steps.dashboard, async () => {
        await login(page);
        await selectNode(page, node);
        await screen.dashboard(page, node);
        expect(await publicKey(page)).toBe(nodeInfo(node.name).pubkey);
      });
      await step(page, steps.address, () => screen.newAddress(page));
      await step(page, steps.invoice, () => screen.createInvoice(page, { memo: 'e2e ' + single.id + ' ' + run, sats: 1000 + index }));
    });
  });
});

test.describe('Channel and payment', () => {
  const steps = byId(flowSteps);
  pairs.forEach((pair, index) => {
    test(pairTitle(pair.id) + ' (' + pair.from + ' -> ' + pair.to + ')', { annotation: { type: 'e2e', description: 'flow:' + pair.id } }, async ({ page }) => {
      const from = nodes[pair.from];
      const to = nodes[pair.to];
      const sender = screens[from.implementation];
      const receiver = screens[to.implementation];
      const peer = { ...to };
      const invoice = { memo: 'e2e ' + pair.id + ' ' + run, sats: 20000 + (index * 1000) };
      let channels = 0;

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
        const open = await sender.closeChannel(page, peer);
        await inMempool();
        mine(6);
        await sender.channelGone(page, peer, open - 1);
      });
    });
  });
});
