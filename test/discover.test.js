import test from 'node:test';
import assert from 'node:assert/strict';
import { Address, Contract, Networks, StrKey, nativeToScVal, xdr } from '@stellar/stellar-sdk';
import { tokenContractId } from '../src/allowance.js';
import { runAudit } from '../src/audit.js';
import {
  approveFilters, discoverApprovals, latestApprovals, parseApprovalEvent,
} from '../src/discover.js';
import { renderText } from '../src/report.js';
import { OWNER, AGENT } from './fixtures.js';
import {
  accountData, accountKey, fakeCall, fakeLedgerServer, i128,
} from './helpers.js';

const PASS = Networks.TESTNET;
const contractId = (fill) => StrKey.encodeContract(new Uint8Array(32).fill(fill));
const TOKEN = contractId(7);
const OTHER_SPENDER = contractId(9);
const NATIVE = tokenContractId('native', PASS);

const sym = (name) => xdr.ScVal.scvSymbol(name);
const addr = (a) => new Address(a).toScVal();

/** An RPC event as the SDK hands it back. Data is [amount, live_until_ledger]. */
function approval({
  token = TOKEN, owner = OWNER, spender = AGENT, amount = 50_000_000n, until = 17_000,
  ledger = 100, id = null, asset = null, name = 'approve', data = null,
}) {
  const topic = [sym(name), addr(owner), addr(spender)];
  if (asset) topic.push(nativeToScVal(asset, { type: 'string' }));
  return {
    id: id ?? `${String(ledger).padStart(10, '0')}-0000000001`,
    type: 'contract',
    ledger,
    ledgerClosedAt: '2026-12-27T07:20:00Z',
    txHash: 'ab'.repeat(32),
    contractId: new Contract(token),
    topic,
    value: data ?? xdr.ScVal.scvVec([i128(amount), nativeToScVal(until, { type: 'u32' })]),
  };
}

/** Serves getHealth and getEvents; events come back `pageSize` at a time via cursors. */
function fakeEventServer(events, { oldest = 1_000, latest = 18_000, pageSize = 2 } = {}) {
  const server = {
    requests: [],
    async getHealth() {
      return { status: 'healthy', latestLedger: latest, oldestLedger: oldest, ledgerRetentionWindow: 17_280 };
    },
    async getEvents(request) {
      this.requests.push(request);
      const from = request.cursor ? Number(request.cursor) : 0;
      const batch = events.slice(from, from + pageSize);
      return { events: batch, cursor: String(from + batch.length), latestLedger: latest, oldestLedger: oldest };
    },
  };
  return server;
}

test('approveFilters asks for both the 3-topic and the 4-topic approve shapes, for this owner only', () => {
  const [sep41, sac] = approveFilters(OWNER);
  assert.equal(sep41.type, 'contract');
  assert.equal(sep41.topics[0].length, 3);
  assert.equal(sac.topics[0].length, 4);
  for (const filter of [sep41, sac]) {
    assert.equal(filter.topics[0][0], sym('approve').toXDR('base64'));
    assert.equal(filter.topics[0][1], addr(OWNER).toXDR('base64'));
    assert.equal(filter.topics[0].at(-1), '*');
  }
});

test('parseApprovalEvent reads token, spender, amount and expiry', () => {
  const parsed = parseApprovalEvent(approval({ amount: 123n, until: 555, ledger: 42 }), OWNER);
  assert.equal(parsed.tokenId, TOKEN);
  assert.equal(parsed.spender, AGENT);
  assert.equal(parsed.amount, 123n);
  assert.equal(parsed.liveUntilLedger, 555);
  assert.equal(parsed.ledger, 42);
  assert.equal(parsed.asset, null);
  assert.equal(parsed.txHash, 'ab'.repeat(32));
});

test('a Stellar Asset Contract event carries the asset name as a fourth topic', () => {
  const parsed = parseApprovalEvent(approval({ token: NATIVE, asset: 'native' }), OWNER);
  assert.equal(parsed.asset, 'native');
  assert.equal(parsed.tokenId, NATIVE);
});

test('approval data may also be a map with named fields', () => {
  const data = nativeToScVal({ amount: 9n, live_until_ledger: 321 });
  const parsed = parseApprovalEvent(approval({ data }), OWNER);
  assert.equal(parsed.amount, 9n);
  assert.equal(parsed.liveUntilLedger, 321);
});

