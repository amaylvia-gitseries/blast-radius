// Turns analysis results into one report object (for JSON) and plain-English text.

import { formatUnits, short } from './amounts.js';
import { SEVERITY_ORDER } from './classic.js';
import { buildWorstCase } from './worstcase.js';

// "NOTHING FLAGGED" rather than "SAFE": the tool only sees what it is pointed at.
const LABELS = {
  critical: 'CRITICAL',
  high: 'HIGH RISK',
  medium: 'CAUTION',
  low: 'NOTHING FLAGGED',
};

const REVOKE_FIX =
  'Revoke it by calling approve on the token as the owner, with amount 0 and expiration ledger 0.';

const SECONDS_PER_LEDGER = 5; // approximate

function decimalsOf(allowance) {
  return allowance.decimals ?? 7;
}

function tokenName(allowance) {
  return allowance.symbol ?? short(allowance.tokenId);
}

export function describeExpiry(expiry) {
  if (!expiry) return 'expiry not read';
  const left = expiry.liveUntilLedger - expiry.latestLedger;
  if (left <= 0) return 'already expired';
  const seconds = left * SECONDS_PER_LEDGER;
  if (seconds < 3600) return `expires in about ${Math.max(1, Math.round(seconds / 60))} min`;
  if (seconds < 172800) return `expires in about ${Math.round(seconds / 3600)} h`;
  const days = Math.round(seconds / 86400);
  return `expires in about ${days} ${days === 1 ? 'day' : 'days'}`;
}

function allowanceHeadline(a) {
  const units = formatUnits(a.exposure, decimalsOf(a));
  return `${short(a.spender)} can pull up to ${units} ${tokenName(a)} from this account without signing again.`;
}

function decorateAllowance(a) {
  const d = decimalsOf(a);
  const show = (v) => (v === null ? null : formatUnits(v, d));
  const open = a.status !== 'none' && a.status !== 'unknown';
  return {
    ...a,
    allowanceDisplay: show(a.allowance),
    balanceDisplay: show(a.balance),
    exposureDisplay: show(a.exposure),
    assumedDecimals: a.decimals === null,
    expiryDisplay: open ? describeExpiry(a.expiry) : null,
    fix: open ? REVOKE_FIX : null,
  };
}

function lowHeadline(classic) {
  const extras = classic.controllers.filter((c) => c.role !== 'master' && c.weight > 0);
  const trustedActors = extras.filter((c) => c.trusted && (c.movesFundsAlone || c.administersAlone));
  if (extras.length === 0) return 'Only your own key can move funds.';
  if (trustedActors.length > 0) return 'Only your own key and signers you marked as trusted can move funds.';
  return 'No extra key can move funds without your master key.';
}

/** "24 hours" or "3 days": how far back the scan could look. */
export function scanWindow(discovery) {
  const h = discovery.windowHours;
  return h >= 48 ? `${Math.round(h / 24)} days` : `${h} hour${h === 1 ? '' : 's'}`;
}

