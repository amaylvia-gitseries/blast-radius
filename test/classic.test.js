import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeAccount, analyzeClassic, spendableNative } from '../src/classic.js';
import * as fx from './fixtures.js';

const codes = (analysis) => analysis.warnings.map((w) => w.code);
const run = (raw) => analyzeClassic(normalizeAccount(raw));

test('plain account: only the master key, no warnings', () => {
  const result = run(fx.horizonPlain);
  assert.equal(result.controllers.length, 1);
  assert.equal(result.controllers[0].role, 'master');
  assert.equal(result.controllers[0].movesFundsAlone, true);
  assert.equal(result.minSignersToMove, 1);
  assert.deepEqual(result.warnings, []);
});

test('co-signed vault: agent below threshold cannot move funds alone', () => {
  const result = run(fx.horizonCoSigned);
  const agent = result.controllers.find((c) => c.key === fx.AGENT);
  assert.equal(agent.movesFundsAlone, false);
  assert.equal(agent.administersAlone, false);
  assert.equal(result.needToMove, 2);
  assert.deepEqual(codes(result), []);
});

test('agent whose weight meets the medium threshold can pay alone', () => {
  const result = run(fx.horizonAgentCanPay);
  const agent = result.controllers.find((c) => c.key === fx.AGENT);
  assert.equal(agent.movesFundsAlone, true);
  assert.equal(agent.administersAlone, false);
  assert.deepEqual(codes(result), ['signer-can-move-funds-alone']);
  assert.equal(result.warnings[0].severity, 'high');
});

test('agent that can also change signers is a takeover risk', () => {
  const result = run(fx.horizonAgentTakeover);
  assert.deepEqual(codes(result), ['signer-can-take-over']);
  assert.equal(result.warnings[0].severity, 'critical');
});

test('master key disabled is reported as information, not an alarm', () => {
  const result = run(fx.horizonMasterDisabled);
  assert.ok(codes(result).includes('master-disabled'));
  assert.ok(codes(result).includes('signer-can-take-over'));
});

test('unreachable threshold means funds are locked', () => {
  const result = run(fx.horizonLocked);
  assert.equal(result.fundsLocked, true);
  assert.equal(result.minSignersToMove, null);
  assert.deepEqual(codes(result), ['funds-locked']);
  assert.equal(result.warnings[0].severity, 'critical');
});

test('hash(x) signer that can act alone is critical', () => {
  const result = run(fx.horizonHashSigner);
  const warning = result.warnings.find((w) => w.code === 'hash-signer');
  assert.ok(warning);
  assert.equal(warning.severity, 'critical');
});

test('clawback and frozen trustlines are flagged', () => {
  const result = run(fx.horizonTokens);
  assert.ok(codes(result).includes('clawback-enabled'));
  assert.ok(codes(result).includes('trustline-frozen'));
});

test('ledger-entry shape: master weight comes from the thresholds bytes', () => {
  const account = normalizeAccount(fx.ledgerEntryCoSigned);
  assert.equal(account.masterWeight, 2);
  assert.deepEqual(account.thresholds, { low: 2, med: 2, high: 2 });
  assert.equal(account.signers.length, 1);
  assert.equal(account.signers[0].key, fx.AGENT);

  // The key point from Stellar's docs: judging only from `signers` would name
  // the agent and miss the master key that can drain the account.
  const result = analyzeClassic(account);
  const master = result.controllers.find((c) => c.role === 'master');
  assert.equal(master.movesFundsAlone, true);
  const agent = result.controllers.find((c) => c.key === fx.AGENT);
  assert.equal(agent.movesFundsAlone, false);
});

test('ledger-entry shape: empty signers after revoking is still owner-controlled', () => {
  const result = run(fx.ledgerEntryRevoked);
  assert.equal(result.controllers.length, 1);
  assert.equal(result.controllers[0].movesFundsAlone, true);
  assert.deepEqual(result.warnings, []);
});

test('Horizon and ledger-entry shapes of the same account agree', () => {
  const fromHorizon = run(fx.horizonCoSigned);
  const fromLedger = run(fx.ledgerEntryCoSigned);
  const summary = (r) => r.controllers
    .map((c) => `${c.key}:${c.weight}:${c.movesFundsAlone}`)
    .sort();
  assert.deepEqual(summary(fromHorizon), summary(fromLedger));
  assert.equal(fromHorizon.needToMove, fromLedger.needToMove);
});

test('spendable XLM subtracts the reserve for subentries', () => {
  const account = normalizeAccount(fx.horizonTokens); // 2 subentries, 50 XLM
  // reserve = (2 + 2) * 0.5 = 2 XLM -> 48 XLM spendable
  assert.equal(spendableNative(account), 480_000_000n);
});

test('bad thresholds input fails clearly', () => {
  assert.throws(() => normalizeAccount({ account_id: fx.OWNER, thresholds: 'zz' }), /Cannot read thresholds/);
  assert.throws(() => normalizeAccount({ account_id: fx.OWNER }), /no thresholds/);
  assert.throws(() => normalizeAccount({}), /no account_id/);
});
