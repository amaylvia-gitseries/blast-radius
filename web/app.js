// Page wiring for the Blast Radius site. One bundle, switched on <body data-page>.

import { Networks, StrKey, rpc } from '@stellar/stellar-sdk';

import { tokenContractId } from '../src/allowance.js';
import { runAudit } from '../src/audit.js';
import { buildFixPlan } from '../src/fix.js';
import { NotFoundError } from '../src/ledger.js';
import { clear, h } from './dom.js';
import { EXAMPLES } from './examples.js';
import { drawRadius, renderReport } from './render.js';

const NETWORKS = {
  testnet: { passphrase: Networks.TESTNET, rpc: 'https://soroban-testnet.stellar.org' },
  // The Stellar Development Foundation does not host a public mainnet RPC.
  mainnet: { passphrase: Networks.PUBLIC, rpc: '' },
};

const EXPLORER_TX = 'https://stellar.expert/explorer/testnet/tx/';

const lines = (text) => text.split(/[\s,]+/).map((x) => x.trim()).filter(Boolean);

// ---------------------------------------------------------------- inputs

function readFields(form) {
  const get = (name) => (form.elements[name] ? form.elements[name].value.trim() : '');
  return {
    account: get('account'),
    network: get('network') || 'testnet',
    rpc: get('rpc'),
    tokens: lines(get('tokens')),
    spenders: lines(get('spenders')),
    trusted: lines(get('trusted')),
  };
}

function fillFields(form, values) {
  const set = (name, value) => { if (form.elements[name]) form.elements[name].value = value; };
  set('account', values.account);
  set('network', values.network);
  set('rpc', values.rpc);
  set('tokens', values.tokens.join('\n'));
  set('spenders', values.spenders.join('\n'));
  set('trusted', values.trusted.join('\n'));
}

function validate(values, { checkRpc = true } = {}) {
  const errors = {};
  if (!StrKey.isValidEd25519PublicKey(values.account)) {
    errors.account = 'That is not a valid Stellar account address. It starts with G and is 56 characters long.';
  }
  if (!NETWORKS[values.network]) {
    errors.network = 'Choose testnet or mainnet.';
  }
  const network = NETWORKS[values.network];
  if (checkRpc && network && values.network === 'mainnet' && !values.rpc) {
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

function showFieldErrors(form, errors) {
  for (const input of form.querySelectorAll('[name]')) {
    const message = errors[input.name];
    const slot = form.querySelector(`[data-error-for="${input.name}"]`);
    if (message) input.setAttribute('aria-invalid', 'true'); else input.removeAttribute('aria-invalid');
    if (slot) { slot.textContent = message ?? ''; slot.hidden = !message; }
  }
  const first = Object.keys(errors)[0];
  if (first && form.elements[first]) form.elements[first].focus();
}

function toParams(values) {
  const params = new URLSearchParams();
  params.set('account', values.account);
  params.set('network', values.network);
  if (values.rpc) params.set('rpc', values.rpc);
  for (const t of values.tokens) params.append('token', t);
  for (const sp of values.spenders) params.append('spender', sp);
  for (const k of values.trusted) params.append('trust', k);
  return params;
}

function fromParams(params) {
  return {
    account: params.get('account') ?? '',
    network: params.get('network') ?? 'testnet',
    rpc: params.get('rpc') ?? '',
    tokens: params.getAll('token'),
    spenders: params.getAll('spender'),
    trusted: params.getAll('trust'),
  };
}

// ---------------------------------------------------------------- running

function explainError(error, values) {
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

async function auditLive(values) {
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
  });
  const buildFix = () => buildFixPlan({ report, networkPassphrase: network.passphrase, server });
  return { report, buildFix };
}

async function auditExample(name) {
  return runAudit({
    networkName: 'from file',
    passphrase: Networks.TESTNET,
    raw: EXAMPLES[name].raw,
  });
}

// ---------------------------------------------------------------- pages

function setupHome() {
  const form = document.getElementById('check-form');
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const values = readFields(form);
    const errors = validate(values, { checkRpc: false });
    showFieldErrors(form, errors);
    if (Object.keys(errors).length > 0) return;
    window.location.href = `audit.html?${toParams(values).toString()}`;
  });

  const figure = document.getElementById('sample');
  auditExample('agent-takeover').then((report) => {
    figure.prepend(drawRadius(report));
  });
}

