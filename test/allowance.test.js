import test from 'node:test';
import assert from 'node:assert/strict';
import { Address, Networks, nativeToScVal, xdr } from '@stellar/stellar-sdk';
import {
  allowanceLedgerKey,
  analyzeAllowance,
  isStellarAssetContract,
  makeSimulatingCaller,
  readAllowanceExpiry,
  readTokenAllowance,
  tokenContractId,
} from '../src/allowance.js';
import { OWNER, AGENT, ISSUER } from './fixtures.js';
import { fakeCall, fakeLedgerServer, i128 } from './helpers.js';

const PASS = Networks.TESTNET;
const UNLIMITED = 2n ** 127n - 1n;

const read = (table, extra = {}) => readTokenAllowance({
  call: fakeCall(table), networkPassphrase: PASS, token: 'native', owner: OWNER, spender: AGENT, ...extra,
});

test('tokenContractId: native, classic asset and contract id', () => {
  const native = tokenContractId('native', PASS);
  assert.match(native, /^C[A-Z2-7]{55}$/);
  assert.equal(tokenContractId('native', PASS), native); // deterministic
  assert.notEqual(tokenContractId('native', Networks.PUBLIC), native); // depends on network
  const usdc = tokenContractId(`USDC:${ISSUER}`, PASS);
  assert.match(usdc, /^C[A-Z2-7]{55}$/);
  assert.equal(tokenContractId(usdc, PASS), usdc);
  assert.throws(() => tokenContractId('usdc', PASS), /Cannot read token/);
  assert.throws(() => tokenContractId('USDC:GBAD', PASS), /Cannot read token/);
});

test('only native and CODE:ISSUER tokens count as Stellar Asset Contracts', () => {
  assert.equal(isStellarAssetContract('native'), true);
  assert.equal(isStellarAssetContract(`USDC:${ISSUER}`), true);
  assert.equal(isStellarAssetContract(tokenContractId('native', PASS)), false);
});

test('partial allowance below the balance', async () => {
  const result = analyzeAllowance(await read({
    allowance: 50_000_000n, balance: 1_000_000_000n, decimals: 7, symbol: 'native',
  }));
  assert.equal(result.status, 'partial');
  assert.equal(result.exposure, 50_000_000n);
  assert.equal(result.severity, 'medium');
});

test('allowance at least the balance can take everything', async () => {
  const result = analyzeAllowance(await read({
    allowance: 2_000_000_000n, balance: 1_000_000_000n, decimals: 7, symbol: 'USDC',
  }));
  assert.equal(result.status, 'covers-balance');
  assert.equal(result.exposure, 1_000_000_000n);
  assert.equal(result.severity, 'high');
});

test('i128 max allowance is reported as unlimited', async () => {
  const result = analyzeAllowance(await read({ allowance: UNLIMITED, balance: 5n, decimals: 7, symbol: 'X' }));
  assert.equal(result.status, 'unlimited');
  assert.equal(result.exposure, 5n);
  assert.equal(result.severity, 'high');
});

test('zero allowance is none; empty balance with allowance is flagged', async () => {
  const none = analyzeAllowance(await read({ allowance: 0n, balance: 10n, decimals: 7, symbol: 'X' }));
  assert.equal(none.status, 'none');
  assert.equal(none.severity, 'info');
  const empty = analyzeAllowance(await read({ allowance: 10n, balance: 0n, decimals: 7, symbol: 'X' }));
  assert.equal(empty.status, 'empty-balance');
  assert.equal(empty.severity, 'medium');
});

test('an unreadable allowance is unknown, never "none"', async () => {
  const result = analyzeAllowance(await read({
    allowance: new Error('contract not found'), balance: 10n, decimals: 7, symbol: 'X',
  }));
  assert.equal(result.status, 'unknown');
  assert.equal(result.exposure, null);
  assert.equal(result.errors[0].method, 'allowance');
});

test('missing balance keeps the full allowance as the exposure', async () => {
  const result = analyzeAllowance(await read({
    allowance: 70n, balance: new Error('no balance'), decimals: 7, symbol: 'X',
  }));
  assert.equal(result.exposure, 70n);
  assert.equal(result.balance, null);
});

test('makeSimulatingCaller builds a valid call and decodes the result', async () => {
  const seen = [];
  const server = {
    async simulateTransaction(tx) {
      seen.push(tx.operations.length);
      return { result: { retval: i128(42) } };
    },
  };
  const call = makeSimulatingCaller(server, PASS);
  const contractId = tokenContractId('native', PASS);
  assert.equal(await call(contractId, 'balance', [new Address(OWNER).toScVal()]), 42n);
  assert.deepEqual(seen, [1]);
});

