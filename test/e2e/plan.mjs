import { nodes } from './fixture.mjs';

export const implementations = { LND: 'LND', CLN: 'CLN', ECL: 'Eclair' };

const implementation = (name) => nodes[name].implementation;
// A failure between nodes of different implementations is a warning; between nodes of one implementation, on one node or in RTL itself, an error.
const severity = (...names) => (new Set(names.map(implementation)).size > 1 ? 'warning' : 'error');
const pair = (from, to) => ({
  id: implementation(from) + '-' + implementation(to), title: implementation(from) + '>' + implementation(to), from, to, severity: severity(from, to),
  where: implementations[implementation(from)] + ' -> ' + implementations[implementation(to)] + ' (' + from + ' -> ' + to + ')'
});
const single = (node) => ({ id: implementation(node), title: implementation(node), node, severity: 'error', where: implementation(node) + ' (' + node + ')' });
const rtl = (id, title, steps, extra = {}) => ({ id, title, steps, severity: 'error', where: 'RTL, ' + title, ...extra });

// A table with `steps` prints as a matrix, one column per entry of `columns`; without, as a list, each column with steps of its own.
// A step with `only` exists for those columns alone: RTL has no such screen for the others.
export const tables = [
  { id: 'flow', title: 'Channel and payment', steps: [
    { id: 'select', title: 'Pick the node' },
    { id: 'connect', title: 'Connect the peer' },
    { id: 'open', title: 'Open a channel' },
    { id: 'active', title: 'Channel shows as active' },
    { id: 'invoice', title: 'Create an invoice on the receiver' },
    { id: 'pay', title: 'Pay the invoice' },
    { id: 'paid', title: 'Payment shows as paid' },
    { id: 'received', title: 'Invoice shows as received' },
    { id: 'close', title: 'Close the channel' }
  ], columns: [
    pair('alice', 'bob'), pair('cln', 'cln2'), pair('eclair', 'eclair2'), pair('alice', 'cln'), pair('cln', 'alice'),
    pair('alice', 'eclair'), pair('eclair', 'alice'), pair('cln', 'eclair'), pair('eclair', 'cln')
  ] },
  { id: 'single', title: 'One node', steps: [
    { id: 'dashboard', title: 'Dashboard shows the node\'s info' },
    { id: 'address', title: 'New on-chain address' },
    { id: 'invoice', title: 'Create an invoice' }
  ], columns: [single('alice'), single('cln'), single('eclair')] },
  { id: 'rtl', title: 'RTL', columns: [
    rtl('auth', 'Authentication', [
      { id: 'wrong', title: 'A wrong password is refused' },
      { id: 'login', title: 'The password logs in' },
      { id: 'logout', title: 'Logout returns to the login screen' },
      { id: 'guard', title: 'A page opened while logged out shows the login screen' }
    ]),
    // RTL opens on alice, so it comes last and every step is a switch.
    rtl('nodes', 'Node change', ['bob', 'carol', 'cln', 'eclair', 'dave', 'cln2', 'eclair2', 'alice'].map((node) => ({ id: node, title: 'Switch to ' + node }))),
    // On carol, which opens no channel: a setting left changed cannot reach a channel open.
    rtl('settings', 'Settings', [
      { id: 'save', title: 'A changed node setting is saved' },
      { id: 'kept', title: 'The change is kept after a reload' },
      { id: 'restore', title: 'The setting is changed back' }
    ], { node: 'carol' }),
    rtl('password', 'Password change', [
      { id: 'change', title: 'The password is changed' },
      { id: 'old', title: 'The old password is refused' },
      { id: 'new', title: 'The new password logs in' },
      { id: 'restore', title: 'The password is changed back' }
    ]),
    rtl('twofa', 'Two-factor login', [
      { id: 'enable', title: 'Two-factor authentication is switched on' },
      { id: 'wrong', title: 'A wrong code is refused' },
      { id: 'login', title: 'The password and a code log in' },
      { id: 'disable', title: 'Two-factor authentication is switched off' }
    ])
  ] }
];

export const table = (id) => tables.find((entry) => entry.id === id);
export const applies = (step, column) => !step.only || step.only.includes(column.id);
export const stepsOf = (entry, column) => (entry.steps || column.steps).filter((step) => applies(step, column));