test('events by someone else, other event names and odd shapes are ignored', () => {
  assert.equal(parseApprovalEvent(approval({ owner: AGENT }), OWNER), null);
  assert.equal(parseApprovalEvent(approval({ name: 'transfer' }), OWNER), null);
  assert.equal(parseApprovalEvent({ ...approval({}), topic: [sym('approve')] }, OWNER), null);
  assert.equal(parseApprovalEvent({ ...approval({}), contractId: undefined }, OWNER), null);
  assert.equal(parseApprovalEvent({ ...approval({}), value: xdr.ScVal.scvVoid() }, OWNER).amount, null);
});

test('only the latest approval for each token and spender is kept, newest first', () => {
  const events = [
    approval({ ledger: 100, amount: 1n }),
    approval({ ledger: 300, amount: 3n }),
    approval({ ledger: 200, amount: 2n }),
    approval({ ledger: 150, spender: OTHER_SPENDER, amount: 7n }),
    approval({ ledger: 400, owner: AGENT, amount: 99n }),
  ];
  const latest = latestApprovals(events, OWNER);
  assert.equal(latest.length, 2);
  assert.deepEqual(latest.map((a) => [a.spender, a.amount]), [[AGENT, 3n], [OTHER_SPENDER, 7n]]);
});

test('two approvals in one ledger: the later event wins', () => {
  const latest = latestApprovals([
    approval({ ledger: 100, id: '0000000100-0000000002', amount: 2n }),
    approval({ ledger: 100, id: '0000000100-0000000001', amount: 1n }),
  ], OWNER);
  assert.equal(latest[0].amount, 2n);
});

test('discoverApprovals starts just after the oldest retained ledger and reports the window', async () => {
  const server = fakeEventServer([approval({})], { oldest: 1_000, latest: 18_000 });
  const result = await discoverApprovals({ server, owner: OWNER });
  assert.equal(result.ok, true);
  assert.equal(server.requests[0].startLedger, 1_020);
  assert.equal(result.window.oldestLedger, 1_000);
  assert.equal(result.window.latestLedger, 18_000);
  assert.equal(result.window.approxHours, 24); // 16,980 ledgers x 5 s
  assert.equal(result.found.length, 1);
});

test('discoverApprovals follows the cursor until a page is empty', async () => {
  const events = [1, 2, 3, 4, 5].map((n) => approval({ ledger: 100 + n, spender: contractId(20 + n) }));
  const server = fakeEventServer(events, { pageSize: 2 });
  const result = await discoverApprovals({ server, owner: OWNER, pageSize: 2 });
  assert.equal(result.found.length, 5);
  assert.equal(result.truncated, false);
  assert.ok(server.requests[0].startLedger);
  assert.equal(server.requests[1].startLedger, undefined);
  assert.equal(server.requests[1].cursor, '2');
});

test('hitting the page limit is reported as truncated', async () => {
  const events = [1, 2, 3, 4, 5, 6].map((n) => approval({ ledger: 100 + n, spender: contractId(20 + n) }));
  const server = fakeEventServer(events, { pageSize: 2 });
  const result = await discoverApprovals({ server, owner: OWNER, pageSize: 2, maxPages: 2 });
  assert.equal(result.truncated, true);
  assert.equal(result.found.length, 4);
});

test('a failing server gives { ok: false } instead of throwing', async () => {
  const broken = { getHealth: async () => { throw new Error('connection refused'); } };
  const result = await discoverApprovals({ server: broken, owner: OWNER });
  assert.equal(result.ok, false);
  assert.match(result.error, /connection refused/);
  assert.deepEqual(result.found, []);

  const rejects = { getHealth: async () => ({ latestLedger: 5, oldestLedger: 1 }), getEvents: async () => { throw new Error('startLedger must be within range'); } };
  assert.match((await discoverApprovals({ server: rejects, owner: OWNER })).error, /within range/);
  const noHealth = { getHealth: async () => ({}) };
  assert.equal((await discoverApprovals({ server: noHealth, owner: OWNER })).ok, false);
});

// ---- inside the whole audit ----

function auditServer(events, extra = {}) {
  const ledger = fakeLedgerServer([
    [accountKey(OWNER), accountData({ id: OWNER, balance: '500000000', thresholds: [1, 1, 1, 1] })],
  ], 18_000);
  return Object.assign(ledger, fakeEventServer(events, { pageSize: 50 }), extra, { calls: [] });
}

const TABLE = {
  allowance: 50_000_000n, balance: 400_000_000n, decimals: 7, symbol: 'TKN',
};

