import { expect, test } from '@playwright/test';
import {
  addPeersColumn, loggedOut, login, logout, nodeSetting, nodeSwitcher, peersColumn, publicKey, resetLayout, saveNodeSettings, selectNode, signIn, step
} from './app.mjs';
import { cases, titleOf } from './define.mjs';
import { nodeInfo, nodes, rtlPassword } from './fixture.mjs';

test.describe(titleOf('rtl'), () => {
  for (const { title, details, steps } of cases('rtl', { pick: ['auth'] })) {
    test(title, details, async ({ page }) => {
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
  }

  for (const { title, details, column, steps } of cases('rtl', { pick: ['nodes'] })) {
    test(title, details, async ({ page }) => {
      for (const [index, { id }] of column.steps.entries()) {
        await step(page, steps[id], async () => {
          if (!index) { await login(page); }
          await selectNode(page, nodes[id]);
          expect(await publicKey(page)).toBe(nodeInfo(id).pubkey);
        });
      }
    });
  }

  for (const { title, details, column, steps } of cases('rtl', { pick: ['settings'] })) {
    test(title, details, async ({ page }) => {
      const name = 'Open Unannounced Channels';
      let original = false;
      await step(page, steps.save, async () => {
        await login(page);
        await selectNode(page, nodes[column.node]);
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
  }

  for (const { title, details, column, steps } of cases('rtl', { pick: ['layout'] })) {
    test(title, details, async ({ page }) => {
      const name = 'Address';
      await step(page, steps.add, async () => {
        await login(page);
        await selectNode(page, nodes[column.node]);
        await expect(await peersColumn(page, name)).toHaveCount(0);
        await addPeersColumn(page, name);
      });
      await step(page, steps.shown, async () => {
        await page.reload();
        await expect(await peersColumn(page, name)).toBeVisible();
      });
      await step(page, steps.reset, async () => {
        await resetLayout(page);
        await page.reload();
        await expect(await peersColumn(page, name)).toHaveCount(0);
      });
    });
  }
});
