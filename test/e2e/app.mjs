import { expect, test } from '@playwright/test';
import { authenticator } from 'otplib';
import { rtlPassword } from './fixture.mjs';

const homeUrl = { LND: 'lnd', CLN: 'cln', ECL: 'ecl' };

const errorDialog = (page) => page.getByRole('dialog').filter({ has: page.getByRole('heading', { name: 'Error Message' }) });
export const shownOnScreen = async (page) => {
  const texts = await errorDialog(page).or(page.locator('.alert-danger, mat-error')).or(page.getByText(/^Error! /)).filter({ visible: true }).allInnerTexts().catch(() => []);
  return [...new Set(texts.map((text) => text.replace(/\s+/g, ' ').trim()).filter(Boolean))].join(' | ').slice(0, 600);
};

// A step the column does not have (plan.mjs, `only`) is left out.
export const step = (page, entry, body, { screenshot = false } = {}) => entry && test.step(entry.title, async () => {
  try {
    return await body();
  } catch (err) {
    const message = await shownOnScreen(page);
    if (message) { test.info().annotations.push({ type: 'rtl-message', description: entry.id + '\n' + message }); }
    if (screenshot) { await test.info().attach(entry.id + '.png', { body: await page.screenshot().catch(() => Buffer.alloc(0)), contentType: 'image/png' }); }
    throw err;
  }
});

// Only an alert with text counts: RTL flashes an empty one while some dialogs submit.
export const settled = async (page, done, { timeout = 30000 } = {}) => {
  const failure = errorDialog(page).or(page.locator('.alert-danger')).filter({ visible: true, hasText: /\S/ });
  await expect(done.or(failure).first()).toBeVisible({ timeout });
  if (await failure.count() && !(await done.isVisible())) { throw new Error('RTL showed an error: ' + await shownOnScreen(page)); }
};

// The node switcher has no label; it is the dropdown that shows the selected node, "alice (LND)".
export const nodeSwitcher = (page) => page.getByRole('combobox', { name: /\((LND|CLN|ECL)\)$/ });

export const signIn = async (page, password) => {
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Login' }).click();
};

// For a login that leaves the screen as it was: returns once RTL has answered it.
export const signInAnswered = async (page, password) => {
  const answered = page.waitForResponse((response) => response.url().includes('/api/authenticate') && response.request().method() === 'POST');
  await signIn(page, password);
  await answered;
};

export const login = async (page) => {
  await page.goto('./');
  await signIn(page, rtlPassword);
  await expect(nodeSwitcher(page)).toBeVisible();
};

export const loggedOut = async (page) => {
  await expect(page).toHaveURL(/\/rtl\/login$/);
  await expect(page.getByLabel('Password', { exact: true })).toBeVisible();
  await expect(nodeSwitcher(page)).toHaveCount(0);
};

export const logout = async (page) => {
  await menu(page, 'Logout');
  await dialog(page, 'Logout from this device?').getByRole('button', { name: 'Logout' }).click();
  await loggedOut(page);
};

export const selectNode = async (page, node) => {
  await closeDialogs(page);
  await expect(nodeSwitcher(page)).toBeVisible();
  if (!(await page.getByRole('combobox', { name: node.label, exact: true }).count())) {
    await nodeSwitcher(page).click();
    await page.getByRole('option', { name: node.label, exact: true }).click();
  }
  await expect(page.getByRole('combobox', { name: node.label, exact: true })).toBeVisible();
  await menu(page, 'Dashboard');
  await expect(page).toHaveURL(new RegExp('/rtl/' + homeUrl[node.implementation] + '/home'));
  await settled(page, page.getByText('Welcome ' + node.name + '!'));
};

export const menu = async (page, ...path) => {
  if (path.length > 1) {
    const parent = page.getByRole('treeitem', { name: new RegExp('^' + path[0] + ' toggle') });
    if (await parent.getAttribute('aria-expanded') !== 'true') { await page.getByRole('button', { name: 'toggle ' + path[0] }).click(); }
  }
  await page.getByRole('treeitem', { name: path[path.length - 1], exact: true }).click();
};

