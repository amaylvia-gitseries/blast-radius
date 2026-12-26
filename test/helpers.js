// Builders for fake RPC data. They produce real SDK XDR objects, so the code
// under test parses exactly the types the real RPC client hands back.

import { Asset, Keypair, SignerKey, StrKey, nativeToScVal, xdr } from '@stellar/stellar-sdk';

const int64 = (value) => xdr.Int64.fromString(String(value));
const publicKey = (g) => xdr.PublicKey.publicKeyTypeEd25519(StrKey.decodeEd25519PublicKey(g));

export function accountKey(id) {
  return xdr.LedgerKey.account(new xdr.LedgerKeyAccount({ accountId: Keypair.fromPublicKey(id).xdrAccountId() }));
}

export function trustlineKey(id, code, issuer) {
  return xdr.LedgerKey.trustline(new xdr.LedgerKeyTrustLine({
    accountId: Keypair.fromPublicKey(id).xdrAccountId(),
    asset: new Asset(code, issuer).toTrustLineXdrObject(),
  }));
}

export function accountData({
  id, balance, thresholds, signers = [], numSubEntries = 0, selling = null, sponsoring = 0, sponsored = 0, sequence = '1',
}) {
  let ext = xdr.AccountEntryExt.v0();
  if (selling !== null || sponsoring || sponsored) {
    ext = xdr.AccountEntryExt.v1(new xdr.AccountEntryExtensionV1({
      liabilities: new xdr.Liabilities({ buying: int64(0), selling: int64(selling ?? 0) }),
      ext: xdr.AccountEntryExtensionV1Ext.v2(new xdr.AccountEntryExtensionV2({
        numSponsored: sponsored,
        numSponsoring: sponsoring,
        signerSponsoringIDs: [],
        ext: xdr.AccountEntryExtensionV2Ext.v0(),
      })),
    }));
  }
  return xdr.LedgerEntryData.account(new xdr.AccountEntry({
    accountId: publicKey(id),
    balance: int64(balance),
    seqNum: int64(sequence),
    numSubEntries,
    inflationDest: null,
    flags: 0,
    homeDomain: '',
    thresholds: Buffer.from(thresholds),
    signers: signers.map(({ key, weight }) => new xdr.Signer({
      key: SignerKey.decodeAddress(key),
      weight,
    })),
    ext,
  }));
}

export function trustlineData({ id, code, issuer, balance, flags }) {
  return xdr.LedgerEntryData.trustline(new xdr.TrustLineEntry({
    accountId: publicKey(id),
    asset: new Asset(code, issuer).toTrustLineXdrObject(),
    balance: int64(balance),
    limit: int64('9223372036854775807'),
    flags,
    ext: xdr.TrustLineEntryExt.v0(),
  }));
}

/** A server that answers getLedgerEntries from a list of [ledgerKey, data]. */
export function fakeLedgerServer(pairs, latestLedger = 1000) {
  const byKey = new Map(pairs.map(([key, val]) => [key.toXDR('base64'), val]));
  return {
    calls: [],
    async getLedgerEntries(...keys) {
      this.calls.push(keys.map((k) => k.toXDR('base64')));
      const entries = [];
      for (const key of keys) {
        const val = byKey.get(key.toXDR('base64'));
        if (val) entries.push({ key, val, lastModifiedLedgerSeq: 1, liveUntilLedgerSeq: 2000 });
      }
      return { entries, latestLedger };
    },
  };
}

/** A `call` that answers token reads from a table: { method: value }. */
export function fakeCall(table) {
  return async (contractId, method) => {
    if (!(method in table)) throw new Error(`HostError: no ${method}`);
    const value = table[method];
    if (value instanceof Error) throw value;
    return value;
  };
}

export const i128 = (value) => nativeToScVal(BigInt(value), { type: 'i128' });
