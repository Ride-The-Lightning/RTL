import { expect, test } from '@playwright/test';
import { login, publicKey, selectNode, step } from './app.mjs';
import { apart, cases, titleOf } from './define.mjs';
import { confirmedSats, inMempool, mine, nodeInfo, nodes, run, runSats } from './fixture.mjs';
import screens from './screens.mjs';

test.describe(titleOf('single'), () => {
  for (const { title, details, column, steps, index } of cases('single', { part: 'basics' })) {
    test(title, details, async ({ page }) => {
      const node = nodes[column.node];
      const screen = screens[node.implementation];
      const invoice = { memo: 'e2e ' + column.id + ' ' + run, sats: 1000 + index };

      await step(page, steps.dashboard, async () => {
        await login(page);
        await selectNode(page, node);
        await screen.dashboard(page, node);
        expect(await publicKey(page)).toBe(nodeInfo(node.name).pubkey);
      });
      await step(page, steps.address, () => screen.newAddress(page));
      await step(page, steps.invoice, async () => Object.assign(invoice, await screen.createInvoice(page, invoice)));
      await step(page, steps.lookup, () => screen.lookupInvoice(page, invoice));
    });
  }

  for (const { title, details, column, steps } of cases('single', { part: 'on-chain' })) {
    test(title, details, async ({ page }) => {
      const node = nodes[column.node];
      const screen = screens[node.implementation];
      const amount = 250000 + runSats;
      let address = '';

      await step(page, steps.funds, async () => {
        await login(page);
        await selectNode(page, node);
        await screen.onChainBalance(page, confirmedSats(node.name));
      });
      await step(page, steps.send, async () => {
        address = await screen.newAddress(page);
        await screen.sendOnChain(page, address, amount);
      });
      await step(page, steps.sent, async () => {
        await inMempool();
        mine(1);
        await screen.onChainReceived(page, address, amount);
      });
    });
  }

  for (const { title, details, column, steps, index } of cases('single', { part: 'tools' })) {
    test(title, details, async ({ page }) => {
      const node = nodes[column.node];
      const screen = screens[node.implementation];
      const each = apart(page);

      await login(page);
      await each.step(steps.unpayable, async () => {
        // carol has no channel, so no payment reaches it.
        await selectNode(page, nodes.carol);
        const { request } = await screens.LND.createInvoice(page, { memo: 'e2e no route ' + column.id + ' ' + run, sats: 1500 + index });
        await selectNode(page, node);
        await screen.unpayable(page, request);
      });
      await each.step(steps.rates, async () => {
        await selectNode(page, node);
        await screen.feeRates(page);
      });
      each.done();
    });
  }
});
