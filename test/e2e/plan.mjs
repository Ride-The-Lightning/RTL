import { nodes } from './fixture.mjs';

export const implementations = { LND: 'LND', CLN: 'CLN', ECL: 'Eclair' };

const implementation = (name) => nodes[name].implementation;
// A failure between nodes of different implementations is a warning; between nodes of one implementation, on one node or in RTL itself, an error.
const severity = (...names) => (new Set(names.map(implementation)).size > 1 ? 'warning' : 'error');
const pair = (from, to) => ({
  id: implementation(from) + '-' + implementation(to), title: implementation(from) + '>' + implementation(to), from, to, severity: severity(from, to),
  where: implementations[implementation(from)] + ' -> ' + implementations[implementation(to)] + ' (' + from + ' -> ' + to + ')'
});
const route = (from, through, to) => ({
  id: [from, through, to].map(implementation).join('-'), title: [from, through, to].map(implementation).join('>'), from, through, to, severity: severity(from, through, to),
  where: [from, through, to].map((name) => implementations[implementation(name)]).join(' -> ') + ' (' + from + ' -> ' + through + ' -> ' + to + ')'
});
const single = (node) => ({ id: implementation(node), title: implementation(node), node, severity: 'error', where: implementation(node) + ' (' + node + ')' });
const listed = (group) => (id, title, steps, extra = {}) => ({ id, title, steps, severity: 'error', where: group + ', ' + title, ...extra });
const offers = listed('Offers');
const rtl = listed('RTL');

// A table with `steps` prints as a matrix, one column per entry of `columns`; without, as a list, each column with steps of its own.
// A step with `only` exists for those columns alone: RTL has no such screen for the others. `part` names the test of the column that runs the step.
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
    { id: 'close', title: 'Close the channel' },
    { id: 'closed', title: 'Closed channel is listed', only: ['LND-LND', 'LND-CLN', 'LND-ECL'] }
  ], columns: [
    pair('alice', 'bob'), pair('cln', 'cln2'), pair('eclair', 'eclair2'), pair('alice', 'cln'), pair('cln', 'alice'),
    pair('alice', 'eclair'), pair('eclair', 'alice'), pair('cln', 'eclair'), pair('eclair', 'cln')
  ] },
  { id: 'manage', title: 'Channel management', steps: [
    { id: 'open', title: 'Open a private channel at a chosen fee rate' },
    { id: 'pending', title: 'Channel shows as pending' },
    { id: 'active', title: 'Channel shows as active and private' },
    { id: 'policy', title: 'Update the channel\'s fee policy' },
    { id: 'backup', title: 'Back up the channels and verify the backup', only: ['LND-LND'] },
    { id: 'force', title: 'Force close the channel', only: ['LND-LND', 'ECL-ECL'] },
    { id: 'close', title: 'Close the channel', only: ['CLN-CLN'] },
    { id: 'closing', title: 'Channel shows as closing' }
  ], columns: [pair('alice', 'bob'), pair('cln', 'cln2'), pair('eclair', 'eclair2')] },
  // Two nodes of Core Lightning and of Eclair are all the fixture has, so their payments end on LND.
  { id: 'route', title: 'Routed payment', steps: [
    { id: 'open', title: 'Open the two channels' },
    { id: 'query', title: 'Query Routes finds the route' },
    { id: 'lookup', title: 'Graph Lookup finds the receiver' },
    { id: 'pay', title: 'Pay an invoice through the middle node' },
    { id: 'forward', title: 'Middle node lists the forward and its peers' },
    { id: 'reports', title: 'Reports show the forward and the payment' },
    // Here and not under One node: Core Lightning verifies a signature only of a node with an announced channel.
    { id: 'sign', title: 'Middle node signs a message and verifies it', only: ['LND-LND-LND', 'CLN-CLN-LND'] },
    { id: 'network', title: 'Network page counts the channels', only: ['LND-LND-LND'] },
    { id: 'close', title: 'Close the two channels' }
  ], columns: [route('alice', 'bob', 'carol'), route('cln2', 'cln', 'alice'), route('eclair2', 'eclair', 'alice')] },
  { id: 'single', title: 'One node', steps: [
    { id: 'dashboard', title: 'Dashboard shows the node\'s info', part: 'basics' },
    { id: 'address', title: 'New on-chain address', part: 'basics' },
    { id: 'invoice', title: 'Create an invoice', part: 'basics' },
    { id: 'lookup', title: 'Look the invoice up by its hash', part: 'basics', only: ['LND'] },
    { id: 'funds', title: 'On-chain balance is the node\'s own figure', part: 'on-chain' },
    { id: 'send', title: 'Send funds on-chain', part: 'on-chain' },
    { id: 'sent', title: 'Sent funds are listed once mined', part: 'on-chain' },
    { id: 'unpayable', title: 'A payment with no route shows the reason', part: 'tools' },
    { id: 'rates', title: 'Fee rates are shown', part: 'tools', only: ['CLN'] }
  ], columns: [single('alice'), single('cln'), single('eclair')] },
  { id: 'offer', title: 'Offers', columns: [
    offers('CLN', 'Core Lightning', [
      { id: 'enable', title: 'Offers are switched on in both nodes\' settings' },
      { id: 'open', title: 'A channel to the node with the offer is opened' },
      { id: 'create', title: 'An offer is created' },
      { id: 'pay', title: 'The offer is paid' },
      { id: 'paid', title: 'The payment is listed' },
      { id: 'used', title: 'The offer shows as used and its invoice as paid' },
      { id: 'close', title: 'The channel is closed' }
    ], { from: 'cln', to: 'cln2', where: 'Offers, CLN -> CLN (cln -> cln2)' }),
    // RTL has no screen that pays an offer from LND, and dave is the one node on LND 0.22.
    offers('LND', 'LND 0.22', [
      { id: 'create', title: 'An offer is created' },
      { id: 'listed', title: 'The offer is listed and opens' },
      { id: 'disable', title: 'The offer is disabled and enabled again' }
    ], { node: 'dave', where: 'Offers, LND 0.22 (dave)' })
  ] },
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
    rtl('layout', 'Page layout', [
      { id: 'add', title: 'A column is added to a table' },
      { id: 'shown', title: 'The table shows the column' },
      { id: 'reset', title: 'Reset to default takes it away' }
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
    ]),
    rtl('default', 'Default node', [
      { id: 'set', title: 'Another node is made the default, and RTL restarted' },
      { id: 'opens', title: 'The next login opens on that node' },
      { id: 'restore', title: 'The default is changed back' }
    ], { node: 'bob' }),
    rtl('session', 'Session end', [
      { id: 'idle', title: 'An hour without activity logs out' },
      { id: 'restart', title: 'A restart of RTL ends the session' }
    ]),
    rtl('lockout', 'Lockout', [
      { id: 'lock', title: 'Five wrong passwords lock the login' },
      { id: 'refused', title: 'The password is refused while locked' },
      { id: 'restart', title: 'The password logs in once RTL is restarted' }
    ]),
    rtl('forced', 'Default password', [
      { id: 'parked', title: 'A login with the default password opens the password change' },
      { id: 'change', title: 'Changing the password opens RTL' },
      { id: 'login', title: 'The new password logs in' }
    ])
  ] }
];

export const table = (id) => tables.find((entry) => entry.id === id);
export const applies = (step, column) => !step.only || step.only.includes(column.id);
export const stepsOf = (entry, column) => (entry.steps || column.steps).filter((step) => applies(step, column));
