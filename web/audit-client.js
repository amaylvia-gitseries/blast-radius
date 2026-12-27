// Everything the app needs to run an audit from the browser: input checks,
// permalinks (as URL parameters), plain-language errors, and the live and
// saved-example runners. No screen code lives here.

import { Networks, StrKey, rpc } from '@stellar/stellar-sdk';

import { tokenContractId } from '../src/allowance.js';
import { runAudit } from '../src/audit.js';
import { buildFixPlan } from '../src/fix.js';
import { NotFoundError } from '../src/ledger.js';
import { EXAMPLES } from './examples.js';

export const NETWORKS = {
  testnet: { passphrase: Networks.TESTNET, rpc: 'https://soroban-testnet.stellar.org' },
  // The Stellar Development Foundation does not host a public mainnet RPC.
  mainnet: { passphrase: Networks.PUBLIC, rpc: '' },
};

export const EXPLORER_TX = 'https://stellar.expert/explorer/testnet/tx/';

export const splitList = (text) => text.split(/[\s,]+/).map((x) => x.trim()).filter(Boolean);

/** Form state (all strings) to audit values (lists trimmed and split). */
export function valuesFromForm(form) {
  return {
    account: form.account.trim(),
    network: form.network || 'testnet',
    rpc: form.rpc.trim(),
    tokens: splitList(form.tokens),
    spenders: splitList(form.spenders),
    trusted: splitList(form.trusted),
  };
}

export function formFromValues(values) {
  return {
    account: values.account,
    network: values.network,
    rpc: values.rpc,
    tokens: values.tokens.join('\n'),
    spenders: values.spenders.join('\n'),
    trusted: values.trusted.join('\n'),
  };
}

export const EMPTY_FORM = { account: '', network: 'testnet', rpc: '', tokens: '', spenders: '', trusted: '' };

export function validate(values) {
  const errors = {};
  if (!StrKey.isValidEd25519PublicKey(values.account)) {
    errors.account = 'That is not a valid Stellar account address. It starts with G and is 56 characters long.';
  }
  if (!NETWORKS[values.network]) errors.network = 'Choose testnet or mainnet.';
  const network = NETWORKS[values.network];
  if (network && values.network === 'mainnet' && !values.rpc) {
    errors.rpc = 'Mainnet needs an RPC server address. The Stellar Development Foundation does not run a public one. Paste the address of yours.';
  }
  if (values.rpc) {
    try {
      const url = new URL(values.rpc);
      const local = ['localhost', '127.0.0.1'].includes(url.hostname);
      if (url.protocol !== 'https:' && !(url.protocol === 'http:' && local)) throw new Error('scheme');
    } catch {
      errors.rpc = 'The RPC address must be a full https:// address.';
    }
  }
  if (network) {
    for (const token of values.tokens) {
      try {
        tokenContractId(token, network.passphrase);
      } catch (error) {
        errors.tokens = error.message;
        break;
      }
    }
  }
  for (const spender of values.spenders) {
    if (!StrKey.isValidEd25519PublicKey(spender) && !StrKey.isValidContract(spender)) {
      errors.spenders = `"${spender}" is not a valid account (G...) or contract (C...) address.`;
      break;
    }
  }
  if (values.spenders.length > 0 && values.tokens.length === 0) {
    errors.tokens = errors.tokens ?? 'Add at least one token to check the spenders against.';
  }
  for (const key of values.trusted) {
    if (!StrKey.isValidEd25519PublicKey(key)) {
      errors.trusted = `"${key}" is not a valid account address.`;
      break;
    }
  }
  return errors;
}

export function toParams(values) {
  const params = new URLSearchParams();
  params.set('account', values.account);
  params.set('network', values.network);
  if (values.rpc) params.set('rpc', values.rpc);
  for (const t of values.tokens) params.append('token', t);
  for (const sp of values.spenders) params.append('spender', sp);
  for (const k of values.trusted) params.append('trust', k);
  return params;
}

export function fromParams(params) {
  return {
    account: params.get('account') ?? '',
    network: params.get('network') ?? 'testnet',
    rpc: params.get('rpc') ?? '',
    tokens: params.getAll('token'),
    spenders: params.getAll('spender'),
    trusted: params.getAll('trust'),
  };
}

export function explainError(error, values) {
  if (error instanceof NotFoundError) {
    return {
      title: 'That account does not exist on this network',
      body: `No account with this address was found on ${values.network}. Check the address and the network. Testnet is reset from time to time, so older testnet accounts may be gone.`,
    };
  }
  const where = values.rpc || NETWORKS[values.network].rpc;
  return {
    title: 'The Stellar RPC server could not be reached',
    body: `The request to ${where} failed. This can be a network problem, or the server may refuse requests from web pages. Try again in a moment, or run the same check from the command line.`,
    detail: error.message,
  };
}

export async function auditLive(values) {
  const network = NETWORKS[values.network];
  const url = values.rpc || network.rpc;
  const server = new rpc.Server(url, { allowHttp: url.startsWith('http://') });
  const report = await runAudit({
    server,
    networkName: values.network,
    passphrase: network.passphrase,
    account: values.account,
    tokens: values.tokens,
    spenders: values.spenders,
    trusted: values.trusted,
    discover: true,
  });
  const buildFix = () => buildFixPlan({ report, networkPassphrase: network.passphrase, server });
  return { report, buildFix };
}

export async function auditExample(name) {
  return runAudit({
    networkName: 'from file',
    passphrase: Networks.TESTNET,
    raw: EXAMPLES[name].raw,
  });
}

export { EXAMPLES };
