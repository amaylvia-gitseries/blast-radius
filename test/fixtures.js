// Sample account data, shaped like real Horizon and ledger-entry responses.
// Keys are placeholders, not real accounts.

export const OWNER = 'GBZXN7PIRZGNMHGA7MUUUF4GWPY5AYPV6LY4UV2GL6VJGIQRXFDNMADI';
export const AGENT = 'GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN';
export const ISSUER = 'GDUKMGUGDZQK6YHYA5Z6AY2G4XDSZPSZ3SW5UN3ARVMO6QSRDWP5YLEX';

const nativeBalance = (balance) => ({
  balance,
  buying_liabilities: '0.0000000',
  selling_liabilities: '0.0000000',
  asset_type: 'native',
});

/** Horizon shape: a plain account, only the master key. */
export const horizonPlain = {
  account_id: OWNER,
  subentry_count: 0,
  num_sponsoring: 0,
  num_sponsored: 0,
  thresholds: { low_threshold: 0, med_threshold: 0, high_threshold: 0 },
  signers: [{ weight: 1, key: OWNER, type: 'ed25519_public_key' }],
  balances: [nativeBalance('100.0000000')],
};

/** Horizon shape: agent key with weight 1 under a medium threshold of 2. */
export const horizonCoSigned = {
  ...horizonPlain,
  subentry_count: 1,
  thresholds: { low_threshold: 2, med_threshold: 2, high_threshold: 2 },
  signers: [
    { weight: 2, key: OWNER, type: 'ed25519_public_key' },
    { weight: 1, key: AGENT, type: 'ed25519_public_key' },
  ],
};

/** Horizon shape: agent key can pay alone (weight meets the medium threshold). */
export const horizonAgentCanPay = {
  ...horizonPlain,
  subentry_count: 1,
  thresholds: { low_threshold: 1, med_threshold: 2, high_threshold: 3 },
  signers: [
    { weight: 3, key: OWNER, type: 'ed25519_public_key' },
    { weight: 2, key: AGENT, type: 'ed25519_public_key' },
  ],
};

/** Horizon shape: agent key can pay AND change signers alone. */
export const horizonAgentTakeover = {
  ...horizonPlain,
  subentry_count: 1,
  thresholds: { low_threshold: 1, med_threshold: 1, high_threshold: 1 },
  signers: [
    { weight: 1, key: OWNER, type: 'ed25519_public_key' },
    { weight: 1, key: AGENT, type: 'ed25519_public_key' },
  ],
};

/** Horizon shape: master key disabled, only the agent can sign. */
export const horizonMasterDisabled = {
  ...horizonPlain,
  subentry_count: 1,
  thresholds: { low_threshold: 1, med_threshold: 1, high_threshold: 1 },
  signers: [
    { weight: 0, key: OWNER, type: 'ed25519_public_key' },
    { weight: 1, key: AGENT, type: 'ed25519_public_key' },
  ],
};

/** Horizon shape: nobody can reach the threshold. */
export const horizonLocked = {
  ...horizonPlain,
  thresholds: { low_threshold: 5, med_threshold: 5, high_threshold: 5 },
  signers: [{ weight: 1, key: OWNER, type: 'ed25519_public_key' }],
};

/** Horizon shape: a hash(x) signer with weight 1, alongside the master key. */
export const horizonHashSigner = {
  ...horizonPlain,
  subentry_count: 1,
  thresholds: { low_threshold: 1, med_threshold: 1, high_threshold: 1 },
  signers: [
    { weight: 1, key: OWNER, type: 'ed25519_public_key' },
    { weight: 1, key: 'XBU2RRGLXH3E5CQHTD3ODLDF2BWDCYUSSBLLZ5GNW7JXHDIYKXZWGTOG', type: 'sha256_hash' },
  ],
};

/** Horizon shape: a USDC trustline with clawback enabled, one frozen. */
export const horizonTokens = {
  ...horizonPlain,
  subentry_count: 2,
  balances: [
    {
      balance: '250.5000000',
      buying_liabilities: '0.0000000',
      selling_liabilities: '0.0000000',
      limit: '922337203685.4775807',
      asset_type: 'credit_alphanum4',
      asset_code: 'USDC',
      asset_issuer: ISSUER,
      is_authorized: true,
      is_authorized_to_maintain_liabilities: true,
      is_clawback_enabled: true,
    },
    {
      balance: '10.0000000',
      buying_liabilities: '0.0000000',
      selling_liabilities: '0.0000000',
      limit: '922337203685.4775807',
      asset_type: 'credit_alphanum4',
      asset_code: 'FRZN',
      asset_issuer: ISSUER,
      is_authorized: false,
      is_authorized_to_maintain_liabilities: false,
      is_clawback_enabled: false,
    },
    nativeBalance('50.0000000'),
  ],
};

/**
 * Ledger-entry shape: the master key is NOT in `signers`; its weight is the
 * first byte of `thresholds`. Here master weight 2, low/med/high 2.
 */
export const ledgerEntryCoSigned = {
  account_id: OWNER,
  balance: '500000000',
  thresholds: '02020202',
  signers: [{ key: AGENT, weight: 1 }],
  num_sub_entries: 1,
};

/** Ledger-entry shape after the owner revoked the agent: signers is empty. */
export const ledgerEntryRevoked = {
  account_id: OWNER,
  balance: '500000000',
  thresholds: '01010101',
  signers: [],
  num_sub_entries: 0,
};
