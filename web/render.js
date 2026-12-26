// Draws a report as page content.

import { short } from '../src/amounts.js';
import { SEVERITY_ORDER } from '../src/classic.js';
import { RINGS, layoutRadius, layoutRingNames, radiusModel } from '../src/radius.js';
import { removableSigners, revocableAllowances } from '../src/fix.js';
import { renderJson } from '../src/report.js';
import { h, s } from './dom.js';

const VERDICT_TITLES = {
  critical: 'Critical',
  high: 'High risk',
  medium: 'Caution',
  low: 'Nothing flagged',
};

const SEVERITY_WORDS = {
  critical: 'Critical',
  high: 'High',
  medium: 'Medium',
  info: 'Information',
};

const RING_SHORT_NAMES = ['takes over', 'moves funds alone', 'needs others', 'pulls tokens'];

const ADDRESS = /G[A-Z2-7]{55}/g;

/** Text with full G... addresses shortened (full address on hover). */
function withAddresses(text) {
  const parts = [];
  let last = 0;
  for (const match of text.matchAll(ADDRESS)) {
    parts.push(text.slice(last, match.index));
    parts.push(h('span', { class: 'mono', title: match[0] }, short(match[0])));
    last = match.index + match[0].length;
  }
  parts.push(text.slice(last));
  return parts;
}

function describeTone(node) {
  if (node.tone === 'owner') return 'your own key';
  if (node.tone === 'trusted') return 'a key you marked as trusted';
  if (node.tone === 'quiet') return 'no risk on its own';
  return `${node.tone} risk`;
}

/** The radius picture: the account in the middle, keys placed by power. */
// On a phone the 640-wide picture is shrunk to half size and its text becomes
// unreadable, so narrow screens get a smaller drawing that is shown at full size.
const COMPACT_SIZE = { width: 360, height: 400 };
const narrowScreen = () => typeof window !== 'undefined' && window.innerWidth < 560;

export function drawRadius(report, { size = narrowScreen() ? COMPACT_SIZE : {} } = {}) {
  const model = radiusModel(report);
  const layout = layoutRadius(model, size);
  const { width, height, cx, cy, radii } = layout;

  const svg = s('svg', {
    viewBox: `0 0 ${width} ${height}`,
    role: 'img',
    'aria-label': `Radius diagram. ${model.nodes.length} key or spender placed around the account by how much power it has. The table next to the diagram lists the same information.`,
    focusable: 'false',
  });

  // Rings from the outside in, so inner bands paint over outer ones.
  for (let i = radii.length - 1; i >= 0; i -= 1) {
    svg.append(s('circle', { cx, cy, r: radii[i], class: `ring-band ring-${i}` }));
  }

  // Ring names go on the lower left where no key or label is in the way.
  layoutRingNames(layout, RING_SHORT_NAMES).forEach((spot, i) => {
    svg.append(s('text', { x: spot.x, y: spot.y, class: 'ring-name', 'text-anchor': 'end' }, RING_SHORT_NAMES[i]));
  });

  svg.append(s('circle', { cx, cy, r: 7, class: 'node-owner' }));
  svg.append(s('text', { x: cx, y: cy + 24, class: 'centre-label', 'text-anchor': 'middle' }, 'This account'));

  for (const n of layout.nodes) {
    const title = s('title', null, `${n.kind} ${n.key}: ${describeTone(n)}`);
    let mark;
    if (n.tone === 'critical') {
      mark = s('rect', { x: n.x - 7, y: n.y - 7, width: 14, height: 14, class: 'node-critical' }, title);
    } else if (n.tone === 'high') {
      mark = s('path', { d: `M ${n.x} ${n.y - 9} L ${n.x + 9} ${n.y} L ${n.x} ${n.y + 9} L ${n.x - 9} ${n.y} Z`, class: 'node-high' }, title);
    } else if (n.tone === 'medium') {
      mark = s('path', { d: `M ${n.x} ${n.y - 8} L ${n.x + 8} ${n.y + 6} L ${n.x - 8} ${n.y + 6} Z`, class: 'node-medium' }, title);
    } else {
      mark = s('circle', { cx: n.x, cy: n.y, r: n.tone === 'quiet' ? 5.5 : 6.5, class: `node-${n.tone}` }, title);
    }
    svg.append(mark);
    if (n.labelled) {
      svg.append(s('text', { x: n.labelX, y: n.labelY, class: 'node-label', 'text-anchor': n.labelAnchor }, n.label));
    }
  }
  return svg;
}

