// Token allowances (SEP-41 `approve`): a spender can pull funds from the owner
// without the owner signing again. Reads are done by simulating contract calls,
// which costs nothing and needs no key.
//
// Network access is injected as a `call(contractId, method, args)` function, so
// tests can fake it. makeSimulatingCaller() is the real one.

import {
  Account,
  Address,
  Asset,
  BASE_FEE,
  Contract,
  StrKey,
  TransactionBuilder,
  scValToNative,
  xdr,
} from '@stellar/stellar-sdk';

// Placeholder source account for read-only simulations (the all-zero key).
const NULL_ACCOUNT = 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF';

// i128::MAX is what "unlimited approval" usually looks like. Anything this big
// can never be a real amount.
const UNLIMITED_FROM = 2n ** 96n;

/** "native", "USDC:GISSUER...", or a C... contract id -> contract id */
export function tokenContractId(spec, networkPassphrase) {
  if (spec === 'native') {
    return Asset.native().contractId(networkPassphrase);
  }
  if (StrKey.isValidContract(spec)) {
    return spec;
  }
  const match = /^([A-Za-z0-9]{1,12}):(G[A-Z2-7]{55})$/.exec(spec);
  if (match && StrKey.isValidEd25519PublicKey(match[2])) {
    return new Asset(match[1], match[2]).contractId(networkPassphrase);
  }
  throw new Error(
    `Cannot read token "${spec}". Use "native", CODE:ISSUER (for example USDC:G...) or a C... contract id.`,
  );
}

/** Only tokens made from a classic asset (or XLM) have a known storage layout. */
export function isStellarAssetContract(spec) {
  return spec === 'native' || !StrKey.isValidContract(spec);
}

/** The real `call`: simulate a read-only contract invocation over RPC. */
export function makeSimulatingCaller(server, networkPassphrase) {
  return async function call(contractId, method, args = []) {
    const tx = new TransactionBuilder(new Account(NULL_ACCOUNT, '0'), {
      fee: BASE_FEE,
      networkPassphrase,
    })
      .addOperation(new Contract(contractId).call(method, ...args))
      .setTimeout(30)
      .build();

    const sim = await server.simulateTransaction(tx);
    if (sim.error) {
      throw new Error(String(sim.error));
    }
    if (!sim.result || !sim.result.retval) {
      throw new Error(`"${method}" returned no value`);
    }
    return scValToNative(sim.result.retval);
  };
}

/**
 * Where the Stellar Asset Contract keeps an allowance: a temporary entry keyed
 * by ["Allowance", {from, spender}] whose lifetime is the allowance's expiry.
 * This layout comes from the contract's source. A run on Stellar testnet on
 * 26 December 2026 read the expiry back correctly (see TESTNET-PROOF.md). A miss
 * is still reported as "expiry not read", never guessed.
 */
export function allowanceLedgerKey(tokenId, owner, spender) {
  const field = (name, address) => new xdr.ScMapEntry({
    key: xdr.ScVal.scvSymbol(name),
    val: new Address(address).toScVal(),
  });
  return xdr.LedgerKey.contractData(new xdr.LedgerKeyContractData({
    contract: new Address(tokenId).toScAddress(),
    key: xdr.ScVal.scvVec([
      xdr.ScVal.scvSymbol('Allowance'),
      xdr.ScVal.scvMap([field('from', owner), field('spender', spender)]),
    ]),
    durability: xdr.ContractDataDurability.temporary,
  }));
}

/** Expiry ledger of an open allowance, or {error} when it cannot be read. */
export async function readAllowanceExpiry({ server, tokenId, owner, spender }) {
  try {
    const response = await server.getLedgerEntries(allowanceLedgerKey(tokenId, owner, spender));
    const entry = response.entries && response.entries[0];
    if (!entry) {
      return { error: 'allowance entry not found where expected' };
    }
    const value = scValToNative(entry.val.value.val);
    const ledger = Number(value.live_until_ledger ?? entry.liveUntilLedgerSeq);
    if (!Number.isFinite(ledger)) {
      return { error: 'allowance entry has no expiry field' };
    }
    return { liveUntilLedger: ledger, latestLedger: response.latestLedger };
  } catch (error) {
    return { error: error.message };
  }
}

