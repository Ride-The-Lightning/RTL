import { expect, test } from '@playwright/test';
import { login, publicKey, selectNode, step } from './app.mjs';
import { cases, titleOf } from './define.mjs';
import { nodeInfo, nodes, run } from './fixture.mjs';
import screens from './screens.mjs';

test.describe(titleOf('single'), () => {
  for (const { title, details, column, steps, index } of cases('single')) {
    test(title, details, async ({ page }) => {
      const node = nodes[column.node];
      const screen = screens[node.implementation];
      await step(page, steps.dashboard, async () => {
        await login(page);
        await selectNode(page, node);
        await screen.dashboard(page, node);
        expect(await publicKey(page)).toBe(nodeInfo(node.name).pubkey);
      });
      await step(page, steps.address, () => screen.newAddress(page));
      await step(page, steps.invoice, () => screen.createInvoice(page, { memo: 'e2e ' + column.id + ' ' + run, sats: 1000 + index }));
    });
  }
});
