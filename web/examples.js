// Saved accounts for trying the tool without an address. These never touch the
// network, and the pages say so.

import coSigned from '../examples/co-signed-vault.json';
import canPay from '../examples/agent-can-pay.json';
import takeover from '../examples/agent-takeover.json';

export const EXAMPLES = {
  'co-signed-vault': {
    title: 'Co-signed vault',
    description: 'Two keys must agree before any payment. Nothing is flagged.',
    raw: coSigned,
  },
  'agent-can-pay': {
    title: 'Agent that can pay',
    description: 'A spare signer can send funds without the owner.',
    raw: canPay,
  },
  'agent-takeover': {
    title: 'Agent that can take over',
    description: 'A signer can change who controls the account, including removing the owner.',
    raw: takeover,
  },
};