export function radiusCaption() {
  return 'Closer to the middle means more power over the account. Red squares can take it over, orange diamonds can move funds or a whole token balance, and amber triangles hold a partial allowance. The table lists each key.';
}

function table(headers, rows, { numeric = [] } = {}) {
  return h('div', { class: 'table-wrap' },
    h('table', { class: 'ruled' },
      h('thead', null, h('tr', null, headers.map((text, i) => h('th', { scope: 'col', class: numeric.includes(i) ? 'num' : null }, text)))),
      h('tbody', null, rows.map((cells) => h('tr', null, cells.map((cell, i) => {
        const opts = cell !== null && typeof cell === 'object' && !(cell instanceof Node) && 'text' in cell ? cell : { text: cell };
        const classes = [numeric.includes(i) ? 'num' : null, opts.mono ? 'mono' : null, opts.tone ? `tone tone-${opts.tone}` : null].filter(Boolean).join(' ');
        return h('td', { class: classes || null, title: opts.title ?? null }, opts.text);
      })))),
    ));
}

function controllerRows(classic) {
  return classic.controllers.map((c) => {
    let role;
    if (c.role === 'master') role = 'Master key (the account itself)';
    else if (c.type === 'sha256_hash') role = 'Hash(x) signer';
    else if (c.type === 'preauth_tx') role = 'Pre-authorized transaction';
    else if (c.type === 'signed_payload') role = 'Signed-payload signer';
    else role = 'Extra signer';

    let can;
    let tone = null;
    if (c.weight === 0) can = 'Disabled (weight 0)';
    else if (c.administersAlone && c.role !== 'master') { can = 'Moves funds and changes signers alone'; tone = c.trusted ? 'trusted' : 'critical'; }
    else if (c.movesFundsAlone) { can = 'Moves funds alone'; tone = c.role === 'master' || c.trusted ? null : 'high'; }
    else can = 'Needs other signers';
    if (c.trusted) can += ' (you marked it as trusted)';

    return [
      { text: short(c.key), mono: true, title: c.key },
      role,
      { text: String(c.weight), },
      { text: can, tone },
    ];
  });
}

function exposureRows(classic) {
  return classic.exposed.map((e) => {
    if (e.asset === 'native') return ['XLM', { text: e.amountDisplay }, { text: e.spendableDisplay }];
    if (e.asset.startsWith('pool:')) return ['Liquidity pool shares', { text: e.amountDisplay }, '-'];
    return [{ text: `${e.code} (${short(e.issuer)})`, title: e.issuer }, { text: e.amountDisplay }, '-'];
  });
}

function allowanceRows(report) {
  return report.allowances.map((a) => {
    const token = a.symbol ?? short(a.tokenId);
    if (a.status === 'unknown') {
      return [token, { text: short(a.spender), mono: true, title: a.spender }, '-', '-', '-', { text: 'Could not be read', tone: 'medium' }];
    }
    if (a.status === 'none') {
      return [token, { text: short(a.spender), mono: true, title: a.spender }, '0', '-', '-', 'No allowance'];
    }
    return [
      token,
      { text: short(a.spender), mono: true, title: a.spender },
      a.allowanceDisplay,
      a.exposureDisplay,
      a.expiryDisplay,
      { text: SEVERITY_WORDS[a.severity] ?? a.severity, tone: a.severity === 'info' ? 'trusted' : a.severity },
    ];
  });
}