test('makeSimulatingCaller surfaces simulation errors and empty results', async () => {
  const contractId = tokenContractId('native', PASS);
  const failing = makeSimulatingCaller({ simulateTransaction: async () => ({ error: 'HostError: boom' }) }, PASS);
  await assert.rejects(failing(contractId, 'symbol'), /boom/);
  const empty = makeSimulatingCaller({ simulateTransaction: async () => ({}) }, PASS);
  await assert.rejects(empty(contractId, 'symbol'), /returned no value/);
});

// ---- expiry. The storage layout is from the contract source and is NOT yet
// ---- confirmed against a live network; these tests cover our own handling.

const allowanceEntry = (tokenId, liveUntil) => xdr.LedgerEntryData.contractData(new xdr.ContractDataEntry({
  ext: xdr.ExtensionPoint.v0(),
  contract: new Address(tokenId).toScAddress(),
  key: xdr.ScVal.scvSymbol('unused-in-test'),
  durability: xdr.ContractDataDurability.temporary,
  val: xdr.ScVal.scvMap([
    new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol('amount'), val: i128(5) }),
    new xdr.ScMapEntry({
      key: xdr.ScVal.scvSymbol('live_until_ledger'),
      val: nativeToScVal(liveUntil, { type: 'u32' }),
    }),
  ]),
}));

test('allowanceLedgerKey is a temporary contract-data key for this token', () => {
  const tokenId = tokenContractId('native', PASS);
  const key = allowanceLedgerKey(tokenId, OWNER, AGENT);
  assert.equal(key.type, 'contractData');
  assert.equal(key.value.durability.name, 'temporary');
  // Round-trips through XDR, so the RPC server can accept it.
  assert.equal(xdr.LedgerKey.fromXdr(key.toXDR('base64'), 'base64').type, 'contractData');
  // Different spender, different key.
  assert.notEqual(
    key.toXDR('base64'),
    allowanceLedgerKey(tokenId, OWNER, OWNER).toXDR('base64'),
  );
});

test('readAllowanceExpiry parses live_until_ledger', async () => {
  const tokenId = tokenContractId('native', PASS);
  const key = allowanceLedgerKey(tokenId, OWNER, AGENT);
  const server = fakeLedgerServer([[key, allowanceEntry(tokenId, 1500)]], 1000);
  assert.deepEqual(
    await readAllowanceExpiry({ server, tokenId, owner: OWNER, spender: AGENT }),
    { liveUntilLedger: 1500, latestLedger: 1000 },
  );
});

test('readAllowanceExpiry reports a miss instead of guessing', async () => {
  const tokenId = tokenContractId('native', PASS);
  const result = await readAllowanceExpiry({ server: fakeLedgerServer([]), tokenId, owner: OWNER, spender: AGENT });
  assert.match(result.error, /not found/);
  const broken = { getLedgerEntries: async () => { throw new Error('rpc down'); } };
  assert.match((await readAllowanceExpiry({ server: broken, tokenId, owner: OWNER, spender: AGENT })).error, /rpc down/);
});

test('expiry is looked up only for open allowances on Stellar Asset Contracts', async () => {
  const tokenId = tokenContractId('native', PASS);
  const key = allowanceLedgerKey(tokenId, OWNER, AGENT);
  const server = fakeLedgerServer([[key, allowanceEntry(tokenId, 1500)]], 1000);
  const table = { allowance: 5n, balance: 100n, decimals: 7, symbol: 'native' };

  const open = await read(table, { server });
  assert.deepEqual(open.expiry, { liveUntilLedger: 1500, latestLedger: 1000 });
  assert.equal(server.calls.length, 1);

  await read({ ...table, allowance: 0n }, { server });
  assert.equal(server.calls.length, 1, 'no lookup for a zero allowance');

  await read(table, { server, token: tokenId }); // a C... token: layout unknown
  assert.equal(server.calls.length, 1, 'no lookup for a token whose layout is unknown');
});

test('a failed expiry lookup is recorded and the allowance is still reported', async () => {
  const result = await read(
    { allowance: 5n, balance: 100n, decimals: 7, symbol: 'native' },
    { server: fakeLedgerServer([]) },
  );
  assert.equal(result.expiry, null);
  assert.equal(result.errors.at(-1).method, 'expiry');
  assert.equal(analyzeAllowance(result).status, 'partial');
});