export const tab = (page, name) => page.getByRole('tab', { name, exact: true }).click();

// RTL can have a spinner dialog closing behind the one that matters, so a dialog is found by its title.
export const dialog = (page, title) => page.getByRole('dialog').filter({ hasText: title });
export const close = async (open) => {
  await open.getByRole('button', { name: 'X', exact: true }).click();
  await expect(open).toHaveCount(0);
};

// A spinner is a dialog too, with nothing to close it by: it goes away by itself.
export const closeDialogs = async (page) => {
  const closable = page.getByRole('dialog').filter({ has: page.getByRole('button', { name: 'X', exact: true }) });
  for (let open = await closable.count(); open > 0; open--) {
    await closable.last().getByRole('button', { name: 'X', exact: true }).click();
    await expect(closable).toHaveCount(open - 1);
  }
};

// A table has finished loading when its indeterminate bar is gone; a row's balance bar is a progress bar too.
export const loaded = (page) => expect(page.locator('mat-progress-bar[mode="indeterminate"]')).toHaveCount(0);

export const rows = (page, text) => page.getByRole('row').filter({ hasText: text });
export const sats = (amount) => amount.toLocaleString('en-US');

// A row's state is a dot whose only text is its tooltip, which is also its accessible description.
export const stateOf = (row) => row.locator('.dot').first();
export const countInState = async (matching, state) => {
  let count = 0;
  for (const row of await matching.all()) {
    if (await stateOf(row).getAttribute('aria-describedby').then((id) => (id ? row.page().locator('[id="' + id + '"]').textContent() : '')) === state) { count++; }
  }
  return count;
};

export const rowAction = async (row, action) => {
  await row.getByRole('combobox', { name: 'Actions' }).click();
  await row.page().getByRole('option', { name: action, exact: true }).click();
};

// Reloads the page until `check` passes: RTL reads most lists once and has no push for a confirmed channel.
export const afterReload = async (page, open, check, { timeout = 90000 } = {}) => {
  await expect(async () => {
    await page.reload();
    await open();
    await check();
  }).toPass({ timeout, intervals: [3000] });
};

export const publicKey = async (page) => {
  await menu(page, 'Public Key');
  const shown = dialog(page, 'Node pubkey');
  await expect(shown.getByText(/^0[23][0-9a-f]{64}$/)).toBeVisible();
  const key = (/0[23][0-9a-f]{64}/).exec(await shown.innerText())[0];
  await close(shown);
  return key;
};

// A peer as its own node names it: the key in RTL's Public Key dialog, read on that node.
export const asPeer = async (page, node) => {
  await selectNode(page, node);
  const pubkey = await publicKey(page);
  return { ...node, pubkey, uri: pubkey + '@' + node.name + ':9735' };
};

export const nodeSetting = async (page, name) => {
  await menu(page, 'Node Config');
  const panel = page.getByRole('button', { name, exact: true });
  if (await panel.getAttribute('aria-expanded') !== 'true') { await panel.click(); }
  const toggle = page.getByRole('switch', { name, exact: true });
  await expect(toggle).toBeVisible();
  return toggle;
};

export const saveNodeSettings = async (page) => {
  await page.getByRole('button', { name: 'Update', exact: true }).click();
  await settled(page, page.getByText('Node settings updated successfully!'));
};

// Each table's columns are a dropdown of its own in the page layout; the peers table's is the one with the public key.
const layoutColumns = async (page) => {
  await menu(page, 'Node Config');
  await tab(page, 'Page Layout');
  const panel = page.getByRole('button', { name: 'Peers Channels', exact: true });
  if (await panel.getAttribute('aria-expanded') !== 'true') { await panel.click(); }
  const columns = page.getByRole('region', { name: 'Peers Channels' }).getByRole('combobox', { name: 'Column selection (Desktop Resolution)' }).filter({ hasText: 'Public Key' });
  await expect(columns).toBeVisible();
  return columns;
};
const saveLayout = async (page) => {
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await settled(page, page.getByText('Page Layout Updated Successfully!'));
};