function setupAudit() {
  const form = document.getElementById('check-form');
  const status = document.getElementById('status');
  const result = document.getElementById('result');
  const rpcField = document.getElementById('rpc-field');
  const submit = document.getElementById('submit');

  const syncRpcField = () => {
    const mainnet = form.elements.network.value === 'mainnet';
    rpcField.hidden = !mainnet && !form.elements.rpc.value;
  };
  form.elements.network.addEventListener('change', syncRpcField);

  const showStatus = (node) => { clear(status); status.hidden = !node; if (node) status.append(node); };

  async function run(values, { push }) {
    const errors = validate(values);
    showFieldErrors(form, errors);
    if (Object.keys(errors).length > 0) { clear(result); showStatus(null); return; }

    if (push) history.pushState(null, '', `?${toParams(values).toString()}`);
    clear(result);
    showStatus(h('p', null, `Reading ${values.network} ledger data for ${values.account.slice(0, 6)}...`));
    submit.disabled = true;
    try {
      const { report, buildFix } = await auditLive(values);
      showStatus(null);
      const link = `${window.location.origin}${window.location.pathname}?${toParams(values).toString()}`;
      result.append(renderReport(report, { permalink: link, buildFix }));
      result.scrollIntoView({ block: 'start' });
    } catch (error) {
      const { title, body, detail } = explainError(error, values);
      showStatus(h('div', { class: 'error-box', role: 'alert' },
        h('h2', null, title),
        h('p', null, body),
        detail ? h('details', null, h('summary', null, 'Technical detail'), h('pre', null, detail)) : null));
    } finally {
      submit.disabled = false;
    }
  }

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    run(readFields(form), { push: true });
  });

  async function fromLocation() {
    const params = new URLSearchParams(window.location.search);
    const example = params.get('example');
    if (example && EXAMPLES[example]) {
      clear(result);
      showStatus(null);
      const report = await auditExample(example);
      result.append(h('p', { class: 'small', style: 'margin:0 0 16px' },
        `Saved example: ${EXAMPLES[example].title}. It runs from a file in this site, not from the live network.`));
      result.append(renderReport(report, { permalink: `${window.location.origin}${window.location.pathname}?example=${example}` }));
      return;
    }
    if (params.get('account')) {
      const values = fromParams(params);
      fillFields(form, values);
      const details = document.getElementById('more');
      if (values.tokens.length || values.spenders.length || values.trusted.length) details.open = true;
      syncRpcField();
      await run(values, { push: false });
    }
  }

  window.addEventListener('popstate', fromLocation);
  syncRpcField();
  fromLocation();
}

async function setupExamples() {
  const target = document.getElementById('proof');
  let proof = null;
  try {
    const response = await fetch('assets/proof.json', { cache: 'no-cache' });
    if (response.ok) proof = await response.json();
  } catch {
    proof = null;
  }

  clear(target);
  if (!proof || !Array.isArray(proof.steps) || proof.steps.length === 0) {
    target.append(h('div', { class: 'proof-empty' },
      h('p', { style: 'margin:0 0 6px' }, h('strong', null, 'No testnet run is recorded yet.')),
      h('p', { class: 'small', style: 'margin:0' }, 'Running the demo script creates accounts on Stellar testnet and writes every transaction hash here. See the README.')));
    return;
  }

  const rows = proof.steps.map((step) => {
    const hashOk = /^[0-9a-f]{64}$/i.test(step.hash ?? '');
    const accountOk = StrKey.isValidEd25519PublicKey(step.account ?? '');
    return h('tr', null,
      h('td', null, step.title),
      h('td', null, step.description),
      h('td', { class: 'mono' }, hashOk
        ? h('a', { href: `${EXPLORER_TX}${step.hash}`, rel: 'noopener' }, `${step.hash.slice(0, 8)}...${step.hash.slice(-6)}`)
        : '-'),
      h('td', null, accountOk
        ? h('a', { href: `audit.html?account=${step.account}&network=testnet` }, 'Audit this account')
        : '-'));
  });

  target.append(
    h('p', { class: 'small' }, `Recorded on ${proof.network ?? 'testnet'}${proof.generatedAt ? ` at ${proof.generatedAt}` : ''}. Each transaction hash opens in a public block explorer, so it can be checked independently.`),
    h('div', { class: 'table-wrap' }, h('table', { class: 'ruled' },
      h('thead', null, h('tr', null, ['Step', 'What happened', 'Transaction', 'Audit'].map((t) => h('th', { scope: 'col' }, t)))),
      h('tbody', null, rows))));
}

const page = document.body.dataset.page;
if (page === 'home') setupHome();
else if (page === 'audit') setupAudit();
else if (page === 'examples') setupExamples();
