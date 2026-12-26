#!/usr/bin/env node
// npm run demo
//
// A real run on Stellar testnet, start to finish:
//   1. create two funded accounts with Friendbot (free test money)
//   2. set up a vault where the agent is a signer that can pay alone (the
//      mistake Blast Radius exists to catch) and holds a 50 XLM allowance
//   3. audit the vault           -> expect HIGH RISK
//   4. build the fix with the same code the website uses, sign it, submit it
//   5. audit the vault again     -> expect NOTHING FLAGGED
// and writes every transaction hash to docs/assets/proof.json and TESTNET-PROOF.md.
//
//   npm run demo                 full run
//   npm run demo -- --setup-only stop after step 3, keep the keys in demo-keys.testnet.json
//   npm run demo -- --no-proof   do not write the proof files
//
// Only testnet. The keys it makes are worthless test keys.

import { writeFile } from 'node:fs/promises';
import {
  Address, Asset, BASE_FEE, Keypair, Networks, Operation, TransactionBuilder, nativeToScVal, rpc,
} from '@stellar/stellar-sdk';

import { runAudit } from '../src/audit.js';
import { buildFixPlan } from '../src/fix.js';
import { EXPLORER_TX, proofMarkdown } from '../src/proof.js';
import { renderText } from '../src/report.js';
import { submitAndWait } from '../src/tx.js';

const RPC_URL = 'https://soroban-testnet.stellar.org';
const FRIENDBOT = 'https://friendbot.stellar.org/';
const PASSPHRASE = Networks.TESTNET;
const ALLOWANCE_STROOPS = 500_000_000n; // 50 XLM
const TWO_DAYS_IN_LEDGERS = 17_280 * 2;

const args = new Set(process.argv.slice(2));
if (args.has('--help') || args.has('-h')) {
  console.log('npm run demo [-- --setup-only] [-- --no-proof]\nRuns a real testnet demo and records every transaction hash.');
  process.exit(0);
}
const setupOnly = args.has('--setup-only');
const writeProof = !args.has('--no-proof') && !setupOnly;

const server = new rpc.Server(RPC_URL);
const proof = {
  network: 'testnet',
  generatedAt: null,
  accounts: { vault: null, agent: null },
  steps: [],
  audits: {},
};

const say = (text = '') => console.log(text);
const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

async function step(title, work) {
  say(`\n> ${title}`);
  try {
    return await work();
  } catch (error) {
    say(`\nFAILED at: ${title}`);
    say(`Reason: ${error.message}`);
    say('Send a screenshot of this screen so it can be fixed.');
    process.exit(1);
  }
  return null;
}

async function fund(address) {
  const response = await fetch(`${FRIENDBOT}?addr=${address}`);
  const text = await response.text();
  if (!response.ok) throw new Error(`Friendbot said ${response.status}: ${text.slice(0, 200)}`);
  let hash = null;
  try { hash = JSON.parse(text).hash ?? null; } catch { /* not JSON: fine */ }
  for (let i = 0; i < 30; i += 1) {
    try { await server.getAccount(address); return hash; } catch { await sleep(1000); }
  }
  throw new Error('The funded account never appeared on the RPC server.');
}

async function signAndSubmit(tx, keypair) {
  tx.sign(keypair);
  const { hash } = await submitAndWait(server, tx);
  say(`  confirmed ${hash}`);
  say(`  ${EXPLORER_TX}${hash}`);
  return hash;
}

function record(title, description, hash) {
  proof.steps.push({ title, description, hash, account: proof.accounts.vault });
}

async function audit(label) {
  const report = await runAudit({
    server,
    networkName: 'testnet',
    passphrase: PASSPHRASE,
    account: proof.accounts.vault,
    tokens: ['native'],
    spenders: [proof.accounts.agent],
  });
  say(`\n${label}\n`);
  say(renderText(report));
  return report;
}

say('Blast Radius testnet demo. Real transactions on Stellar testnet, no real money.');

const owner = Keypair.random();
const agent = Keypair.random();
proof.accounts.vault = owner.publicKey();
proof.accounts.agent = agent.publicKey();
say(`Vault: ${proof.accounts.vault}`);
say(`Agent: ${proof.accounts.agent}`);

await step('Fund the vault and the agent with Friendbot', async () => {
  const vaultHash = await fund(owner.publicKey());
  await fund(agent.publicKey());
  say('  both accounts are funded');
  record('Create and fund the vault', 'Friendbot funds a new testnet account with test XLM.', vaultHash);
});

