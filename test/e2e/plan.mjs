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

export const pairTitle = (id) => id.split('-').map((implementation) => implementations[implementation]).join(' -> ');
// A failure between two different implementations is a warning; between two nodes of one implementation, or on one node, an error.
export const pairSeverity = (id) => (id.split('-')[0] === id.split('-')[1] ? 'error' : 'warning');
