// The last file to run: a check here that stops half way leaves a login that no later test could use.
import { expect, test } from '@playwright/test';
import { changePassword, code, disableTwoFactor, enableTwoFactor, enterCode, loggedOut, login, logout, nodeSwitcher, signIn, step, wrongCode } from './app.mjs';
import { cases, titleOf } from './define.mjs';
import { rtlPassword } from './fixture.mjs';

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
});
