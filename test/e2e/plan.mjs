export const implementations = { LND: 'LND', CLN: 'CLN', ECL: 'Eclair' };

export const pairs = [
  { id: 'LND-LND', from: 'alice', to: 'bob' },
  { id: 'LND-CLN', from: 'alice', to: 'cln' },
  { id: 'CLN-LND', from: 'cln', to: 'alice' },
  { id: 'LND-ECL', from: 'alice', to: 'eclair' },
  { id: 'ECL-LND', from: 'eclair', to: 'alice' },
  { id: 'CLN-ECL', from: 'cln', to: 'eclair' },
  { id: 'ECL-CLN', from: 'eclair', to: 'cln' }
];

export const notCovered = [
  { id: 'CLN-CLN', reason: 'the fixture has one Core Lightning node' },
  { id: 'ECL-ECL', reason: 'the fixture has one Eclair node' }
];

export const flowSteps = [
  { id: 'select', title: 'Pick the node' },
  { id: 'connect', title: 'Connect the peer' },
  { id: 'open', title: 'Open a channel' },
  { id: 'active', title: 'Channel shows as active' },
  { id: 'invoice', title: 'Create an invoice on the receiver' },
  { id: 'pay', title: 'Pay the invoice' },
  { id: 'paid', title: 'Payment shows as paid' },
  { id: 'received', title: 'Invoice shows as received' },
  { id: 'close', title: 'Close the channel' }
];

export const singleNodes = [
  { id: 'LND', node: 'alice' },
  { id: 'CLN', node: 'cln' },
  { id: 'ECL', node: 'eclair' }
];

export const singleSteps = [
  { id: 'dashboard', title: 'Dashboard shows the node\'s info' },
  { id: 'address', title: 'New on-chain address' },
  { id: 'invoice', title: 'Create an invoice' }
];

export const rtlChecks = [
  { id: 'auth', title: 'Authentication', steps: [
    { id: 'wrong', title: 'A wrong password is refused' },
    { id: 'login', title: 'The password logs in' },
    { id: 'logout', title: 'Logout returns to the login screen' },
    { id: 'guard', title: 'A page opened while logged out shows the login screen' }
  ] },
  // RTL opens on alice, so it comes last and every step is a switch.
  { id: 'nodes', title: 'Node change', steps: ['bob', 'carol', 'cln', 'eclair', 'dave', 'alice'].map((node) => ({ id: node, title: 'Switch to ' + node })) },
  // On carol, which no flow uses: a setting left changed cannot reach a channel open.
  { id: 'settings', title: 'Settings', node: 'carol', steps: [
    { id: 'save', title: 'A changed node setting is saved' },
    { id: 'kept', title: 'The change is kept after a reload' },
    { id: 'restore', title: 'The setting is changed back' }
  ] }
];

export const pairTitle = (id) => id.split('-').map((implementation) => implementations[implementation]).join(' -> ');
// A failure between two different implementations is a warning; between two nodes of one implementation, or on one node, an error.
export const pairSeverity = (id) => (id.split('-')[0] === id.split('-')[1] ? 'error' : 'warning');
