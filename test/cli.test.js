import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { main, parseArgs } from '../src/cli.js';
import { OWNER, AGENT, ISSUER } from './fixtures.js';
import { accountData, accountKey, fakeCall, fakeLedgerServer, trustlineData, trustlineKey } from './helpers.js';

const example = (name) => fileURLToPath(new URL(`../examples/${name}.json`, import.meta.url));

async function run(argv, io = {}) {
  const out = [];
  const err = [];
  const code = await main(argv, {
    out: (t) => out.push(t),
    err: (t) => err.push(t),
    ...io,
  });
  return { code, out: out.join('\n'), err: err.join('\n') };
}

const vaultServer = () => fakeLedgerServer([
  [accountKey(OWNER), accountData({
    id: OWNER, balance: '500000000', thresholds: [2, 2, 2, 2], signers: [{ key: AGENT, weight: 1 }],
  })],
]);

test('no arguments and --help print usage', async () => {
  for (const argv of [[], ['--help'], ['audit', '-h']]) {
    const result = await run(argv);
    assert.equal(result.code, 0);
    assert.match(result.out, /Usage/);
  }
});

test('parseArgs collects repeated flags', () => {
  const opts = parseArgs(['audit', OWNER, '--token', 'native', '--token', `USDC:${ISSUER}`, '--spender', AGENT, '--json']);
  assert.equal(opts.account, OWNER);
  assert.deepEqual(opts.tokens, ['native', `USDC:${ISSUER}`]);
  assert.deepEqual(opts.spenders, [AGENT]);
  assert.equal(opts.json, true);
});

test('bad input exits 2 with a clear message', async () => {
  const cases = [
    [['frobnicate'], /Unknown command/],
    [['audit'], /either an account address or --file/],
    [['audit', 'GBAD'], /not a valid account address/],
    [['audit', OWNER, '--network', 'moon'], /testnet or mainnet/],
    [['audit', OWNER, '--spender', AGENT], /needs at least one --token/],
    [['audit', OWNER, '--token', 'usdc'], /Cannot read token/],
    [['audit', OWNER, '--spender'], /needs a value/],
    [['audit', OWNER, '--bogus'], /Unknown option/],
    [['audit', OWNER, '--fail-on', 'low'], /high or critical/],
    [['audit', OWNER, '--trust', 'nope'], /not a valid G/],
    [['audit', OWNER, '--token', 'native', '--spender', 'nope'], /not a valid G... or C... address/],
    [['audit', OWNER, '--base-reserve', 'lots'], /not an amount/],
    [['audit', '--file', '/nonexistent/file.json'], /Cannot read/],
    [['audit', OWNER, 'extra', 'words'], /Unexpected extra argument/],
  ];
  for (const [argv, pattern] of cases) {
    const result = await run(argv, { createServer: () => { throw new Error('should not connect'); } });
    assert.equal(result.code, 2, argv.join(' '));
    assert.match(result.err, pattern, argv.join(' '));
  }
});

test('mainnet without --rpc is refused instead of guessing a server', async () => {
  const result = await run(['audit', OWNER, '--network', 'mainnet']);
  assert.equal(result.code, 2);
  assert.match(result.err, /Mainnet needs your own RPC address/);
});

test('mainnet with --rpc connects to that address', async () => {
  let used = null;
  const result = await run(['audit', OWNER, '--network', 'mainnet', '--rpc', 'https://rpc.example'], {
    createServer: (url) => { used = url; return vaultServer(); },
  });
  assert.equal(result.code, 0);
  assert.equal(used, 'https://rpc.example');
  assert.match(result.out, /\(mainnet\)/);
});

test('live audit of a co-signed vault reads the master key correctly', async () => {
  const result = await run(['audit', OWNER], { createServer: vaultServer });
  assert.equal(result.code, 0);
  assert.match(result.out, /NOTHING FLAGGED/);
  assert.match(result.out, /master key, weight 2: can move funds alone/);
  assert.match(result.out, /extra signer, weight 1: needs others to move funds/);
  assert.match(result.out, /\(testnet\)/);
});

test('unknown account and network failure both exit 2, with different messages', async () => {
  const missing = await run(['audit', OWNER], { createServer: () => fakeLedgerServer([]) });
  assert.equal(missing.code, 2);
  assert.match(missing.err, /does not exist on this network/);
  assert.doesNotMatch(missing.err, /check the --rpc address/);

  const down = await run(['audit', OWNER], {
    createServer: () => ({ getLedgerEntries: async () => { throw new Error('connect ECONNREFUSED'); } }),
  });
  assert.equal(down.code, 2);
  assert.match(down.err, /ECONNREFUSED/);
  assert.match(down.err, /check the --rpc address/);
});

test('--file audits a saved account without any network', async () => {
  const result = await run(['audit', '--file', example('agent-takeover')], {
    createServer: () => { throw new Error('should not connect'); },
  });
  assert.equal(result.code, 0);
  assert.match(result.out, /CRITICAL/);
  assert.match(result.out, /\(from file\)/);
});

test('--fail-on turns risk into an exit code', async () => {
  const takeover = example('agent-takeover');
  const canPay = example('agent-can-pay');
  const safe = example('co-signed-vault');
  assert.equal((await run(['audit', '--file', takeover, '--fail-on', 'critical'])).code, 1);
  assert.equal((await run(['audit', '--file', takeover, '--fail-on', 'high'])).code, 1);
  assert.equal((await run(['audit', '--file', canPay, '--fail-on', 'high'])).code, 1);
  assert.equal((await run(['audit', '--file', canPay, '--fail-on', 'critical'])).code, 0);
  assert.equal((await run(['audit', '--file', safe, '--fail-on', 'high'])).code, 0);
});

