import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeClassic, normalizeAccount } from '../src/classic.js';
import { analyzeAllowance } from '../src/allowance.js';
import { buildReport, describeExpiry, renderJson, renderText } from '../src/report.js';
import * as fx from './fixtures.js';

const classicOf = (raw, options) => analyzeClassic(normalizeAccount(raw), options);

const allowance = (overrides) => analyzeAllowance({
  token: 'native', tokenId: 'CTOKEN', owner: fx.OWNER, spender: fx.AGENT,
  allowance: 0n, balance: 1_000_000_000n, decimals: 7, symbol: 'XLM', expiry: null, errors: [],
  ...overrides,
});

test('plain account: nothing flagged, and it says allowances were not checked', () => {
  const report = buildReport({ network: 'testnet', classic: classicOf(fx.horizonPlain) });
  assert.equal(report.verdict.level, 'low');
  assert.equal(report.verdict.label, 'NOTHING FLAGGED');
  assert.match(report.verdict.headline, /Only your own key can move funds\./);
  assert.match(report.verdict.headline, /Token allowances were not checked/);
});

test('zero allowances: states exactly what was checked and what was not', () => {
  const report = buildReport({
    network: 'testnet',
    classic: classicOf(fx.horizonPlain),
    allowances: [allowance({}), allowance({ spender: fx.OWNER })],
    allowancesChecked: true,
  });
  assert.equal(report.verdict.level, 'low');
  assert.match(report.verdict.headline, /None of the 2 token and spender pair\(s\) you asked about/);
  assert.match(report.verdict.headline, /Spenders you did not list were not checked/);
  assert.ok(report.notes.some((n) => /Only the token and spender pairs you listed/.test(n)));
});

test('an unreadable allowance never reads as all clear', () => {
  const report = buildReport({
    network: 'testnet',
    classic: classicOf(fx.horizonPlain),
    allowances: [allowance({ allowance: null })],
    allowancesChecked: true,
  });
  assert.equal(report.verdict.level, 'low');
  assert.match(report.verdict.headline, /1 of 1 allowance check\(s\) could not be read/);
  assert.doesNotMatch(report.verdict.headline, /None of the/);
});

test('an open allowance raises the verdict and names the spender and amount', () => {
  const report = buildReport({
    network: 'testnet',
    classic: classicOf(fx.horizonPlain),
    allowances: [allowance({ allowance: 2n ** 127n - 1n })],
    allowancesChecked: true,
  });
  assert.equal(report.verdict.level, 'high');
  assert.match(report.verdict.headline, /GA5ZSE…KZVN can pull up to 100 XLM/);
  assert.equal(report.allowances[0].fix, 'Revoke it by calling approve on the token as the owner, with amount 0 and expiration ledger 0.');
});

test('the worst finding sets the verdict', () => {
  const report = buildReport({
    network: 'testnet',
    classic: classicOf(fx.horizonAgentTakeover),
    allowances: [allowance({ allowance: 10n })],
    allowancesChecked: true,
  });
  assert.equal(report.verdict.level, 'critical');
  assert.equal(report.verdict.label, 'CRITICAL');
});

test('a trusted signer is information, not a risk', () => {
  const classic = classicOf(fx.horizonAgentTakeover, { trusted: [fx.AGENT] });
  const report = buildReport({ network: 'testnet', classic });
  assert.equal(report.verdict.level, 'low');
  assert.match(report.verdict.headline, /signers you marked as trusted/);
  assert.match(renderText(report), /\(trusted\)/);
  assert.equal(classic.warnings[0].code, 'trusted-signer');
});

test('trusting a key does not hide other signers', () => {
  const classic = classicOf(fx.horizonAgentTakeover, { trusted: [fx.ISSUER] });
  assert.equal(buildReport({ network: 'testnet', classic }).verdict.level, 'critical');
});

test('text output includes fixes, exposure and the revoke hint', () => {
  const report = buildReport({
    network: 'testnet',
    classic: classicOf(fx.horizonAgentCanPay),
    allowances: [allowance({ allowance: 50_000_000n, expiry: { liveUntilLedger: 1000 + 17_280 * 3, latestLedger: 1000 } })],
    allowancesChecked: true,
  });
  const text = renderText(report);
  assert.match(text, /HIGH RISK/);
  assert.match(text, /Fix: Remove it with a set-options operation/);
  assert.match(text, /can pull 5 XLM/);
  assert.match(text, /expires in about 3 days/);
  assert.match(text, /with amount 0 and expiration ledger 0\./);
  assert.match(text, /XLM: 100 \(spendable 98\.5\)/);
});

test('JSON output carries BigInt amounts as strings', () => {
  const report = buildReport({
    network: 'testnet',
    classic: classicOf(fx.horizonTokens),
    allowances: [allowance({ allowance: 50_000_000n })],
    allowancesChecked: true,
  });
  const parsed = JSON.parse(renderJson(report));
  assert.equal(parsed.allowances[0].allowance, '50000000');
  assert.equal(parsed.allowances[0].exposureDisplay, '5');
  assert.equal(parsed.classic.exposed.find((e) => e.code === 'USDC').amountDisplay, '250.5');
});

test('describeExpiry covers expired, minutes, hours, days and unknown', () => {
  assert.equal(describeExpiry(null), 'expiry not read');
  assert.equal(describeExpiry({ liveUntilLedger: 900, latestLedger: 1000 }), 'already expired');
  assert.equal(describeExpiry({ liveUntilLedger: 1000, latestLedger: 1000 }), 'already expired');
  assert.equal(describeExpiry({ liveUntilLedger: 1060, latestLedger: 1000 }), 'expires in about 5 min');
  assert.equal(describeExpiry({ liveUntilLedger: 1000 + 1440, latestLedger: 1000 }), 'expires in about 2 h');
  assert.equal(describeExpiry({ liveUntilLedger: 1000 + 17_280 * 3, latestLedger: 1000 }), 'expires in about 3 days');
  assert.equal(describeExpiry({ liveUntilLedger: 1000 + 17_280 * 2, latestLedger: 1000 }), 'expires in about 2 days');
  assert.equal(describeExpiry({ liveUntilLedger: 1000 + 17_280, latestLedger: 1000 }), 'expires in about 24 h');
});
