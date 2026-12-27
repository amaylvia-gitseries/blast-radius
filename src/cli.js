#!/usr/bin/env node
// blast-radius: who can move money out of a Stellar account?
//
//   blast-radius audit G... [--network testnet|mainnet] [--rpc URL]
//                           [--token T --spender S ...] [--trust G...]
//                           [--no-discover] [--json] [--fail-on high|critical]
//   blast-radius audit --file account.json        (audit a saved account)
//   blast-radius fix G... [same options]          (build unsigned fix transactions)

import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { Networks, StrKey, rpc } from '@stellar/stellar-sdk';

import { toStroops } from './amounts.js';
import { tokenContractId } from './allowance.js';
import { runAudit } from './audit.js';
import { buildFixPlan } from './fix.js';
import { SEVERITY_ORDER } from './classic.js';
import { NotFoundError } from './ledger.js';
import { renderJson, renderText } from './report.js';

const NETWORKS = {
  testnet: { passphrase: Networks.TESTNET, rpc: 'https://soroban-testnet.stellar.org' },
  // The Stellar Foundation does not host a public mainnet RPC, so --rpc is required.
  mainnet: { passphrase: Networks.PUBLIC, rpc: null },
};

const HELP = `blast-radius: who can move money out of a Stellar account?

Usage
  blast-radius audit <G-address> [options]
  blast-radius audit --file <account.json> [options]
  blast-radius fix <G-address> [options]

fix reads the account, then prints unsigned transactions that remove risky
signers and revoke open allowances. You sign them yourself, in Stellar Lab or a
wallet. It never asks for a secret key. Open allowances it finds are revoked
one transaction each: the pairs you list with --token and --spender, plus any
the scan of recent approvals finds. Sign only the steps you want.

Options
  --network <testnet|mainnet>  Network to read (default: testnet)
  --rpc <url>                  Stellar RPC server (required for mainnet)
  --token <token>              Token to check: native, CODE:ISSUER or a C... id
                               (repeat for more tokens)
  --spender <address>          Address that may have an allowance (repeat for more)
  --trust <G-address>          A signer key that is yours; shown as information
                               (repeat for more)
  --no-discover                Skip the scan for spenders you did not list
  --base-reserve <xlm>         Base reserve in XLM (default 0.5)
  --file <path>                Read the account from a saved JSON file
  --json                       Print JSON instead of text
  --fail-on <high|critical>    Exit with code 1 at or above this level
  -h, --help                   Show this help

Every --token is checked against every --spender. Unless --no-discover is given,
the tool also scans the account's recent approvals on the RPC server and checks
every spender it finds. That scan only reaches as far back as the server keeps
events (about 24 hours on public servers), so an older approval is found only if
you list its --token and --spender.

Exit codes: 0 done, 1 risk at or above --fail-on, 2 bad input or network error.`;

class UsageError extends Error {}

const VALUE_FLAGS = new Set([
  '--network', '--rpc', '--token', '--spender', '--trust', '--base-reserve', '--file', '--fail-on',
]);
const REPEATABLE = new Set(['--token', '--spender', '--trust']);

export function parseArgs(argv) {
  const opts = {
    command: null, account: null, network: 'testnet', rpc: null,
    tokens: [], spenders: [], trusted: [], baseReserve: null,
    file: null, json: false, failOn: null, help: false, discover: true,
  };
  const positional = [];

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '-h' || arg === '--help') {
      opts.help = true;
    } else if (arg === '--json') {
      opts.json = true;
    } else if (arg === '--no-discover') {
      opts.discover = false;
    } else if (VALUE_FLAGS.has(arg)) {
      const value = argv[i + 1];
      if (value === undefined || value.startsWith('--')) {
        throw new UsageError(`${arg} needs a value.`);
      }
      i += 1;
      if (arg === '--token') opts.tokens.push(value);
      else if (arg === '--spender') opts.spenders.push(value);
      else if (arg === '--trust') opts.trusted.push(value);
      else if (arg === '--network') opts.network = value;
      else if (arg === '--rpc') opts.rpc = value;
      else if (arg === '--base-reserve') opts.baseReserve = value;
      else if (arg === '--file') opts.file = value;
      else if (arg === '--fail-on') opts.failOn = value;
    } else if (arg.startsWith('--')) {
      throw new UsageError(`Unknown option ${arg}. Try --help.`);
    } else {
      positional.push(arg);
    }
  }
  [opts.command, opts.account] = positional;
  if (positional.length > 2) {
    throw new UsageError(`Unexpected extra argument "${positional[2]}".`);
  }
  return opts;
}

