import test from 'node:test';
import assert from 'node:assert/strict';
import { runAudit } from '../src/audit.js';
import { renderText } from '../src/report.js';
import { AGENT, OWNER } from './fixtures.js';
import { accountData, accountKey, fakeCall, fakeLedgerServer } from './helpers.js';

const PASSPHRASE = 'Test SDF Network ; September 2015';

const audit = (signers, thresholds, extra = {}) => runAudit({
  server: fakeLedgerServer([
    [accountKey(OWNER), accountData({ id: OWNER, balance: '1000000000', thresholds, signers })],
  ]),
  networkName: 'testnet',
  passphrase: PASSPHRASE,
  account: OWNER,
  ...extra,
});

test('a signer that can pay alone gets a signature row with the spendable amount', async () => {
  const report = await audit([{ key: AGENT, weight: 1 }], [2, 1, 1, 2]);
  assert.equal(report.worstCase.length, 1);
  const row = report.worstCase[0];
  assert.equal(row.key, AGENT);
  assert.equal(row.mechanism, 'signature');
  assert.equal(row.severity, 'high');
  assert.match(row.amount, /XLM/);
  assert.equal(row.until, 'until the signer is removed');
});

test('a signer that can take over is critical and says so', async () => {
  const report = await audit([{ key: AGENT, weight: 3 }], [1, 1, 2, 3]);
  assert.equal(report.worstCase[0].severity, 'critical');
  assert.match(report.worstCase[0].label, /change signers/);
});

test('an allowance adds a row with its amount and expiry', async () => {
  const report = await audit([], [1, 1, 1, 1], {
    tokens: ['native'],
    spenders: [AGENT],
    call: fakeCall({ allowance: 50_000_000n, balance: 1_000_000_000n, decimals: 7, symbol: 'XLM' }),
  });
  const row = report.worstCase.find((r) => r.mechanism === 'allowance');
  assert.equal(row.key, AGENT);
  assert.equal(row.amount, '5 XLM');
  assert.equal(row.until, 'expiry not read');
});

test('co-signed vaults, trusted signers and disabled signers have no worst-case rows', async () => {
  assert.deepEqual((await audit([{ key: AGENT, weight: 1 }], [2, 2, 2, 2])).worstCase, []);
  assert.deepEqual((await audit([{ key: AGENT, weight: 2 }], [1, 2, 2, 3], { trusted: [AGENT] })).worstCase, []);
  assert.deepEqual((await audit([{ key: AGENT, weight: 0 }], [1, 1, 1, 1])).worstCase, []);
});

test('the text report prints the worst case and warns that rows can overlap', async () => {
  const text = renderText(await audit([{ key: AGENT, weight: 1 }], [2, 1, 1, 2]));
  assert.match(text, /Worst case if a key or spender below leaks/);
  assert.match(text, /signs alone: up to .* XLM, until the signer is removed/);
  assert.match(text, /can overlap/);
});