test('--trust downgrades a key the owner says is theirs', async () => {
  const result = await run(['audit', '--file', example('agent-takeover'), '--trust', AGENT, '--fail-on', 'high']);
  assert.equal(result.code, 0);
  assert.match(result.out, /NOTHING FLAGGED/);
  assert.match(result.out, /\(trusted\)/);
});

test('--json prints parseable JSON', async () => {
  const result = await run(['audit', '--file', example('agent-can-pay'), '--json']);
  const parsed = JSON.parse(result.out);
  assert.equal(parsed.verdict.level, 'high');
  assert.equal(parsed.classic.controllers.length, 2);
});

test('allowances: every token is checked against every spender', async () => {
  const asked = [];
  const call = async (contractId, method, args) => {
    asked.push(method);
    return fakeCall({ allowance: 50_000_000n, balance: 1_000_000_000n, decimals: 7, symbol: 'XLM' })(contractId, method, args);
  };
  const result = await run(
    ['audit', OWNER, '--token', 'native', '--token', `USDC:${ISSUER}`, '--spender', AGENT, '--spender', ISSUER],
    { createServer: vaultServer, call },
  );
  assert.equal(result.code, 0);
  assert.equal(asked.filter((m) => m === 'allowance').length, 4);
  assert.match(result.out, /Token allowances/);
  assert.match(result.out, /can pull 5 XLM/);
  // The expiry layout could not be confirmed (the fake server has no such entry);
  // the report must say so rather than invent a date.
  assert.match(result.out, /expiry not read/);
  assert.match(result.out, /the expiry could not be read/);
});

test('trustline for a named classic asset shows clawback and missing lines', async () => {
  const server = fakeLedgerServer([
    [accountKey(OWNER), accountData({ id: OWNER, balance: '500000000', thresholds: [1, 0, 0, 0], numSubEntries: 1 })],
    [trustlineKey(OWNER, 'USDC', ISSUER), trustlineData({
      id: OWNER, code: 'USDC', issuer: ISSUER, balance: '2505000000', flags: 1 | 4,
    })],
  ]);
  const result = await run(
    ['audit', OWNER, '--token', `USDC:${ISSUER}`, '--token', `NONE:${ISSUER}`],
    { createServer: () => server },
  );
  assert.equal(result.code, 0);
  assert.match(result.out, /CAUTION/);
  assert.match(result.out, /USDC \(GDUKMG…YLEX\): 250\.5/);
  assert.match(result.out, /issuer of USDC can take back/);
  assert.match(result.out, /No trustline for NONE:/);
});

test('a bad saved file does not blame the network', async () => {
  const result = await run(['audit', '--file', example('agent-can-pay').replace('agent-can-pay', 'does-not-exist')]);
  assert.equal(result.code, 2);
  assert.doesNotMatch(result.err, /--rpc/);
});

test('a saved file without an account id is rejected without a network hint', async () => {
  const { writeFile, mkdtemp } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const dir = await mkdtemp(join(tmpdir(), 'blast-'));
  const file = join(dir, 'empty.json');
  await writeFile(file, '{"foo":1}');
  const result = await run(['audit', '--file', file]);
  assert.equal(result.code, 2);
  assert.match(result.err, /no account_id/);
  assert.doesNotMatch(result.err, /--rpc/);
});

test('fix prints unsigned steps for a risky vault and never asks for a key', async () => {
  const server = fakeLedgerServer([
    [accountKey(OWNER), accountData({
      id: OWNER, balance: '500000000', thresholds: [2, 1, 1, 2], signers: [{ key: AGENT, weight: 1 }], sequence: '77',
    })],
  ]);
  server.prepareTransaction = async (tx) => tx;
  const result = await run(['fix', OWNER], { createServer: () => server });
  assert.equal(result.code, 0);
  assert.match(result.out, /unsigned/);
  assert.match(result.out, /Remove signer/);
  assert.match(result.out, /Needs signature weight 2/);
  assert.match(result.out, /lab\.stellar\.org/);
  assert.doesNotMatch(result.out, /secret|SB[A-Z2-7]{50}/i);
});

test('fix on a clean account says there is nothing to fix', async () => {
  const result = await run(['fix', OWNER], { createServer: vaultServer });
  assert.equal(result.code, 0);
  assert.match(result.out, /Nothing to fix/);
});

test('fix refuses a saved file', async () => {
  const result = await run(['fix', '--file', example('agent-takeover')]);
  assert.equal(result.code, 2);
  assert.match(result.err, /live account/);
});

test('fix --json lists the steps', async () => {
  const server = fakeLedgerServer([
    [accountKey(OWNER), accountData({
      id: OWNER, balance: '500000000', thresholds: [2, 1, 1, 2], signers: [{ key: AGENT, weight: 1 }], sequence: '77',
    })],
  ]);
  const result = await run(['fix', OWNER, '--json'], { createServer: () => server });
  const parsed = JSON.parse(result.out);
  assert.equal(parsed.steps.length, 1);
  assert.equal(parsed.steps[0].id, 'remove-signers');
});
