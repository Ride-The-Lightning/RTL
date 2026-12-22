import { expect, test } from '@playwright/test';
import {
  changePassword, code, disableTwoFactor, enableTwoFactor, enterCode, loggedOut, login, logout, nodeSetting, nodeSwitcher, publicKey, saveNodeSettings, selectNode, signIn,
  step, wrongCode
} from './app.mjs';
import { mempoolSize, mine, nodeInfo, nodes, rtlPassword, until } from './fixture.mjs';
import { flowSteps, pairs, pairTitle, rtlChecks, singleNodes, singleSteps } from './plan.mjs';
import screens from './screens.mjs';

const byId = (steps) => Object.fromEntries(steps.map((entry) => [entry.id, entry]));
const run = Date.now().toString(36);
// Eclair lets a funding transaction cost 0.1% of the channel at most, which a small channel does not cover on regtest.
const channelSats = 5000000;
const inMempool = () => until('a transaction to reach the mempool', () => mempoolSize() > 0, { timeout: 30000 });

const check = (id, body) => {
  const entry = rtlChecks.find((candidate) => candidate.id === id);
  test(entry.title, { annotation: { type: 'e2e', description: 'rtl:' + id } }, ({ page }) => body(page, byId(entry.steps), entry));
};

test.describe('RTL', () => {
  check('auth', async (page, steps) => {
    await step(page, steps.wrong, async () => {
      await page.goto('./');
      await signIn(page, 'not ' + rtlPassword);
      await expect(page.getByText(/Invalid password/i)).toBeVisible();
      await loggedOut(page);
    });
    await step(page, steps.login, async () => {
      await signIn(page, rtlPassword);
      await expect(nodeSwitcher(page)).toBeVisible();
      await expect(page.getByText(/^Welcome \w+!/)).toBeVisible();
    });
    await step(page, steps.logout, () => logout(page));
    await step(page, steps.guard, async () => {
      await page.goto('./lnd/home');
      await loggedOut(page);
    });
  });

  check('nodes', async (page, steps, entry) => {
    for (const [index, { id }] of entry.steps.entries()) {
      await step(page, steps[id], async () => {
        if (!index) { await login(page); }
        await selectNode(page, nodes[id]);
        expect(await publicKey(page)).toBe(nodeInfo(id).pubkey);
      });
    }
  });

  check('settings', async (page, steps, entry) => {
    const name = 'Open Unannounced Channels';
    let original = false;
    await step(page, steps.save, async () => {
      await login(page);
      await selectNode(page, nodes[entry.node]);
      const toggle = await nodeSetting(page, name);
      original = await toggle.isChecked();
      await toggle.click();
      await saveNodeSettings(page);
    });
    await step(page, steps.kept, async () => {
      await page.reload();
      await expect(await nodeSetting(page, name)).toBeChecked({ checked: !original });
    });
    await step(page, steps.restore, async () => {
      await (await nodeSetting(page, name)).click();
      await saveNodeSettings(page);
      await page.reload();
      await expect(await nodeSetting(page, name)).toBeChecked({ checked: original });
    });
  });
});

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

// Last in the file: a check that stops half way leaves a login that no later test could use.
test.describe('RTL', () => {
  check('password', async (page, steps) => {
    const changed = rtlPassword + ' changed';
    await step(page, steps.change, async () => {
      await login(page);
      await changePassword(page, rtlPassword, changed);
    });
    await step(page, steps.old, async () => {
      await logout(page);
      await signIn(page, rtlPassword);
      await expect(page.getByText(/Invalid password/i)).toBeVisible();
      await loggedOut(page);
    });
    await step(page, steps.new, async () => {
      await signIn(page, changed);
      await expect(nodeSwitcher(page)).toBeVisible();
    });
    await step(page, steps.restore, async () => {
      await changePassword(page, changed, rtlPassword);
      await logout(page);
      await signIn(page, rtlPassword);
      await expect(nodeSwitcher(page)).toBeVisible();
    });
  });

  check('twofa', async (page, steps) => {
    let secret = '';
    await step(page, steps.enable, async () => {
      await login(page);
      secret = await enableTwoFactor(page);
    });
    await step(page, steps.wrong, async () => {
      await logout(page);
      await signIn(page, rtlPassword);
      await enterCode(page, wrongCode(secret));
      await expect(page.getByText(/Invalid password or 2FA token/i)).toBeVisible();
      await loggedOut(page);
    });
    await step(page, steps.login, async () => {
      await signIn(page, rtlPassword);
      await enterCode(page, code(secret));
      await expect(nodeSwitcher(page)).toBeVisible();
    });
    await step(page, steps.disable, async () => {
      await disableTwoFactor(page);
      await logout(page);
      await signIn(page, rtlPassword);
      await expect(nodeSwitcher(page)).toBeVisible();
    });
  });
});