export function buildReport({
  network, classic, allowances = [], allowancesChecked = false, notes = [], discovery = { ran: false },
}) {
  const items = [];
  if (classic) {
    for (const w of classic.warnings) {
      items.push({ severity: w.severity, text: w.message });
    }
  }
  for (const a of allowances) {
    if (a.severity !== 'info') {
      items.push({ severity: a.severity, text: allowanceHeadline(a) });
    }
  }
  items.sort((x, y) => SEVERITY_ORDER.indexOf(y.severity) - SEVERITY_ORDER.indexOf(x.severity));

  const top = items[0];
  const topRank = top ? SEVERITY_ORDER.indexOf(top.severity) : -1;
  let level = 'low';
  if (topRank >= SEVERITY_ORDER.indexOf('critical')) level = 'critical';
  else if (topRank >= SEVERITY_ORDER.indexOf('high')) level = 'high';
  else if (topRank >= SEVERITY_ORDER.indexOf('medium')) level = 'medium';

  const unreadable = allowances.filter((a) => a.status === 'unknown');
  const scanned = discovery.ran && discovery.ok;
  let headline;
  if (level === 'low') {
    headline = lowHeadline(classic);
    if (!allowancesChecked) {
      headline += ' Token allowances were not checked.';
    } else if (unreadable.length > 0) {
      headline += ` ${unreadable.length} of ${allowances.length} allowance check(s) could not be read.`;
    } else if (scanned && allowances.length === 0) {
      headline += ` No approvals made by this account were found in the last ${scanWindow(discovery)}.`
        + ' Older approvals were not searched.';
    } else if (allowances.every((a) => a.status === 'none')) {
      headline += scanned
        ? ` None of the ${allowances.length} token and spender pair(s) checked has an open allowance.`
          + ` Approvals older than the last ${scanWindow(discovery)} were not searched.`
        : ` None of the ${allowances.length} token and spender pair(s) you asked about has an open allowance.`
          + ' Spenders you did not list were not checked.';
    }
  } else {
    headline = top.text;
  }

  const allNotes = [...notes];
  if (unreadable.length > 0) {
    allNotes.push(`${unreadable.length} allowance check(s) could not be read; the JSON output has the errors.`);
  }
  if (allowances.some((a) => a.decimals === null)) {
    allNotes.push('Some token decimals could not be read, so amounts assume 7 decimals.');
  }
  if (scanned) {
    allNotes.push(
      `Looked for approvals made by this account in the last ${scanWindow(discovery)}, as far back as this RPC server keeps events.`
      + ' An older approval is not found; list its token and spender to check it directly.',
    );
    if (discovery.newSpenders > 0) {
      allNotes.push(`${discovery.newSpenders} spender(s) you did not list were found by that scan.`);
    }
    if (discovery.truncated || discovery.notRead > 0) {
      allNotes.push('The scan stopped early because this account made many approvals, so some were not checked.');
    }
  } else if (discovery.ran) {
    allNotes.push(`The scan for spenders you did not list failed (${discovery.error}).`
      + (allowancesChecked ? ' Only the pairs you listed were checked.' : ''));
  } else if (allowancesChecked) {
    allNotes.push('Only the token and spender pairs you listed were checked; the scan for other spenders was not run.');
  }
  if (allowances.some((a) => a.errors.some((e) => e.method === 'expiry'))) {
    allNotes.push('For some allowances the expiry could not be read.');
  }

  const decoratedClassic = classic
    ? {
        ...classic,
        exposed: classic.exposed.map((e) => ({
          ...e,
          amountDisplay: formatUnits(e.amount),
          spendableDisplay: formatUnits(e.spendable),
        })),
      }
    : null;

  const decoratedAllowances = allowances.map(decorateAllowance);

  return {
    network,
    accountId: classic ? classic.accountId : null,
    verdict: { level, label: LABELS[level], headline },
    worstCase: buildWorstCase(decoratedClassic, decoratedAllowances),
    classic: decoratedClassic,
    allowances: decoratedAllowances,
    discovery,
    notes: allNotes,
  };
}

const ROLE_LABELS = {
  master: 'master key',
  ed25519: 'extra signer',
  sha256_hash: 'hash(x) signer',
  preauth_tx: 'pre-authorized tx',
  signed_payload: 'signed-payload signer',
  unknown: 'unknown signer',
};

function controllerLine(c) {
  const label = c.role === 'master' ? ROLE_LABELS.master : (ROLE_LABELS[c.type] ?? ROLE_LABELS.unknown);
  let ability;
  if (c.weight === 0) ability = 'disabled (weight 0)';
  else if (c.movesFundsAlone) ability = 'can move funds alone';
  else ability = 'needs others to move funds';
  if (c.role !== 'master' && c.administersAlone) ability += ', can change signers alone';
  if (c.trusted) ability += ' (trusted)';
  return `  • ${short(c.key)}  ${label}, weight ${c.weight}: ${ability}`;
}