export const addPeersColumn = async (page, name) => {
  await (await layoutColumns(page)).click();
  await page.getByRole('option', { name, exact: true }).click();
  await page.keyboard.press('Escape');
  await saveLayout(page);
};

export const resetLayout = async (page) => {
  await layoutColumns(page);
  await page.getByRole('button', { name: 'Reset to Default', exact: true }).click();
  await saveLayout(page);
};

export const peersColumn = async (page, name) => {
  await menu(page, 'Lightning', 'Peers/Channels');
  await tab(page, 'Peers');
  await expect(page.getByRole('columnheader', { name: 'Public Key', exact: true })).toBeVisible();
  return page.getByRole('columnheader', { name, exact: true });
};

const settings = async (page) => {
  await page.getByRole('button', { name: 'RTL Logo' }).click();
  await page.getByRole('menuitem', { name: 'Settings' }).click();
};

export const setDefaultNode = async (page, node) => {
  await settings(page);
  await page.getByRole('combobox', { name: 'Default Node' }).click();
  await page.getByRole('option', { name: node.label, exact: true }).click();
  await page.getByRole('button', { name: 'Update', exact: true }).click();
  await settled(page, page.getByText('Default Node Updated.'));
};

const authSettings = async (page) => {
  await settings(page);
  await tab(page, 'Authentication');
};

// On the password form, which a login with a default password opens by itself.
export const enterPasswordChange = async (page, from, to) => {
  await page.getByLabel('Current Password').fill(from);
  await page.getByLabel('New Password', { exact: true }).fill(to);
  await page.getByLabel('Confirm New Password').fill(to);
  await page.getByRole('button', { name: 'Change Password' }).click();
  await settled(page, page.getByText('Password Reset Successful!').last());
};

export const changePassword = async (page, from, to) => {
  await authSettings(page);
  await enterPasswordChange(page, from, to);
};

export const code = (secret) => authenticator.generate(secret);
// RTL also takes the code of the 30 seconds before and after, so a wrong code is one that is none of the three.
export const wrongCode = (secret) => {
  const taken = [-30, 0, 30].map((shift) => authenticator.clone({ epoch: Date.now() + (shift * 1000) }).generate(secret));
  return ['000000', '111111', '222222', '333333'].find((candidate) => !taken.includes(candidate));
};

const twoFactorDialog = async (page, action) => {
  await authSettings(page);
  await page.getByRole('button', { name: action, exact: true }).click();
  const setup = dialog(page, (action === 'Disable 2FA' ? 'Disable' : 'Setup') + ' Two Factor Authentication');
  await setup.getByRole('textbox', { name: 'Password' }).fill(rtlPassword);
  await setup.getByRole('button', { name: 'Confirm' }).click();
  return setup;
};

export const enableTwoFactor = async (page) => {
  const setup = await twoFactorDialog(page, 'Enable 2FA');
  const shown = setup.getByRole('textbox', { name: 'Secret Code' });
  await expect(shown).toHaveValue(/^[A-Z2-7]{16,}$/);
  const secret = await shown.inputValue();
  await setup.getByRole('button', { name: 'Next' }).click();
  await setup.getByRole('textbox', { name: 'Token' }).fill(code(secret));
  await setup.getByRole('button', { name: 'Verify', exact: true }).click();
  await expect(setup.getByText('Success! You are all set.')).toBeVisible();
  await setup.getByRole('button', { name: 'Close' }).click();
  await expect(page.getByRole('button', { name: 'Disable 2FA' })).toBeVisible();
  return secret;
};

export const disableTwoFactor = async (page) => {
  const setup = await twoFactorDialog(page, 'Disable 2FA');
  await setup.getByRole('button', { name: 'Disable', exact: true }).click();
  await expect(setup.getByText('Two factor authentication removed from RTL.')).toBeVisible();
  await setup.getByRole('button', { name: 'Close' }).click();
  await expect(page.getByRole('button', { name: 'Enable 2FA' })).toBeVisible();
};

export const enterCode = async (page, token) => {
  const prompt = dialog(page, 'Two Factor Token');
  await prompt.getByRole('textbox', { name: 'Token' }).fill(token);
  await prompt.getByRole('button', { name: 'Verify Token' }).click();
};