/**
 * Read one owner -> spender allowance on one token, plus the owner's balance
 * so the real exposure (the smaller of the two) can be worked out.
 * Failures are recorded, not thrown, so one bad token does not hide the rest.
 * Pass `server` to also look up the expiry of open allowances. `knownExpiry`
 * is a fallback for tokens whose storage cannot be read that way.
 */
export async function readTokenAllowance({
  call, networkPassphrase, token, owner, spender, server = null,
  knownExpiry = null, // { liveUntilLedger, latestLedger }, e.g. from the approval event
}) {
  const tokenId = tokenContractId(token, networkPassphrase);
  const ownerArg = new Address(owner).toScVal();
  const spenderArg = new Address(spender).toScVal();
  const result = {
    token,
    tokenId,
    owner,
    spender,
    allowance: null,
    balance: null,
    decimals: null,
    symbol: null,
    expiry: null,
    errors: [],
  };

  const attempts = [
    ['allowance', [ownerArg, spenderArg], (v) => { result.allowance = BigInt(v); }],
    ['balance', [ownerArg], (v) => { result.balance = BigInt(v); }],
    ['decimals', [], (v) => { result.decimals = Number(v); }],
    ['symbol', [], (v) => { result.symbol = String(v); }],
  ];

  for (const [method, args, assign] of attempts) {
    try {
      assign(await call(tokenId, method, args));
    } catch (error) {
      result.errors.push({ method, message: error.message });
    }
  }

  if (server && result.allowance > 0n && isStellarAssetContract(token)) {
    const expiry = await readAllowanceExpiry({ server, tokenId, owner, spender });
    if (expiry.error) {
      result.errors.push({ method: 'expiry', message: expiry.error });
    } else {
      result.expiry = expiry;
    }
  }

  // Tokens we cannot read an expiry from directly: use the one the approval
  // event announced, and say so.
  if (!result.expiry && knownExpiry && result.allowance > 0n && knownExpiry.liveUntilLedger !== null) {
    result.expiry = { ...knownExpiry, source: 'approval event' };
    result.errors = result.errors.filter((e) => e.method !== 'expiry');
  }
  return result;
}

/** Decide what a raw allowance means for the owner. */
export function analyzeAllowance(read) {
  const base = { ...read, exposure: null, status: 'unknown', severity: 'info', note: '' };

  if (read.allowance === null) {
    return {
      ...base,
      note: 'The allowance could not be read, so nothing can be said about this spender.',
    };
  }

  if (read.allowance === 0n) {
    return { ...base, exposure: 0n, status: 'none', note: 'No allowance is open for this spender.' };
  }

  const unlimited = read.allowance >= UNLIMITED_FROM;
  const balance = read.balance;
  const coversAll = balance !== null && balance > 0n && read.allowance >= balance;
  const exposure = balance === null
    ? read.allowance
    : (read.allowance < balance ? read.allowance : balance);

  if (unlimited) {
    return {
      ...base,
      exposure,
      status: 'unlimited',
      severity: 'high',
      note: 'The spender has an effectively unlimited allowance and can pull this owner\'s whole balance, now and as it grows.',
    };
  }
  if (coversAll) {
    return {
      ...base,
      exposure,
      status: 'covers-balance',
      severity: 'high',
      note: 'The allowance is at least as large as the whole balance, so the spender can take all of it.',
    };
  }
  if (balance === 0n) {
    return {
      ...base,
      exposure,
      status: 'empty-balance',
      severity: 'medium',
      note: 'The owner holds none of this token right now, but the allowance would apply to anything received later.',
    };
  }
  return {
    ...base,
    exposure,
    status: 'partial',
    severity: 'medium',
    note: 'The spender can pull up to this amount without the owner signing again.',
  };
}