await step('Make the agent a signer that can pay alone (the mistake)', async () => {
  const account = await server.getAccount(owner.publicKey());
  const tx = new TransactionBuilder(account, { fee: BASE_FEE, networkPassphrase: PASSPHRASE })
    .addOperation(Operation.setOptions({
      masterWeight: 2, lowThreshold: 1, medThreshold: 1, highThreshold: 2,
      signer: { ed25519PublicKey: agent.publicKey(), weight: 1 },
    }))
    .setTimeout(300)
    .build();
  const hash = await signAndSubmit(tx, owner);
  record('Add the agent as a signer', 'Master weight 2, agent weight 1, thresholds low 1, medium 1, high 2. The agent can now send payments alone.', hash);
});

await step('Give the agent a 50 XLM allowance for two days', async () => {
  const latest = await server.getLatestLedger();
  const account = await server.getAccount(owner.publicKey());
  const token = Asset.native().contractId(PASSPHRASE);
  const op = Operation.invokeContractFunction({
    contract: token,
    function: 'approve',
    args: [
      new Address(owner.publicKey()).toScVal(),
      new Address(agent.publicKey()).toScVal(),
      nativeToScVal(ALLOWANCE_STROOPS, { type: 'i128' }),
      nativeToScVal(latest.sequence + TWO_DAYS_IN_LEDGERS, { type: 'u32' }),
    ],
  });
  const built = new TransactionBuilder(account, { fee: BASE_FEE, networkPassphrase: PASSPHRASE })
    .addOperation(op)
    .setTimeout(300)
    .build();
  const prepared = await server.prepareTransaction(built);
  const hash = await signAndSubmit(prepared, owner);
  record('Approve a 50 XLM allowance', 'The vault approves the agent to pull up to 50 XLM from the native token until about two days from now.', hash);
});

const before = await step('Audit the vault', () => audit('BEFORE THE FIX'));
proof.audits.before = { level: before.verdict.level, label: before.verdict.label, headline: before.verdict.headline };

if (setupOnly) {
  const keys = { network: 'testnet', vault: { public: owner.publicKey(), secret: owner.secret() }, agent: { public: agent.publicKey() } };
  await writeFile(new URL('../demo-keys.testnet.json', import.meta.url), `${JSON.stringify(keys, null, 2)}\n`);
  say('\nSetup done. The vault is in its risky state.');
  say(`Paste ${proof.accounts.vault} into the Audit page, build the fix, and sign it in Stellar Lab`);
  say('with the vault secret from demo-keys.testnet.json (a worthless testnet key).');
  process.exit(0);
}

await step('Build the fix, sign it with the vault key and submit it', async () => {
  const steps = await buildFixPlan({ report: before, networkPassphrase: PASSPHRASE, server });
  if (steps.length === 0) throw new Error('The audit found nothing to fix, which was not expected.');
  for (const fixStep of steps) {
    say(`  ${fixStep.title}`);
    const tx = TransactionBuilder.fromXDR(fixStep.xdr, PASSPHRASE);
    const hash = await signAndSubmit(tx, owner);
    record(fixStep.title, `${fixStep.detail} Built by the same code as the website's Build fix button.`, hash);
  }
});

const after = await step('Audit the vault again', () => audit('AFTER THE FIX'));
proof.audits.after = { level: after.verdict.level, label: after.verdict.label, headline: after.verdict.headline };

proof.generatedAt = new Date().toISOString();
if (writeProof) {
  await writeFile(new URL('../docs/assets/proof.json', import.meta.url), `${JSON.stringify(proof, null, 2)}\n`);
  await writeFile(new URL('../TESTNET-PROOF.md', import.meta.url), proofMarkdown(proof));
  say('\nWrote docs/assets/proof.json and TESTNET-PROOF.md');
}

say(`\nResult: before = ${before.verdict.label}, after = ${after.verdict.label}`);
if (before.verdict.level !== 'high' || after.verdict.level !== 'low') {
  say('Warning: the verdicts were not the expected HIGH RISK then NOTHING FLAGGED. Send a screenshot of this screen.');
  process.exit(1);
}
say('Every transaction above can be opened in the explorer link printed under it.');
say('TESTNET-PROOF.md has the full table.');