const audit = (server, extra = {}) => runAudit({
  server, call: fakeCall(TABLE), networkName: 'testnet', passphrase: PASS, account: OWNER, discover: true, ...extra,
});

test('a spender nobody listed is found, checked and marked as found by the scan', async () => {
  const report = await audit(auditServer([approval({ ledger: 17_900, until: 40_000 })]));
  assert.equal(report.allowances.length, 1);
  const [row] = report.allowances;
  assert.equal(row.source, 'scan');
  assert.equal(row.spender, AGENT);
  assert.equal(row.status, 'partial');
  assert.equal(row.lastApproval.ledger, 17_900);
  // A custom token has no readable storage layout: the expiry comes from the event, and says so.
  assert.equal(row.expiry.liveUntilLedger, 40_000);
  assert.equal(row.expiry.source, 'approval event');
  assert.equal(report.discovery.ran, true);
  assert.equal(report.discovery.newSpenders, 1);
  assert.equal(report.verdict.level, 'medium');
  assert.match(renderText(report), /found by scan/);
  assert.ok(report.notes.some((n) => /Looked for approvals made by this account/.test(n)));
  assert.ok(!report.notes.some((n) => /expiry could not be read/.test(n)));
});

test('a native approval is read as "native" and its missing storage entry does not hide the event expiry', async () => {
  const report = await audit(auditServer([approval({ token: NATIVE, asset: 'native', until: 30_000 })]));
  const [row] = report.allowances;
  assert.equal(row.token, 'native');
  assert.equal(row.expiry.liveUntilLedger, 30_000);
  assert.deepEqual(row.errors, []);
});

test('a pair that was both listed and found appears once', async () => {
  const report = await audit(auditServer([approval({ token: NATIVE, asset: 'native' })]), {
    tokens: ['native'], spenders: [AGENT],
  });
  assert.equal(report.allowances.length, 1);
  assert.equal(report.allowances[0].source, 'both');
  assert.equal(report.discovery.newSpenders, 0);
});

test('listed pairs come first and the scan adds the rest', async () => {
  const report = await audit(auditServer([approval({ spender: OTHER_SPENDER })]), {
    tokens: ['native'], spenders: [AGENT],
  });
  assert.deepEqual(report.allowances.map((a) => [a.spender, a.source]), [[AGENT, 'listed'], [OTHER_SPENDER, 'scan']]);
});

test('an approval that was since used up or revoked shows as no allowance', async () => {
  const report = await audit(auditServer([approval({})]), {
    call: fakeCall({ ...TABLE, allowance: 0n }),
  });
  assert.equal(report.allowances[0].status, 'none');
  assert.equal(report.verdict.level, 'low');
  assert.match(report.verdict.headline, /None of the 1 token and spender pair\(s\) checked has an open allowance/);
  assert.match(report.verdict.headline, /were not searched/);
});

test('no approvals found: the verdict says how far back it looked', async () => {
  const report = await audit(auditServer([]));
  assert.equal(report.allowances.length, 0);
  assert.equal(report.verdict.level, 'low');
  assert.match(report.verdict.headline, /No approvals made by this account were found in the last 24 hours/);
  assert.match(report.verdict.headline, /Older approvals were not searched/);
});

test('a failed scan never fails the audit and is reported plainly', async () => {
  const server = auditServer([], { getHealth: async () => { throw new Error('rate limited'); } });
  const report = await audit(server);
  assert.equal(report.discovery.ok, false);
  assert.match(report.notes.join(' '), /scan for spenders you did not list failed \(rate limited\)/);
  assert.match(report.verdict.headline, /Token allowances were not checked/);
  const listed = await audit(server, { tokens: ['native'], spenders: [AGENT] });
  assert.equal(listed.allowances.length, 1);
  assert.match(listed.notes.join(' '), /Only the pairs you listed were checked/);
});

test('discovery is off unless asked for, and never runs on a saved file', async () => {
  const server = auditServer([approval({})]);
  const off = await audit(server, { discover: false });
  assert.equal(off.discovery.ran, false);
  assert.equal(server.requests.length, 0);
  assert.equal(off.allowances.length, 0);
});

test('only a limited number of found pairs are read, and the report says so', async () => {
  const events = Array.from({ length: 30 }, (_, n) => approval({ ledger: 100 + n, spender: contractId(40 + n) }));
  const report = await audit(auditServer(events));
  assert.equal(report.allowances.length, 25);
  assert.equal(report.discovery.notRead, 5);
  assert.ok(report.notes.some((n) => /stopped early/.test(n)));
});
