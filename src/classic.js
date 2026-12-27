// Classic (G-address) account analysis: who can move funds, who can take the
// account over, and what is exposed.
//
// Two data shapes are accepted, because they disagree about the master key:
//   1. Horizon JSON      - the master key IS listed in `signers`, and
//                          `thresholds` is {low_threshold, med_threshold, ...}.
//   2. Ledger-entry JSON - what the RPC loader (src/ledger.js) produces, and what
//                          `stellar ledger entry fetch account` prints. The master
//                          key is NOT in `signers`; its weight is the first byte of
//                          `thresholds`, a hex string "master,low,med,high".
//                          Auditing "who can sign" from `signers` alone misses the
//                          key that can drain the account.

import { toStroops } from './amounts.js';

export const SEVERITY_ORDER = ['info', 'medium', 'high', 'critical'];

// 0.5 XLM. This is a network setting that validators can vote to change, so
// callers can override it (see --base-reserve in the CLI).
export const DEFAULT_BASE_RESERVE = 5_000_000n;

const HORIZON_SIGNER_TYPES = {
  ed25519_public_key: 'ed25519',
  sha256_hash: 'sha256_hash',
  preauth_tx: 'preauth_tx',
  ed25519_signed_payload: 'signed_payload',
};

const REMOVE_SIGNER_FIX =
  'Remove it with a set-options operation that sets this signer\'s weight to 0, signed with enough weight to change signers.';

function signerTypeFromKey(key) {
  switch (key[0]) {
    case 'G': return 'ed25519';
    case 'X': return 'sha256_hash';
    case 'T': return 'preauth_tx';
    case 'P': return 'signed_payload';
    default: return 'unknown';
  }
}

function parseThresholdBytes(text) {
  // No Buffer here: this also runs in the browser, which does not have it.
  let bytes;
  if (/^[0-9a-fA-F]{8}$/.test(text)) {
    bytes = Uint8Array.from(text.match(/../g), (pair) => parseInt(pair, 16));
  } else {
    bytes = Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
  }
  if (bytes.length !== 4) {
    throw new Error(`Cannot read thresholds "${text}": expected 4 bytes (master, low, med, high)`);
  }
  return { master: bytes[0], low: bytes[1], med: bytes[2], high: bytes[3] };
}

function normalizeBalance(entry) {
  const type = entry.asset_type;
  let asset;
  let code = null;
  let issuer = null;
  if (type === 'native') {
    asset = 'native';
  } else if (type === 'liquidity_pool_shares') {
    asset = `pool:${entry.liquidity_pool_id}`;
  } else {
    code = entry.asset_code;
    issuer = entry.asset_issuer;
    asset = `${code}:${issuer}`;
  }
  return {
    asset,
    code,
    issuer,
    amount: toStroops(entry.balance),
    sellingLiabilities: toStroops(entry.selling_liabilities ?? '0'),
    clawback: entry.is_clawback_enabled === true,
    // Horizon omits the flag on native and pool shares; missing means usable.
    authorized: entry.is_authorized !== false,
  };
}

function normalizeTrustline(t) {
  return {
    asset: `${t.code}:${t.issuer}`,
    code: t.code,
    issuer: t.issuer,
    amount: BigInt(t.balance),
    sellingLiabilities: 0n,
    clawback: t.clawback === true,
    authorized: t.authorized !== false,
  };
}