function allowanceLine(a) {
  const name = tokenName(a);
  if (a.status === 'unknown') {
    return `  • ${name} → ${short(a.spender)}: could not be read`;
  }
  if (a.status === 'none') {
    return `  • ${name} → ${short(a.spender)}: no allowance`;
  }
  const d = decimalsOf(a);
  const parts = [`allowance ${formatUnits(a.allowance, d)}`];
  if (a.balance !== null) parts.push(`balance ${formatUnits(a.balance, d)}`);
  const found = a.source === 'scan' ? ', found by scan' : '';
  return `  • ${name} → ${short(a.spender)}: can pull ${formatUnits(a.exposure, d)} ${name} (${parts.join(', ')}), ${describeExpiry(a.expiry)} [${a.severity}${found}]`;
}

export function renderText(report) {
  const lines = [];
  lines.push(`BLAST RADIUS  ${short(report.accountId)}  (${report.network})`);
  lines.push('');
  lines.push(report.verdict.label);
  lines.push(report.verdict.headline);

  if (report.worstCase.length > 0) {
    lines.push('');
    lines.push('Worst case if a key or spender below leaks');
    for (const row of report.worstCase) {
      lines.push(`  • ${short(row.key)}  ${row.label}: up to ${row.amount}, ${row.until}`);
    }
    lines.push('  Amounts from a signature and from an allowance can overlap; they are not added together.');
  }

  if (report.classic) {
    const c = report.classic;
    lines.push('');
    lines.push('Who can move funds');
    lines.push(`  Payments need signature weight ${c.needToMove}. Thresholds: low ${c.thresholds.low}, medium ${c.thresholds.med}, high ${c.thresholds.high}.`);
    for (const controller of c.controllers) lines.push(controllerLine(controller));
    if (c.fundsLocked) {
      lines.push('  No combination of signers can send payments.');
    } else if (c.minSignersToMove > 1) {
      lines.push(`  At least ${c.minSignersToMove} signers must agree to send a payment.`);
    }

    lines.push('');
    lines.push('What is exposed');
    if (c.exposed.length === 0) {
      lines.push('  • nothing held');
    }
    for (const e of c.exposed) {
      if (e.asset === 'native') {
        lines.push(`  • XLM: ${e.amountDisplay} (spendable ${e.spendableDisplay})`);
      } else if (e.asset.startsWith('pool:')) {
        lines.push(`  • liquidity pool shares: ${e.amountDisplay}`);
      } else {
        lines.push(`  • ${e.code} (${short(e.issuer)}): ${e.amountDisplay}`);
      }
    }
  }

  if (report.allowances.length > 0) {
    lines.push('');
    lines.push('Token allowances (spenders who can pull funds without signing)');
    for (const a of report.allowances) lines.push(allowanceLine(a));
    if (report.allowances.some((a) => a.fix)) lines.push(`  ${REVOKE_FIX}`);
  }

  if (report.classic && report.classic.warnings.length > 0) {
    lines.push('');
    lines.push('Warnings');
    const ordered = [...report.classic.warnings].sort(
      (x, y) => SEVERITY_ORDER.indexOf(y.severity) - SEVERITY_ORDER.indexOf(x.severity),
    );
    for (const w of ordered) {
      lines.push(`  [${w.severity.toUpperCase()}] ${w.message}`);
      if (w.fix) lines.push(`      Fix: ${w.fix}`);
    }
  }

  if (report.notes.length > 0) {
    lines.push('');
    lines.push('Notes');
    for (const note of report.notes) lines.push(`  - ${note}`);
  }

  return lines.join('\n');
}

/** JSON.stringify that survives BigInt (written as base-unit strings). */
export function renderJson(report) {
  return JSON.stringify(
    report,
    (key, value) => (typeof value === 'bigint' ? value.toString() : value),
    2,
  );
}
