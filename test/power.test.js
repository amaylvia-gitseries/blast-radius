import test from 'node:test';
import assert from 'node:assert/strict';
import { LEVELS, powerLevels, powerSummary } from '../src/power.js';
import { runAudit } from '../src/audit.js';
import { AGENT, OWNER } from './fixtures.js';
import { accountData, accountKey, fakeCall, fakeLedgerServer } from './helpers.js';

const audit = (signers, thresholds, extra = {}) => runAudit({
  server: fakeLedgerServer([
    [accountKey(OWNER), accountData({ id: OWNER, balance: '1000000000', thresholds, signers })],
  ]),
  networkName: 'testnet',
  passphrase: 'Test SDF Network ; September 2015',
  account: OWNER,
  ...extra,
});

const member = (levels, key) => levels.flatMap((l, i) => l.members.map((m) => ({ ...m, at: i }))).find((m) => m.key === key);

test('there are always four levels, strongest first, each with a plain title', () => {
  assert.deepEqual(LEVELS.map((l) => l.id), ['takeover', 'moves', 'joint', 'pull']);
  for (const level of LEVELS) {
    assert.ok(level.title.length > 10 && level.note.endsWith('.'));
  }
});

test('an agent that can take over is in the first level, and the owner key is named as the owner', async () => {
  const levels = powerLevels(await audit([{ key: AGENT, weight: 3 }], [1, 1, 2, 3]));
  const agent = member(levels, AGENT);
  assert.equal(agent.at, 0);
  assert.equal(agent.tone, 'critical');
  assert.equal(agent.who, 'Extra signer');
  const owner = member(levels, OWNER);
  assert.equal(owner.who, 'Master key (the owner)');
  assert.equal(owner.tone, 'owner');
});

test('an agent that can pay alone is in the second level', async () => {
  const levels = powerLevels(await audit([{ key: AGENT, weight: 1 }], [1, 1, 1, 2]));
  const agent = member(levels, AGENT);
  assert.equal(agent.at, 1);
  assert.equal(agent.tone, 'high');
  assert.equal(agent.detail, 'weight 1');
});

test('a co-signer that needs help is in the third level and is quiet', async () => {
  const levels = powerLevels(await audit([{ key: AGENT, weight: 1 }], [2, 2, 2, 2]));
  const agent = member(levels, AGENT);
  assert.equal(agent.at, 2);
  assert.equal(agent.tone, 'quiet');
});

test('a trusted signer keeps its level but is labelled as yours', async () => {
  const levels = powerLevels(await audit([{ key: AGENT, weight: 2 }], [1, 2, 2, 3], { trusted: [AGENT] }));
  const agent = member(levels, AGENT);
  assert.equal(agent.at, 1);
  assert.equal(agent.tone, 'trusted');
  assert.equal(agent.who, 'Extra signer, marked as yours');
});

test('disabled signers and empty allowances are left out', async () => {
  const levels = powerLevels(await audit([{ key: AGENT, weight: 0 }], [1, 1, 1, 1]));
  assert.equal(member(levels, AGENT), undefined);
  assert.equal(levels[3].members.length, 0);
});

test('an open allowance puts the spender in the last level with its amount and expiry', async () => {
  const report = await audit([], [1, 1, 1, 1], {
    tokens: ['native'],
    spenders: [AGENT],
    call: fakeCall({ allowance: 50_000_000n, balance: 1_000_000_000n, decimals: 7, symbol: 'XLM' }),
  });
  const spender = member(powerLevels(report), AGENT);
  assert.equal(spender.at, 3);
  assert.equal(spender.who, 'Spender');
  assert.match(spender.detail, /^up to 5 XLM/);
});

test('the summary says in one sentence what is at stake', async () => {
  const clean = powerSummary(powerLevels(await audit([], [1, 1, 1, 1])));
  assert.equal(clean, 'Nobody besides the master key can take over this account or move its money alone.');

  const takeover = powerSummary(powerLevels(await audit([{ key: AGENT, weight: 3 }], [1, 1, 2, 3])));
  assert.equal(takeover, '1 signer besides the master key can take over this account.');

  const both = powerSummary(powerLevels(await audit([{ key: AGENT, weight: 1 }], [1, 1, 1, 2], {
    tokens: ['native'],
    spenders: [AGENT],
    call: fakeCall({ allowance: 5n, balance: 10n, decimals: 7, symbol: 'XLM' }),
  })));
  assert.equal(both, '1 signer besides the master key can move its money alone. 1 spender can pull tokens without signing.');
});

test('a trusted signer does not count as a risk in the summary', async () => {
  const levels = powerLevels(await audit([{ key: AGENT, weight: 2 }], [1, 2, 2, 3], { trusted: [AGENT] }));
  assert.equal(powerSummary(levels), 'Nobody besides the master key can take over this account or move its money alone.');
});
