// "Worst case if this key leaks": for every key or spender that can act without
// the owner, how much it could take and for how long. Built from the signer
// analysis and the allowance readings; it adds nothing the report doesn't know.

import { SEVERITY_ORDER } from './classic.js';

function assetLabel(e) {
  return e.asset === 'native' ? 'XLM' : (e.code ?? 'asset');
}

function movableAmount(e) {
  return e.asset === 'native' ? e.spendableDisplay : e.amountDisplay;
}

function isMovable(e) {
  if (e.asset.startsWith('pool:')) return false;
  return e.asset === 'native' ? e.spendable > 0n : e.amount > 0n;
}

/**
 * Rows are sorted worst first. `classic` and `allowances` are the decorated
 * objects from buildReport (they carry the *Display strings).
 */
export function buildWorstCase(classic, allowances) {
  const rows = [];

  if (classic) {
    const held = classic.exposed.filter(isMovable).map((e) => `${movableAmount(e)} ${assetLabel(e)}`);
    const amount = held.length > 0 ? held.join(', ') : 'nothing (the account holds nothing movable)';

    for (const c of classic.controllers) {
      if (c.role === 'master' || c.weight === 0 || c.trusted) continue;
      if (c.type === 'preauth_tx') continue; // approves one prepared transaction, once
      if (!c.movesFundsAlone && !c.administersAlone) continue;
      rows.push({
        key: c.key,
        mechanism: 'signature',
        label: c.administersAlone ? 'signs alone and can change signers' : 'signs alone',
        amount,
        until: 'until the signer is removed',
        severity: c.administersAlone ? 'critical' : 'high',
      });
    }
  }

  for (const a of allowances) {
    if (a.status === 'none' || a.status === 'unknown' || a.exposure === 0n) continue;
    const name = a.symbol ?? 'tokens';
    rows.push({
      key: a.spender,
      mechanism: 'allowance',
      label: `holds an allowance on ${name}`,
      amount: `${a.exposureDisplay} ${name}`,
      until: a.expiryDisplay ?? 'expiry not read',
      severity: a.severity,
    });
  }

  rows.sort((x, y) => SEVERITY_ORDER.indexOf(y.severity) - SEVERITY_ORDER.indexOf(x.severity));
  return rows;
}