const capitalise = (text) => text.charAt(0).toUpperCase() + text.slice(1);

function worstCaseSection(report) {
  if (report.worstCase.length === 0) return null;
  const rows = report.worstCase.map((row) => [
    { text: short(row.key), mono: true, title: row.key },
    { text: capitalise(row.label), tone: row.severity },
    row.amount,
    row.until,
  ]);
  return h('section', { class: 'report-section worst' },
    h('h2', null, 'Worst case if a key or spender leaks'),
    h('p', { class: 'rule-line' }, 'The most each one could take, and for how long. A signature and an allowance can reach the same funds, so the rows overlap and are not added together.'),
    table(['Key or spender', 'Power', 'Could take', 'For how long'], rows));
}

function fixSection(report, buildFix) {
  if (!buildFix || !report.sequence) return null;
  const fixable = removableSigners(report).length + revocableAllowances(report).length;
  if (fixable === 0) return null;

  const result = h('div', { class: 'fix-result', 'aria-live': 'polite' });
  const button = h('button', { type: 'button', class: 'button' }, 'Build fix transactions');
  button.addEventListener('click', async () => {
    button.disabled = true;
    result.replaceChildren(h('p', { class: 'small' }, 'Building the transactions...'));
    try {
      const steps = await buildFix();
      result.replaceChildren(renderFixSteps(steps));
    } catch (error) {
      result.replaceChildren(h('p', { class: 'field-error' }, `The fix could not be built. ${error.message}`));
    } finally {
      button.disabled = false;
    }
  });
  return h('section', { class: 'report-section' },
    h('h2', null, 'Fix it'),
    h('p', { class: 'rule-line' }, 'This builds unsigned transactions that remove the risky signers and revoke the open allowances. You sign them yourself. This page never sees a secret key and sends nothing.'),
    button,
    result);
}

function renderFixSteps(steps) {
  if (steps.length === 0) return h('p', null, 'Nothing to fix in what was checked.');
  const items = steps.map((step) => {
    const box = h('textarea', { class: 'xdr', readonly: true, rows: 4, 'aria-label': `Transaction for: ${step.title}`, spellcheck: 'false' });
    box.value = step.xdr;
    const copy = h('button', { type: 'button', class: 'button quiet' }, 'Copy transaction');
    copy.addEventListener('click', () => copyText(step.xdr, copy, 'Copy transaction'));
    return h('li', null,
      h('p', { class: 'fix-title' }, step.title),
      h('p', { class: 'small' }, `${step.detail} Needs signature weight ${step.requiredWeight}.`),
      box, copy);
  });
  return h('div', null,
    h('ol', { class: 'fix-steps' }, items),
    h('p', { class: 'small' }, 'Sign and submit in this order. In ',
      h('a', { href: 'https://lab.stellar.org/', rel: 'noopener' }, 'Stellar Lab'),
      ', choose Transaction, then Sign, paste the transaction, sign with your own key or wallet, then submit.'));
}

function section(title, ...content) {
  return h('section', { class: 'report-section' }, h('h2', null, title), ...content);
}