/** Turn either supported JSON shape into one internal shape. */
export function normalizeAccount(raw) {
  const accountId = raw.account_id ?? raw.id;
  if (typeof accountId !== 'string') {
    throw new Error('Account JSON has no account_id');
  }

  let masterWeight;
  let thresholds;
  let signers;

  if (typeof raw.thresholds === 'string') {
    // Ledger-entry shape: master weight lives inside the thresholds bytes.
    const t = parseThresholdBytes(raw.thresholds);
    masterWeight = t.master;
    thresholds = { low: t.low, med: t.med, high: t.high };
    signers = (raw.signers ?? []).map((s) => ({
      key: s.key,
      type: signerTypeFromKey(s.key),
      weight: s.weight,
    }));
  } else if (raw.thresholds && typeof raw.thresholds === 'object') {
    // Horizon shape: master key is one of the listed signers.
    thresholds = {
      low: raw.thresholds.low_threshold ?? 0,
      med: raw.thresholds.med_threshold ?? 0,
      high: raw.thresholds.high_threshold ?? 0,
    };
    const all = (raw.signers ?? []).map((s) => ({
      key: s.key,
      type: HORIZON_SIGNER_TYPES[s.type] ?? signerTypeFromKey(s.key),
      weight: s.weight,
    }));
    const master = all.find((s) => s.key === accountId && s.type === 'ed25519');
    masterWeight = master ? master.weight : 0;
    signers = all.filter((s) => s !== master);
  } else {
    throw new Error('Account JSON has no thresholds');
  }

  let balances;
  if (Array.isArray(raw.balances)) {
    balances = raw.balances.map(normalizeBalance);
  } else if (raw.balance !== undefined) {
    // Ledger entries carry the native balance in stroops, and any trustlines
    // the loader was asked to fetch.
    balances = [{
      asset: 'native', code: null, issuer: null,
      amount: BigInt(raw.balance),
      sellingLiabilities: BigInt(raw.selling_liabilities ?? 0),
      clawback: false, authorized: true,
    }];
    for (const t of raw.trustlines ?? []) balances.push(normalizeTrustline(t));
  } else {
    balances = [];
  }

  return {
    accountId,
    masterWeight,
    thresholds,
    signers,
    balances,
    subentries: raw.subentry_count ?? raw.num_sub_entries ?? 0,
    sponsoring: raw.num_sponsoring ?? 0,
    sponsored: raw.num_sponsored ?? 0,
  };
}

/** XLM the account could actually send: balance - reserve - open sell offers. */
export function spendableNative(account, baseReserve = DEFAULT_BASE_RESERVE) {
  const native = account.balances.find((b) => b.asset === 'native');
  if (!native) return 0n;
  const reserveUnits = BigInt(2 + account.subentries + account.sponsoring - account.sponsored);
  const spendable = native.amount - reserveUnits * baseReserve - native.sellingLiabilities;
  return spendable > 0n ? spendable : 0n;
}

function minSignersToReach(weights, needed) {
  const sorted = [...weights].sort((a, b) => b - a);
  let total = 0;
  for (let i = 0; i < sorted.length; i += 1) {
    total += sorted[i];
    if (total >= needed) return i + 1;
  }
  return null;
}

export function worstSeverity(items) {
  let worst = -1;
  for (const item of items) {
    worst = Math.max(worst, SEVERITY_ORDER.indexOf(item.severity));
  }
  return worst < 0 ? 'info' : SEVERITY_ORDER[worst];
}

/**
 * Scope, stated plainly: this reads signers, thresholds and balances. Payments,
 * path payments, offers and trustline changes need the MEDIUM threshold, so
 * "can move funds" means weight >= medium. Changing signers or thresholds, and
 * merging the account away, need HIGH, so "can take over" means weight >= high.
 *
 * `trusted` is a list of signer keys the owner says are their own (a backup or
 * hardware key). They are still listed, but reported as information, not risk.
 */
