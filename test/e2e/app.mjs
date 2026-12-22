import { expect, test } from '@playwright/test';
import { rtlPassword } from './fixture.mjs';

const homeUrl = { LND: 'lnd', CLN: 'cln', ECL: 'ecl' };

const errorDialog = (page) => page.getByRole('dialog').filter({ has: page.getByRole('heading', { name: 'Error Message' }) });
export const shownOnScreen = async (page) => {
  const texts = await errorDialog(page).or(page.locator('.alert-danger, mat-error')).or(page.getByText(/^Error! /)).filter({ visible: true }).allInnerTexts().catch(() => []);
  return [...new Set(texts.map((text) => text.replace(/\s+/g, ' ').trim()).filter(Boolean))].join(' | ').slice(0, 600);
};

export const step = (page, { id, title }, body) => test.step(title, async () => {
  try {
    return await body();
  } catch (err) {
    const message = await shownOnScreen(page);
    if (message) { test.info().annotations.push({ type: 'rtl-message', description: id + '\n' + message }); }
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

export const closeDialogs = async (page) => {
  const dialog = page.getByRole('dialog');
  for (let open = await dialog.count(); open > 0; open--) {
    await dialog.last().getByRole('button', { name: 'X', exact: true }).click();
    await expect(dialog).toHaveCount(open - 1);
  }
};

// A table has finished loading when its indeterminate bar is gone; a row's balance bar is a progress bar too.
export const loaded = (page) => expect(page.locator('mat-progress-bar[mode="indeterminate"]')).toHaveCount(0);

export const rows = (page, text) => page.getByRole('row').filter({ hasText: text });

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
