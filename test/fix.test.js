import test from 'node:test';
import assert from 'node:assert/strict';
import { Keypair, Networks, TransactionBuilder, StrKey, scValToNative } from '@stellar/stellar-sdk';
import { runAudit } from '../src/audit.js';
import { buildFixPlan, removableSigners, revocableAllowances } from '../src/fix.js';
import { AGENT, OWNER } from './fixtures.js';
import { accountData, accountKey, fakeCall, fakeLedgerServer } from './helpers.js';

const PASSPHRASE = Networks.TESTNET;

const audit = (signers, thresholds, extra = {}) => runAudit({
  server: fakeLedgerServer([
    [accountKey(OWNER), accountData({ id: OWNER, balance: '1000000000', thresholds, signers, sequence: '1234' })],
  ]),
  networkName: 'testnet',
  passphrase: PASSPHRASE,
  account: OWNER,
  ...extra,
});

const withAllowance = { tokens: ['native'], spenders: [AGENT], call: fakeCall({ allowance: 50_000_000n, balance: 1_000_000_000n, decimals: 7, symbol: 'XLM' }) };

test('the report carries the account sequence so a fix can be built', async () => {
  const report = await audit([{ key: AGENT, weight: 1 }], [2, 1, 1, 2]);
  assert.equal(report.sequence, '1234');
});

test('only risky, untrusted signers are offered for removal', async () => {
  const risky = await audit([{ key: AGENT, weight: 1 }], [2, 1, 1, 2]);
  assert.deepEqual(removableSigners(risky).map((s) => s.key), [AGENT]);
  const cosigned = await audit([{ key: AGENT, weight: 1 }], [2, 2, 2, 2]);
  assert.deepEqual(removableSigners(cosigned), []);
  const trusted = await audit([{ key: AGENT, weight: 2 }], [1, 2, 2, 3], { trusted: [AGENT] });
  assert.deepEqual(removableSigners(trusted), []);
});

test('signer removal is one unsigned set-options transaction with weight 0', async () => {
  const report = await audit([{ key: AGENT, weight: 1 }], [2, 1, 1, 2]);
  const steps = await buildFixPlan({ report, networkPassphrase: PASSPHRASE });
  assert.equal(steps.length, 1);
  assert.equal(steps[0].requiredWeight, 2);
  const tx = TransactionBuilder.fromXDR(steps[0].xdr, PASSPHRASE);
  assert.equal(tx.source, OWNER);
  assert.equal(tx.sequence, '1235');
  assert.equal(tx.signatures.length, 0);
  assert.equal(tx.operations.length, 1);
  assert.equal(tx.operations[0].type, 'setOptions');
  assert.equal(tx.operations[0].signer.ed25519PublicKey, AGENT);
  assert.equal(tx.operations[0].signer.weight, 0);
});

test('hash signers are removed with their own key type', async () => {
  const hashKey = StrKey.encodeSha256Hash(Buffer.alloc(32, 7));
  const report = await audit([{ key: hashKey, weight: 1 }], [2, 1, 1, 2]);
  const steps = await buildFixPlan({ report, networkPassphrase: PASSPHRASE });
  const tx = TransactionBuilder.fromXDR(steps[0].xdr, PASSPHRASE);
  assert.equal(StrKey.encodeSha256Hash(tx.operations[0].signer.sha256Hash), hashKey);
  assert.equal(tx.operations[0].signer.weight, 0);
});

test('an allowance is revoked with approve(owner, spender, 0, 0) in its own transaction', async () => {
  const report = await audit([], [2, 2, 2, 2], withAllowance);
  assert.equal(revocableAllowances(report).length, 1);
  let prepared = 0;
  const server = { prepareTransaction: async (tx) => { prepared += 1; return tx; } };
  const steps = await buildFixPlan({ report, networkPassphrase: PASSPHRASE, server });
  assert.equal(prepared, 1);
  assert.equal(steps.length, 1);
  const tx = TransactionBuilder.fromXDR(steps[0].xdr, PASSPHRASE);
  assert.equal(tx.operations.length, 1);
  const op = tx.operations[0];
  assert.equal(op.type, 'invokeHostFunction');
  assert.equal(op.func.type, 'hostFunctionTypeInvokeContract');
  const call = op.func.value;
  assert.equal(String(call.functionName), 'approve');
  const args = call.args.map((a) => scValToNative(a));
  assert.equal(args[0], OWNER);
  assert.equal(args[1], AGENT);
  assert.equal(args[2], 0n);
  assert.equal(args[3], 0);
});

test('signers come first and each step uses the next sequence number', async () => {
  const report = await audit([{ key: AGENT, weight: 1 }], [2, 1, 1, 2], withAllowance);
  const server = { prepareTransaction: async (tx) => tx };
  const steps = await buildFixPlan({ report, networkPassphrase: PASSPHRASE, server });
  assert.deepEqual(steps.map((s) => s.id.split('-')[0]), ['remove', 'revoke']);
  const sequences = steps.map((s) => TransactionBuilder.fromXDR(s.xdr, PASSPHRASE).sequence);
  assert.deepEqual(sequences, ['1235', '1236']);
});

test('nothing flagged means no steps', async () => {
  const report = await audit([{ key: AGENT, weight: 1 }], [2, 2, 2, 2]);
  assert.deepEqual(await buildFixPlan({ report, networkPassphrase: PASSPHRASE }), []);
});

test('a saved example has no sequence, so no fix can be built from it', async () => {
  const report = await runAudit({
    networkName: 'from file', passphrase: PASSPHRASE,
    raw: { account_id: OWNER, thresholds: '02010102', signers: [{ key: Keypair.random().publicKey(), weight: 1 }], balance: '1000000000' },
  });
  await assert.rejects(buildFixPlan({ report, networkPassphrase: PASSPHRASE }), /live account/);
});
