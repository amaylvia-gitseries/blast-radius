// Reads an account straight from Stellar RPC (getLedgerEntries). Horizon is not
// used: Stellar's own docs say it is on its way out and point to RPC.
//
// Output is the "ledger-entry shape" that normalizeAccount() understands.
// A missing account is reported as NotFoundError; every other failure (network
// down, server error) is rethrown as it is, so "could not reach the server" is
// never mistaken for "this account does not exist".

import { Asset, Keypair, SignerKey, StrKey, xdr } from '@stellar/stellar-sdk';

export class NotFoundError extends Error {
  constructor(message) {
    super(message);
    this.name = 'NotFoundError';
  }
}

const FLAG_AUTHORIZED = 1;
const FLAG_CLAWBACK_ENABLED = 4;

export function parseClassicAsset(spec) {
  const match = /^([A-Za-z0-9]{1,12}):(G[A-Z2-7]{55})$/.exec(spec);
  if (!match || !StrKey.isValidEd25519PublicKey(match[2])) return null;
  return { code: match[1], issuer: match[2] };
}

async function readEntry(server, ledgerKey) {
  const response = await server.getLedgerEntries(ledgerKey);
  const entry = response.entries && response.entries[0];
  return { entry: entry ?? null, latestLedger: response.latestLedger };
}

export async function fetchAccount(server, accountId) {
  if (!StrKey.isValidEd25519PublicKey(accountId)) {
    throw new Error(`"${accountId}" is not a valid account address (it should start with G).`);
  }
  const key = xdr.LedgerKey.account(
    new xdr.LedgerKeyAccount({ accountId: Keypair.fromPublicKey(accountId).xdrAccountId() }),
  );
  const { entry, latestLedger } = await readEntry(server, key);
  if (!entry) {
    throw new NotFoundError(`Account ${accountId} does not exist on this network. It may be unfunded or on another network.`);
  }
  if (entry.val.type !== 'account') {
    throw new Error(`Expected an account entry but the server returned "${entry.val.type}".`);
  }
  const a = entry.val.value;

  let selling = 0n;
  let sponsoring = 0;
  let sponsored = 0;
  if (a.ext.type === 'v1') {
    selling = BigInt(String(a.ext.v1.liabilities.selling));
    if (a.ext.v1.ext.type === 'v2') {
      sponsoring = a.ext.v1.ext.v2.numSponsoring;
      sponsored = a.ext.v1.ext.v2.numSponsored;
    }
  }

  return {
    account_id: accountId,
    sequence: String(a.seqNum),
    balance: String(a.balance),
    selling_liabilities: selling.toString(),
    thresholds: Array.from(a.thresholds.value, (b) => b.toString(16).padStart(2, '0')).join(''),
    signers: a.signers.map((s) => ({ key: SignerKey.encodeSignerKey(s.key), weight: s.weight })),
    num_sub_entries: a.numSubEntries,
    num_sponsoring: sponsoring,
    num_sponsored: sponsored,
    latest_ledger: latestLedger,
  };
}

/** Trustline for CODE:ISSUER, or null when the account has none. */
export async function fetchTrustline(server, accountId, spec) {
  const parsed = parseClassicAsset(spec);
  if (!parsed) throw new Error(`"${spec}" is not an asset in CODE:ISSUER form.`);
  const key = xdr.LedgerKey.trustline(
    new xdr.LedgerKeyTrustLine({
      accountId: Keypair.fromPublicKey(accountId).xdrAccountId(),
      asset: new Asset(parsed.code, parsed.issuer).toTrustLineXdrObject(),
    }),
  );
  const { entry } = await readEntry(server, key);
  if (!entry) return null;
  if (entry.val.type !== 'trustline') {
    throw new Error(`Expected a trustline entry but the server returned "${entry.val.type}".`);
  }
  const t = entry.val.value;
  return {
    code: parsed.code,
    issuer: parsed.issuer,
    balance: String(t.balance),
    authorized: (t.flags & FLAG_AUTHORIZED) !== 0,
    clawback: (t.flags & FLAG_CLAWBACK_ENABLED) !== 0,
  };
}
