// Builds the transactions that undo what a report flagged. They are returned
// unsigned, as base64 XDR: the owner signs them in Stellar Lab or a wallet.
// This code never sees a secret key.

import {
  Account, Address, BASE_FEE, Operation, StrKey, TransactionBuilder, nativeToScVal,
} from '@stellar/stellar-sdk';

import { short } from './amounts.js';

const VALID_FOR_SECONDS = 24 * 60 * 60;

/** Extra signers that can act alone (or are hash signers) and are not marked trusted. */
export function removableSigners(report) {
  if (!report.classic) return [];
  return report.classic.controllers.filter((c) => (
    c.role === 'signer' && c.weight > 0 && !c.trusted
    && (c.movesFundsAlone || c.administersAlone || c.type === 'sha256_hash')
  ));
}

/** Allowances that are open and worth revoking. */
export function revocableAllowances(report) {
  return report.allowances.filter((a) => a.status !== 'none' && a.status !== 'unknown');
}

function signerArgument(key, weight) {
  switch (key[0]) {
    case 'G': return { ed25519PublicKey: key, weight };
    case 'X': return { sha256Hash: StrKey.decodeSha256Hash(key), weight };
    case 'T': return { preAuthTx: StrKey.decodePreAuthTx(key), weight };
    case 'P': return { ed25519SignedPayload: key, weight };
    default: throw new Error(`Cannot build a removal for signer "${key}".`);
  }
}

export function buildSignerRemoval(account, signers, networkPassphrase) {
  const builder = new TransactionBuilder(account, { fee: BASE_FEE, networkPassphrase });
  for (const s of signers) builder.addOperation(Operation.setOptions({ signer: signerArgument(s.key, 0) }));
  return builder.setTimeout(VALID_FOR_SECONDS).build();
}

/** approve(owner, spender, 0, 0): Stellar's documented way to revoke an allowance. */
export function buildAllowanceRevoke(account, { tokenId, spender }, networkPassphrase) {
  const owner = account.accountId();
  const op = Operation.invokeContractFunction({
    contract: tokenId,
    function: 'approve',
    args: [
      new Address(owner).toScVal(),
      new Address(spender).toScVal(),
      nativeToScVal(0n, { type: 'i128' }),
      nativeToScVal(0, { type: 'u32' }),
    ],
  });
  return new TransactionBuilder(account, { fee: BASE_FEE, networkPassphrase })
    .addOperation(op)
    .setTimeout(VALID_FOR_SECONDS)
    .build();
}

/**
 * The steps, in order. A transaction that calls a contract may hold only that
 * one call, so each allowance gets its own transaction; they must be submitted
 * in the order shown because sequence numbers go up one by one.
 *
 * `server` is only used to prepare contract calls (simulate them and attach the
 * resource fee); it is not needed when only signers are being removed.
 */
export async function buildFixPlan({ report, networkPassphrase, server = null }) {
  if (!report.sequence) {
    throw new Error('A fix can only be built for a live account, because it needs the account\'s current sequence number.');
  }
  const account = new Account(report.accountId, report.sequence);
  const steps = [];

  const signers = removableSigners(report);
  if (signers.length > 0) {
    const tx = buildSignerRemoval(account, signers, networkPassphrase);
    steps.push({
      id: 'remove-signers',
      title: signers.length === 1 ? `Remove signer ${short(signers[0].key)}` : `Remove ${signers.length} signers`,
      detail: 'Sets each signer\'s weight to 0. Changing signers needs the high threshold.',
      requiredWeight: report.classic.needToAdminister,
      xdr: tx.toXDR(),
    });
  }

  for (const a of revocableAllowances(report)) {
    if (!server) throw new Error('Revoking an allowance needs a server to prepare the contract call.');
    const tx = buildAllowanceRevoke(account, { tokenId: a.tokenId, spender: a.spender }, networkPassphrase);
    const prepared = await server.prepareTransaction(tx);
    steps.push({
      id: `revoke-${a.spender}-${a.tokenId}`,
      title: `Revoke ${a.symbol ?? 'token'} allowance for ${short(a.spender)}`,
      detail: 'Calls approve with amount 0 and expiration ledger 0 on the token.',
      requiredWeight: report.classic ? report.classic.needToMove : 1,
      xdr: prepared.toXDR(),
    });
  }

  return steps;
}
