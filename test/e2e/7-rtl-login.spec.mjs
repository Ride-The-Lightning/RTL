// The last file to run: a check here that stops half way leaves a login that no later test could use.
import { expect, test } from '@playwright/test';
import {
  changePassword, code, disableTwoFactor, enableTwoFactor, enterCode, enterPasswordChange, loggedOut, login, logout, menu, nodeSwitcher, setDefaultNode, signIn, signInAnswered, step,
  wrongCode
} from './app.mjs';
import { cases, titleOf } from './define.mjs';
import { defaultPassword, nodes, restartRtl, rtlPassword, setDefaultPassword } from './fixture.mjs';

test.describe(titleOf('rtl'), () => {
  for (const { title, details, steps } of cases('rtl', { pick: ['password'] })) {
    test(title, details, async ({ page }) => {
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
  }

  for (const { title, details, steps } of cases('rtl', { pick: ['twofa'] })) {
    test(title, details, async ({ page }) => {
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
  }

  for (const { title, details, column, steps } of cases('rtl', { pick: ['default'] })) {
    test(title, details, async ({ page }) => {
      const other = nodes[column.node];
      // RTL reads the default node when it starts.
      const makeDefault = async (node) => {
        await setDefaultNode(page, node);
        await logout(page);
        await restartRtl();
      };
      const opensOn = async (node) => {
        await login(page);
        await expect(page.getByRole('combobox', { name: node.label, exact: true })).toBeVisible();
        await expect(page.getByText('Welcome ' + node.name + '!')).toBeVisible();
      };
      await step(page, steps.set, async () => {
        await login(page);
        await makeDefault(other);
      });
      await step(page, steps.opens, () => opensOn(other));
      await step(page, steps.restore, async () => {
        await makeDefault(nodes.alice);
        await opensOn(nodes.alice);
      });
    });
  }

  for (const { title, details, steps } of cases('rtl', { pick: ['session'] })) {
    test(title, details, async ({ page }) => {
      await step(page, steps.idle, async () => {
        await page.clock.install();
        await login(page);
        await page.clock.runFor(3000);
        await page.clock.fastForward('01:00:00');
        await page.clock.runFor(15000);
        await loggedOut(page);
        await expect(page.getByText('Logging Out. Time limit exceeded for session inactivity.')).toBeVisible();
      });
      await step(page, steps.restart, async () => {
        await signIn(page, rtlPassword);
        await expect(nodeSwitcher(page)).toBeVisible();
        await restartRtl();
        await menu(page, 'On-chain');
        await loggedOut(page);
        await expect(page.getByText(/Please Login First/)).toBeVisible();
      });
    });
  }

  for (const { title, details, steps } of cases('rtl', { pick: ['lockout'] })) {
    test(title, details, async ({ page }) => {
      const locked = page.getByText(/Application locked for 30 minutes due to multiple failed attempts/);
      await step(page, steps.lock, async () => {
        // A restart, so that the count of wrong passwords starts at none.
        await restartRtl();
        await page.goto('./');
        for (let left = 4; left > 0; left--) {
          await signIn(page, 'not ' + rtlPassword);
          await expect(page.getByText('Application will be locked after ' + left + ' more unsuccessful attempts!')).toBeVisible();
        }
        await signIn(page, 'not ' + rtlPassword);
        await expect(locked).toBeVisible();
      });
      await step(page, steps.refused, async () => {
        await signInAnswered(page, rtlPassword);
        await expect(locked).toBeVisible();
        await loggedOut(page);
      });
      // The lock is kept by the running RTL, and nothing else lifts it within the half hour.
      await step(page, steps.restart, async () => {
        await restartRtl();
        await login(page);
      });
    });
  }

  for (const { title, details, steps } of cases('rtl', { pick: ['forced'] })) {
    test(title, details, async ({ page }) => {
      await step(page, steps.parked, async () => {
        await setDefaultPassword();
        await page.goto('./');
        await signIn(page, defaultPassword);
        await expect(page).toHaveURL(/\/rtl\/settings\/auth$/);
        await expect(page.getByLabel('Current Password')).toBeVisible();
        await expect(nodeSwitcher(page)).toHaveCount(0);
      });
      await step(page, steps.change, async () => {
        await enterPasswordChange(page, defaultPassword, rtlPassword);
        await expect(page.getByText(/^Welcome \w+!/)).toBeVisible();
      });
      await step(page, steps.login, async () => {
        await page.goto('./');
        await logout(page);
        await signIn(page, rtlPassword);
        await expect(nodeSwitcher(page)).toBeVisible();
      });
    });
  }
});
