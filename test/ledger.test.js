import test from 'node:test';
import assert from 'node:assert/strict';
import { fetchAccount, fetchTrustline, NotFoundError } from '../src/ledger.js';
import { normalizeAccount, analyzeClassic } from '../src/classic.js';
import { OWNER, AGENT, ISSUER } from './fixtures.js';
import { accountData, accountKey, fakeLedgerServer, trustlineData, trustlineKey } from './helpers.js';

test('fetchAccount reads signers, thresholds, balance and reserves from XDR', async () => {
  const server = fakeLedgerServer([
    [accountKey(OWNER), accountData({
      id: OWNER,
      balance: '500000000',
      thresholds: [2, 2, 2, 2],
      signers: [{ key: AGENT, weight: 1 }],
      numSubEntries: 1,
      selling: 10_000_000,
      sponsoring: 3,
      sponsored: 1,
    })],
  ]);
  const raw = await fetchAccount(server, OWNER);
  assert.equal(raw.account_id, OWNER);
  assert.equal(raw.balance, '500000000');
  assert.equal(raw.thresholds, '02020202');
  assert.deepEqual(raw.signers, [{ key: AGENT, weight: 1 }]);
  assert.equal(raw.num_sub_entries, 1);
  assert.equal(raw.selling_liabilities, '10000000');
  assert.equal(raw.num_sponsoring, 3);
  assert.equal(raw.num_sponsored, 1);
  assert.equal(raw.latest_ledger, 1000);
});

test('loaded account flows through the analysis: master key counted, agent below threshold', async () => {
  const server = fakeLedgerServer([
    [accountKey(OWNER), accountData({
      id: OWNER, balance: '500000000', thresholds: [2, 2, 2, 2], signers: [{ key: AGENT, weight: 1 }],
    })],
  ]);
  const result = analyzeClassic(normalizeAccount(await fetchAccount(server, OWNER)));
  const master = result.controllers.find((c) => c.role === 'master');
  const agent = result.controllers.find((c) => c.key === AGENT);
  assert.equal(master.movesFundsAlone, true);
  assert.equal(agent.movesFundsAlone, false);
  assert.deepEqual(result.warnings, []);
});

test('plain account with no extension fields loads', async () => {
  const server = fakeLedgerServer([
    [accountKey(OWNER), accountData({ id: OWNER, balance: '100', thresholds: [1, 0, 0, 0] })],
  ]);
  const raw = await fetchAccount(server, OWNER);
  assert.equal(raw.selling_liabilities, '0');
  assert.equal(raw.num_sponsoring, 0);
  assert.deepEqual(raw.signers, []);
});

test('missing account is NotFoundError, not a generic failure', async () => {
  await assert.rejects(fetchAccount(fakeLedgerServer([]), OWNER), NotFoundError);
});

test('a network failure is NOT reported as a missing account', async () => {
  const broken = { getLedgerEntries: async () => { throw new Error('connect ECONNREFUSED'); } };
  await assert.rejects(fetchAccount(broken, OWNER), (error) => {
    assert.ok(!(error instanceof NotFoundError));
    assert.match(error.message, /ECONNREFUSED/);
    return true;
  });
});

test('invalid address is rejected before any request', async () => {
  const server = fakeLedgerServer([]);
  await assert.rejects(fetchAccount(server, 'not-an-address'), /not a valid account address/);
  assert.equal(server.calls.length, 0);
});

test('fetchTrustline reads balance and flags', async () => {
  const server = fakeLedgerServer([
    [trustlineKey(OWNER, 'USDC', ISSUER), trustlineData({
      id: OWNER, code: 'USDC', issuer: ISSUER, balance: '2505000000', flags: 1 | 4,
    })],
  ]);
  const line = await fetchTrustline(server, OWNER, `USDC:${ISSUER}`);
  assert.deepEqual(line, {
    code: 'USDC', issuer: ISSUER, balance: '2505000000', authorized: true, clawback: true,
  });
});

test('fetchTrustline: unauthorized flag and missing trustline', async () => {
  const server = fakeLedgerServer([
    [trustlineKey(OWNER, 'FRZN', ISSUER), trustlineData({
      id: OWNER, code: 'FRZN', issuer: ISSUER, balance: '100000000', flags: 0,
    })],
  ]);
  const frozen = await fetchTrustline(server, OWNER, `FRZN:${ISSUER}`);
  assert.equal(frozen.authorized, false);
  assert.equal(frozen.clawback, false);
  assert.equal(await fetchTrustline(server, OWNER, `NONE:${ISSUER}`), null);
  await assert.rejects(fetchTrustline(server, OWNER, 'USDC'), /CODE:ISSUER/);
});

test('trustlines from RPC feed the clawback and frozen warnings', async () => {
  const server = fakeLedgerServer([
    [accountKey(OWNER), accountData({ id: OWNER, balance: '500000000', thresholds: [1, 0, 0, 0], numSubEntries: 2 })],
    [trustlineKey(OWNER, 'USDC', ISSUER), trustlineData({
      id: OWNER, code: 'USDC', issuer: ISSUER, balance: '2505000000', flags: 1 | 4,
    })],
    [trustlineKey(OWNER, 'FRZN', ISSUER), trustlineData({
      id: OWNER, code: 'FRZN', issuer: ISSUER, balance: '100000000', flags: 0,
    })],
  ]);
  const raw = await fetchAccount(server, OWNER);
  raw.trustlines = [
    await fetchTrustline(server, OWNER, `USDC:${ISSUER}`),
    await fetchTrustline(server, OWNER, `FRZN:${ISSUER}`),
  ];
  const result = analyzeClassic(normalizeAccount(raw));
  const codes = result.warnings.map((w) => w.code).sort();
  assert.deepEqual(codes, ['clawback-enabled', 'trustline-frozen']);
});