export function analyzeClassic(account, { trusted = [], baseReserve = DEFAULT_BASE_RESERVE } = {}) {
  const trustedKeys = new Set(trusted);
  const { thresholds } = account;
  // A threshold of 0 still needs one real signature, so the floor is 1.
  const needToMove = Math.max(thresholds.med, 1);
  const needToAdminister = Math.max(thresholds.high, 1);

  const controllers = [
    { key: account.accountId, role: 'master', type: 'ed25519', weight: account.masterWeight },
    ...account.signers.map((s) => ({ ...s, role: 'signer' })),
  ].map((c) => ({
    ...c,
    movesFundsAlone: c.weight >= needToMove,
    administersAlone: c.weight >= needToAdminister,
    trusted: c.role !== 'master' && trustedKeys.has(c.key),
  }));

  const usable = controllers.filter((c) => c.weight > 0);
  const totalWeight = usable.reduce((sum, c) => sum + c.weight, 0);
  const fundsLocked = totalWeight < needToMove;
  const minSignersToMove = fundsLocked
    ? null
    : minSignersToReach(usable.map((c) => c.weight), needToMove);

  const warnings = [];

  if (fundsLocked) {
    warnings.push({
      code: 'funds-locked',
      severity: 'critical',
      message: `No combination of signers reaches the weight of ${needToMove} needed to send payments, so this account's funds cannot be moved.`,
    });
  }

  for (const c of controllers) {
    if (c.role === 'master' || c.weight === 0) continue;
    const alone = c.movesFundsAlone;
    const admin = c.administersAlone;

    if (c.trusted && (alone || admin)) {
      warnings.push({
        code: 'trusted-signer',
        severity: 'info',
        subject: c.key,
        message: `Signer ${c.key} can ${admin ? 'move funds and change signers' : 'move funds'} by itself. You marked it as trusted.`,
      });
    } else if (c.type === 'sha256_hash') {
      warnings.push({
        code: 'hash-signer',
        severity: alone || admin ? 'critical' : 'medium',
        subject: c.key,
        message: alone || admin
          ? 'A hash(x) signer can act alone. Anyone who learns the secret behind it can sign for this account.'
          : 'A hash(x) signer is attached. Anyone who learns the secret behind it can add its weight to a signature.',
        fix: REMOVE_SIGNER_FIX,
      });
    } else if (c.type === 'preauth_tx') {
      warnings.push({
        code: 'preauth-signer',
        severity: 'info',
        subject: c.key,
        message: 'A pre-authorized transaction signer is attached. It approves one specific prepared transaction, once.',
      });
    } else if (admin) {
      warnings.push({
        code: 'signer-can-take-over',
        severity: 'critical',
        subject: c.key,
        message: `Extra signer ${c.key} can change this account's signers and thresholds by itself, including removing your own key.`,
        fix: REMOVE_SIGNER_FIX,
      });
    } else if (alone) {
      warnings.push({
        code: 'signer-can-move-funds-alone',
        severity: 'high',
        subject: c.key,
        message: `Extra signer ${c.key} can send this account's funds without your master key.`,
        fix: REMOVE_SIGNER_FIX,
      });
    }
  }

  if (account.masterWeight === 0 && !fundsLocked) {
    warnings.push({
      code: 'master-disabled',
      severity: 'info',
      message: 'The account\'s own master key has weight 0. Only the extra signers can act.',
    });
  }

  for (const b of account.balances) {
    if (b.clawback && b.amount > 0n) {
      warnings.push({
        code: 'clawback-enabled',
        severity: 'medium',
        subject: b.issuer,
        message: `The issuer of ${b.code} can take back this balance (clawback is enabled on the trustline).`,
      });
    }
    if (!b.authorized && b.amount > 0n) {
      warnings.push({
        code: 'trustline-frozen',
        severity: 'medium',
        subject: b.issuer,
        message: `The issuer of ${b.code} has deauthorized this trustline, so that balance cannot be moved.`,
      });
    }
  }

  const exposed = account.balances
    .filter((b) => b.amount > 0n)
    .map((b) => ({
      asset: b.asset,
      code: b.code,
      issuer: b.issuer,
      amount: b.amount,
      spendable: b.asset === 'native' ? spendableNative(account, baseReserve) : b.amount,
    }));

  return {
    accountId: account.accountId,
    thresholds,
    needToMove,
    needToAdminister,
    controllers,
    totalWeight,
    fundsLocked,
    minSignersToMove,
    exposed,
    warnings,
  };
}
