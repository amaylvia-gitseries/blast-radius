// Who has power over the account, grouped into four plain levels. The web page
// shows these as four labelled boxes. This file is pure data; it draws nothing.

import { short } from './amounts.js';

/** From the most power to the least. `tone` picks the colour of the box. */
export const LEVELS = [
  {
    id: 'takeover',
    tone: 'critical',
    title: 'Can take over the account',
    note: 'They can change who controls it, including removing the owner.',
  },
  {
    id: 'moves',
    tone: 'high',
    title: 'Can move money alone',
    note: 'One signature from them is enough to send payments.',
  },
  {
    id: 'joint',
    tone: 'quiet',
    title: 'Can act only together with others',
    note: 'Their signature counts, but it is not enough on its own.',
  },
  {
    id: 'pull',
    tone: 'medium',
    title: 'Can pull tokens without signing',
    note: 'They hold a token allowance: up to a set amount, until it expires.',
  },
];

function signerMember(c) {
  let level;
  if (c.administersAlone) level = 0;
  else if (c.movesFundsAlone) level = 1;
  else level = 2;

  let who;
  let tone;
  if (c.role === 'master') {
    who = 'Master key (the owner)';
    tone = 'owner';
  } else if (c.trusted) {
    who = 'Extra signer, marked as yours';
    tone = 'trusted';
  } else {
    who = 'Extra signer';
    tone = LEVELS[level].tone;
  }
  return { level, key: c.key, label: short(c.key), who, tone, detail: `weight ${c.weight}` };
}

function spenderMember(a) {
  const token = a.symbol ?? 'tokens';
  const parts = [`up to ${a.exposureDisplay} ${token}`];
  if (a.expiryDisplay) parts.push(a.expiryDisplay);
  return {
    level: 3,
    key: a.spender,
    label: short(a.spender),
    who: 'Spender',
    tone: a.severity === 'info' ? 'quiet' : a.severity,
    detail: parts.join(', '),
  };
}

/** The four levels, each with the keys and spenders that belong in it. */
export function powerLevels(report) {
  const members = [];
  if (report.classic) {
    for (const c of report.classic.controllers) {
      if (c.weight > 0) members.push(signerMember(c));
    }
  }
  for (const a of report.allowances ?? []) {
    if (a.status !== 'none' && a.status !== 'unknown') members.push(spenderMember(a));
  }
  return LEVELS.map((level, i) => ({
    ...level,
    members: members.filter((m) => m.level === i),
  }));
}

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

/** One sentence per kind of risk, or one sentence saying there is none. */
export function powerSummary(levels) {
  const others = (level) => level.members.filter((m) => m.tone !== 'owner' && m.tone !== 'trusted').length;
  const takeover = others(levels[0]);
  const moves = others(levels[1]);
  const spenders = levels[3].members.length;

  const parts = [];
  if (takeover > 0) {
    parts.push(`${plural(takeover, 'signer', 'signers')} besides the master key can take over this account.`);
  }
  if (moves > 0) {
    parts.push(`${plural(moves, 'signer', 'signers')} besides the master key can move its money alone.`);
  }
  if (spenders > 0) {
    parts.push(`${plural(spenders, 'spender', 'spenders')} can pull tokens without signing.`);
  }
  if (parts.length === 0) {
    return 'Nobody besides the master key can take over this account or move its money alone.';
  }
  return parts.join(' ');
}