/** The whole report. `permalink` is shown as a copyable link when given. */
export function renderReport(report, { permalink = null, buildFix = null } = {}) {
  const level = report.verdict.level;
  const classic = report.classic;

  const verdict = h('header', { class: 'verdict', 'data-level': level },
    h('p', { class: 'verdict-label' }, VERDICT_TITLES[level] ?? report.verdict.label),
    h('p', { class: 'verdict-headline' }, withAddresses(report.verdict.headline)),
    h('p', { class: 'verdict-meta' },
      h('span', { class: 'mono' }, report.accountId),
      ` on ${report.network === 'from file' ? 'a saved example, not the live network' : report.network}`),
  );

  const picture = h('figure', { class: 'radius' }, drawRadius(report), h('figcaption', null, radiusCaption()));

  const who = classic && h('section', { class: 'report-section' },
    h('h2', null, 'Who can move funds'),
    h('p', { class: 'rule-line' },
      `Payments need a combined signature weight of ${classic.needToMove}. Thresholds: low ${classic.thresholds.low}, medium ${classic.thresholds.med}, high ${classic.thresholds.high}. Changing signers needs ${classic.needToAdminister}.`),
    table(['Key', 'Role', 'Weight', 'What it can do'], controllerRows(classic), { numeric: [2] }),
    classic.fundsLocked
      ? h('p', { class: 'small', style: 'margin-top:12px' }, 'No combination of signers can send payments from this account.')
      : (classic.minSignersToMove > 1
        ? h('p', { class: 'small', style: 'margin-top:12px' }, `At least ${classic.minSignersToMove} signers must agree to send a payment.`)
        : null),
  );

  const exposed = classic && section('What is exposed',
    h('p', { class: 'rule-line' }, 'Spendable XLM is the balance minus the network reserve and open offers.'),
    classic.exposed.length === 0
      ? h('p', null, 'This account holds nothing.')
      : table(['Asset', 'Balance', 'Spendable'], exposureRows(classic), { numeric: [1, 2] }),
  );

  const allowances = report.allowances.length > 0 && section('Token allowances',
    h('p', { class: 'rule-line' }, 'A spender with an allowance can pull tokens later without asking the owner to sign again. Only the pairs you listed were checked.'),
    table(['Token', 'Spender', 'Allowance', 'Can pull', 'Expiry', 'Status'], allowanceRows(report), { numeric: [2, 3] }),
    report.allowances.some((a) => a.fix) ? h('p', { class: 'small', style: 'margin-top:12px' }, 'To revoke an allowance, call approve on the token as the owner with amount 0.') : null,
  );

  const findings = [];
  if (classic) {
    const ordered = [...classic.warnings].sort((x, y) => SEVERITY_ORDER.indexOf(y.severity) - SEVERITY_ORDER.indexOf(x.severity));
    for (const w of ordered) {
      findings.push(h('li', { 'data-severity': w.severity },
        h('p', { class: 'what' }, h('strong', null, `${SEVERITY_WORDS[w.severity] ?? w.severity}. `), withAddresses(w.message)),
        w.fix ? h('p', { class: 'fix' }, h('span', null, 'Fix: '), withAddresses(w.fix)) : null,
      ));
    }
  }
  const warnings = section('Warnings and fixes',
    findings.length > 0
      ? h('ul', { class: 'findings' }, findings)
      : h('p', null, 'No warnings for the account itself.'),
  );

  const notes = report.notes.length > 0 && section('Notes', h('ul', { class: 'notes' }, report.notes.map((n) => h('li', null, n))));

  const json = renderJson(report);
  const actions = h('div', { class: 'report-actions' });
  const copyJson = h('button', { type: 'button', class: 'button quiet' }, 'Copy report as JSON');
  copyJson.addEventListener('click', () => copyText(json, copyJson, 'Copy report as JSON'));
  actions.append(copyJson);
  if (permalink) {
    const copyLink = h('button', { type: 'button', class: 'button quiet' }, 'Copy link to this result');
    copyLink.addEventListener('click', () => copyText(permalink, copyLink, 'Copy link to this result'));
    actions.append(copyLink);
  }
  actions.append(h('p', { class: 'small' }, 'Nothing flagged is not a guarantee. The tool only sees what it was pointed at. See the limits page.'));

  return h('article', { class: 'report' },
    verdict,
    worstCaseSection(report),
    h('div', { class: 'report-grid' }, who, picture),
    exposed,
    allowances,
    warnings,
    fixSection(report, buildFix),
    notes,
    actions,
  );
}

async function copyText(text, button, idleLabel) {
  try {
    await navigator.clipboard.writeText(text);
    button.textContent = 'Copied';
  } catch {
    button.textContent = 'Copy failed. Select the text from the URL bar instead.';
  }
  setTimeout(() => { button.textContent = idleLabel; }, 2200);
}