function validate(opts) {
  if (opts.command !== 'audit' && opts.command !== 'fix') {
    throw new UsageError(opts.command ? `Unknown command "${opts.command}". Try --help.` : 'Missing command. Try --help.');
  }
  if (opts.command === 'fix' && opts.file) {
    throw new UsageError('fix needs a live account, because it needs the current sequence number. Give an address, not --file.');
  }
  if (!NETWORKS[opts.network]) {
    throw new UsageError(`--network must be testnet or mainnet, not "${opts.network}".`);
  }
  if (Boolean(opts.account) === Boolean(opts.file)) {
    throw new UsageError('Give either an account address or --file, not both and not neither.');
  }
  if (opts.account && !StrKey.isValidEd25519PublicKey(opts.account)) {
    throw new UsageError(`"${opts.account}" is not a valid account address (it should start with G).`);
  }
  if (opts.failOn && !['high', 'critical'].includes(opts.failOn)) {
    throw new UsageError('--fail-on must be high or critical.');
  }
  for (const key of opts.trusted) {
    if (!StrKey.isValidEd25519PublicKey(key)) {
      throw new UsageError(`--trust "${key}" is not a valid G... address.`);
    }
  }
  for (const spender of opts.spenders) {
    if (!StrKey.isValidEd25519PublicKey(spender) && !StrKey.isValidContract(spender)) {
      throw new UsageError(`--spender "${spender}" is not a valid G... or C... address.`);
    }
  }
  if (opts.spenders.length > 0 && opts.tokens.length === 0) {
    throw new UsageError('--spender needs at least one --token to check it against.');
  }
  const passphrase = NETWORKS[opts.network].passphrase;
  for (const token of opts.tokens) {
    tokenContractId(token, passphrase); // throws a clear message for a bad token
  }
  if (opts.baseReserve !== null) {
    try {
      toStroops(opts.baseReserve);
    } catch {
      throw new UsageError(`--base-reserve "${opts.baseReserve}" is not an amount of XLM.`);
    }
  }
}

function needsServer(opts) {
  // A saved file needs no network unless allowances are being read.
  return Boolean(opts.account) || opts.spenders.length > 0;
}

const SIGN_HOW = [
  'How to sign and submit each step:',
  '  Open Stellar Lab (https://lab.stellar.org), choose Transaction, then Sign.',
  '  Paste the XDR, sign with your own key or wallet, then submit. Do them in order.',
].join('\n');

function renderFix(report, steps) {
  const lines = [`FIX  ${report.accountId}  (${report.network})`, ''];
  if (steps.length === 0) {
    lines.push('Nothing to fix. No risky signer or open allowance was found in what was checked.');
    return lines.join('\n');
  }
  lines.push('These transactions are unsigned. Nothing has been sent.', '');
  steps.forEach((step, i) => {
    lines.push(`${i + 1}. ${step.title}`);
    lines.push(`   ${step.detail} Needs signature weight ${step.requiredWeight}.`);
    lines.push(`   ${step.xdr}`, '');
  });
  lines.push(SIGN_HOW);
  return lines.join('\n');
}

/**
 * Runs the tool. `io` and `createServer` can be replaced in tests.
 * Returns the process exit code.
 */
export async function main(argv, io = {}) {
  const out = io.out ?? ((text) => process.stdout.write(`${text}\n`));
  const err = io.err ?? ((text) => process.stderr.write(`${text}\n`));
  const createServer = io.createServer ?? ((url) => new rpc.Server(url, { allowHttp: url.startsWith('http://') }));
  let talkingToNetwork = false;

  try {
    const opts = parseArgs(argv);
    if (opts.help || argv.length === 0) {
      out(HELP);
      return 0;
    }
    validate(opts);

    const network = NETWORKS[opts.network];
    const rpcUrl = opts.rpc ?? network.rpc;
    let server = null;
    if (needsServer(opts)) {
      if (!rpcUrl) {
        throw new UsageError('Mainnet needs your own RPC address: add --rpc <url>.');
      }
      server = createServer(rpcUrl);
    }

    let raw = null;
    if (opts.file) {
      try {
        raw = JSON.parse(await readFile(opts.file, 'utf8'));
      } catch (error) {
        throw new UsageError(`Cannot read ${opts.file}: ${error.message}`);
      }
    }

    const report = await runAudit({
      server,
      call: io.call ?? null,
      networkName: opts.file ? 'from file' : opts.network,
      passphrase: network.passphrase,
      account: opts.account,
      raw,
      tokens: opts.tokens,
      spenders: opts.spenders,
      trusted: opts.trusted,
      baseReserve: opts.baseReserve,
      discover: opts.discover && !opts.file,
      onNetwork: () => { talkingToNetwork = true; },
    });
    if (opts.command === 'fix') {
      talkingToNetwork = true;
      const steps = await buildFixPlan({ report, networkPassphrase: network.passphrase, server });
      out(opts.json ? JSON.stringify({ accountId: report.accountId, steps }, null, 2) : renderFix(report, steps));
      return 0;
    }
    out(opts.json ? renderJson(report) : renderText(report));

    if (opts.failOn) {
      const reached = SEVERITY_ORDER.indexOf(report.verdict.level === 'low' ? 'info' : report.verdict.level);
      if (reached >= SEVERITY_ORDER.indexOf(opts.failOn)) return 1;
    }
    return 0;
  } catch (error) {
    const cause = error.cause?.code ? ` (${error.cause.code})` : '';
    err(`Error: ${error.message}${cause}`);
    if (talkingToNetwork && !(error instanceof UsageError || error instanceof NotFoundError)) {
      err('If this is a network problem, check the --rpc address and your connection.');
    }
    return 2;
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main(process.argv.slice(2)).then((code) => { process.exitCode = code; });
}
