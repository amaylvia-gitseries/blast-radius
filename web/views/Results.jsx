import { useState } from 'react';
import { Badge, Button, Card, Link, Notification, Textarea } from '@stellar/design-system';

import { short } from '../../src/amounts.js';
import { SEVERITY_ORDER } from '../../src/classic.js';
import { removableSigners, revocableAllowances } from '../../src/fix.js';
import { renderJson, scanWindow } from '../../src/report.js';
import { DataTable, Radius, withAddresses } from '../components.jsx';

const VERDICT = {
  critical: { title: 'Critical', variant: 'error' },
  high: { title: 'High risk', variant: 'error' },
  medium: { title: 'Caution', variant: 'warning' },
  low: { title: 'Nothing flagged', variant: 'success' },
};

const SEVERITY_WORDS = { critical: 'Critical', high: 'High', medium: 'Medium', info: 'Information' };
const BADGE = { critical: 'error', high: 'warning', medium: 'tertiary', info: 'secondary' };
const capitalise = (text) => text.charAt(0).toUpperCase() + text.slice(1);

const mono = (key) => ({ text: short(key), mono: true, title: key });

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
    return [mono(c.key), role, { text: String(c.weight), num: true }, { text: can, tone }];
  });
}

function exposureRows(classic) {
  return classic.exposed.map((e) => {
    if (e.asset === 'native') return ['XLM', { text: e.amountDisplay, num: true }, { text: e.spendableDisplay, num: true }];
    if (e.asset.startsWith('pool:')) return ['Liquidity pool shares', { text: e.amountDisplay, num: true }, '-'];
    return [{ text: `${e.code} (${short(e.issuer)})`, title: e.issuer }, { text: e.amountDisplay, num: true }, '-'];
  });
}

const SOURCE_WORDS = { listed: 'You listed it', scan: 'Found by scan', both: 'Listed, and found' };

function allowanceRows(report) {
  return report.allowances.map((a) => {
    const token = a.symbol ?? short(a.tokenId);
    const source = SOURCE_WORDS[a.source] ?? '-';
    if (a.status === 'unknown') return [token, mono(a.spender), '-', '-', '-', { text: 'Could not be read', tone: 'medium' }, source];
    if (a.status === 'none') return [token, mono(a.spender), '0', '-', '-', 'No allowance', source];
    return [
      token, mono(a.spender), a.allowanceDisplay, a.exposureDisplay, a.expiryDisplay,
      { text: SEVERITY_WORDS[a.severity] ?? a.severity, tone: a.severity === 'info' ? 'trusted' : a.severity },
      source,
    ];
  });
}

function Overview({ report }) {
  const classic = report.classic;
  const worst = report.worstCase.map((row) => [mono(row.key), { text: capitalise(row.label), tone: row.severity }, row.amount, row.until]);
  const findings = classic
    ? [...classic.warnings].sort((x, y) => SEVERITY_ORDER.indexOf(y.severity) - SEVERITY_ORDER.indexOf(x.severity))
    : [];
  return (
    <div className="stack">
      {worst.length > 0 && (
        <section>
          <h2>Worst case if a key or spender leaks</h2>
          <p className="muted">The most each one could take, and for how long. A signature and an allowance can reach the same funds, so the rows overlap and are not added together.</p>
          <DataTable id="worst" columns={['Key or spender', 'Power', 'Could take', 'For how long']} rows={worst} />
        </section>
      )}
      <section className="radius-section">
        <h2>Who is closest to the money</h2>
        <Radius report={report} />
      </section>
      <section>
        <h2>Warnings and fixes</h2>
        {findings.length === 0
          ? <p>No warnings for the account itself.</p>
          : (
            <ul className="findings">
              {findings.map((w, i) => (
                <li key={i}>
                  <Badge variant={BADGE[w.severity] ?? 'secondary'} size="sm">{SEVERITY_WORDS[w.severity] ?? w.severity}</Badge>
                  <p>{withAddresses(w.message)}</p>
                  {w.fix && <p className="muted"><strong>Fix:</strong> {withAddresses(w.fix)}</p>}
                </li>
              ))}
            </ul>
          )}
      </section>
      {report.notes.length > 0 && (
        <section>
          <h2>Notes</h2>
          <ul className="notes">{report.notes.map((n, i) => <li key={i}>{n}</li>)}</ul>
        </section>
      )}
    </div>
  );
}

function Keys({ report }) {
  const classic = report.classic;
  if (!classic) return <p>No account data in this report.</p>;
  return (
    <div className="stack">
      <section>
        <h2>Who can move funds</h2>
        <p className="muted">
          Payments need a combined signature weight of {classic.needToMove}. Thresholds: low {classic.thresholds.low}, medium {classic.thresholds.med}, high {classic.thresholds.high}. Changing signers needs {classic.needToAdminister}.
        </p>
        <DataTable id="keys" columns={['Key', 'Role', 'Weight', 'What it can do']} rows={controllerRows(classic)} />
        {classic.fundsLocked && <p className="muted">No combination of signers can send payments from this account.</p>}
        {!classic.fundsLocked && classic.minSignersToMove > 1 && <p className="muted">At least {classic.minSignersToMove} signers must agree to send a payment.</p>}
      </section>
      <section>
        <h2>What is exposed</h2>
        <p className="muted">Spendable XLM is the balance minus the network reserve and open offers.</p>
        <DataTable id="exposed" columns={['Asset', 'Balance', 'Spendable']} rows={exposureRows(classic)} emptyMessage="This account holds nothing." />
      </section>
    </div>
  );
}

function Allowances({ report }) {
  const scan = report.discovery ?? { ran: false };
  const scanned = scan.ran && scan.ok;
  const lookback = scanned ? `the last ${scanWindow(scan)}` : null;

  if (report.allowances.length === 0) {
    return (
      <div className="stack">
        <h2>Token allowances</h2>
        {scanned && <p>The scan found no approvals made by this account in {lookback}, so there is no allowance to show.</p>}
        {scan.ran && !scan.ok && <p>The scan for approvals failed ({scan.error}). To check a spender yourself, add its token and address under "Token allowances and trusted keys" in the form above and run the audit again.</p>}
        {!scan.ran && <p>No token and spender pairs were listed, so no allowances were checked. Add them under "Token allowances and trusted keys" in the form above and run the audit again.</p>}
        <p className="muted">
          An allowance lets a spender pull tokens later without asking the owner to sign again. It can be read directly only for a named token and spender.
          {scanned && ' The scan only reaches as far back as the RPC server keeps events, so an older approval is found only if you list its token and spender.'}
        </p>
      </div>
    );
  }
  return (
    <div className="stack">
      <section>
        <h2>Token allowances</h2>
        <p className="muted">
          A spender with an allowance can pull tokens later without asking the owner to sign again.
          {scanned
            ? ` Besides the pairs you listed, the scan looked at approvals made by this account in ${lookback}, as far back as the RPC server keeps events. An older approval is found only if you list its token and spender.`
            : ' Only the pairs you listed were checked.'}
        </p>
        {scan.ran && !scan.ok && <Notification variant="warning" title="The scan for other spenders failed">{scan.error}. Only the pairs you listed were checked.</Notification>}
        <DataTable id="allowances" columns={['Token', 'Spender', 'Allowance', 'Can pull', 'Expiry', 'Status', 'How found']} rows={allowanceRows(report)} />
        {report.allowances.some((a) => a.fix) && <p className="muted">To revoke an allowance, call approve on the token as the owner with amount 0 and expiration ledger 0.</p>}
      </section>
    </div>
  );
}

function Fix({ report, buildFix, isExample }) {
  const [state, setState] = useState({ status: 'idle' });
  const fixable = removableSigners(report).length + revocableAllowances(report).length;

  if (isExample || !buildFix || !report.sequence) {
    return (
      <div className="stack">
        <h2>Fix it</h2>
        <p>Fixes are built for live accounts. Saved examples have no sequence number to build a transaction from. Run the audit on a real testnet or mainnet address to get unsigned transactions.</p>
      </div>
    );
  }
  if (fixable === 0) {
    return (
      <div className="stack">
        <h2>Fix it</h2>
        <p>Nothing to fix in what was checked.</p>
      </div>
    );
  }

  const build = async () => {
    setState({ status: 'loading' });
    try {
      setState({ status: 'done', steps: await buildFix() });
    } catch (error) {
      setState({ status: 'error', message: error.message });
    }
  };

  return (
    <div className="stack">
      <section>
        <h2>Fix it</h2>
        <p className="muted">This builds unsigned transactions that remove the risky signers and revoke the open allowances. You sign them yourself. This app never sees a secret key and sends nothing.</p>
        <Button variant="primary" size="md" onClick={build} isLoading={state.status === 'loading'} disabled={state.status === 'loading'}>
          {state.status === 'done' ? 'Build again' : 'Build fix transactions'}
        </Button>
      </section>
      <div aria-live="polite">
        {state.status === 'error' && <Notification variant="error" title="The fix could not be built">{state.message}</Notification>}
        {state.status === 'done' && state.steps.length === 0 && <p>Nothing to fix in what was checked.</p>}
        {state.status === 'done' && state.steps.length > 0 && (
          <div className="stack">
            <p className="muted">
              Sign and submit in this order. In <Link href="https://lab.stellar.org/" target="_blank" rel="noopener noreferrer">Stellar Lab</Link>, choose Transaction, then Sign, paste the transaction, sign with your own key or wallet, then submit.
            </p>
            {state.steps.map((step, i) => (
              <Card key={step.id ?? i}>
                <div className="stack tight">
                  <h3>{i + 1}. {step.title}</h3>
                  <p className="muted">{step.detail} Needs signature weight {step.requiredWeight}.</p>
                  <Textarea id={`xdr-${i}`} fieldSize="md" label="Unsigned transaction (XDR)" readOnly rows={4} value={step.xdr} onChange={() => {}} hasCopyButton />
                </div>
              </Card>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

function Json({ report }) {
  return (
    <div className="stack">
      <h2>Report as JSON</h2>
      <Textarea id="report-json" fieldSize="md" label="Full report" readOnly rows={16} value={renderJson(report)} onChange={() => {}} hasCopyButton />
    </div>
  );
}

export default function Results({ report, buildFix, permalink, isExample, initialTab = 'overview' }) {
  const [tab, setTab] = useState(initialTab);
  const [copied, setCopied] = useState(false);
  const level = VERDICT[report.verdict.level] ?? { title: report.verdict.label, variant: 'warning' };
  const where = report.network === 'from file' ? 'a saved example, not the live network' : report.network;

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(permalink);
      setCopied(true);
      setTimeout(() => setCopied(false), 2200);
    } catch {
      window.prompt('Copy this link', permalink);
    }
  };

  const tabs = [
    { id: 'overview', label: 'Overview' },
    { id: 'keys', label: 'Keys and balances' },
    { id: 'allowances', label: `Allowances${report.allowances.length ? ` (${report.allowances.length})` : ''}` },
    { id: 'fix', label: 'Fix' },
    { id: 'json', label: 'JSON' },
  ];

  return (
    <section className="results" aria-label="Audit result">
      <Notification variant={level.variant} title={level.title} isFilled>
        <span className="verdict-headline">{withAddresses(report.verdict.headline)}</span>
      </Notification>
      <p className="verdict-meta">
        <span className="mono">{report.accountId}</span> on {where}
        {permalink && (
          <Button variant="tertiary" size="sm" onClick={copyLink}>{copied ? 'Copied' : 'Copy link to this result'}</Button>
        )}
      </p>

      <div className="tabs" role="tablist" aria-label="Report sections">
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            id={`tab-${t.id}`}
            aria-selected={tab === t.id}
            aria-controls={`panel-${t.id}`}
            className={`tab${tab === t.id ? ' is-active' : ''}`}
            onClick={() => setTab(t.id)}
          >
            {t.label}
          </button>
        ))}
      </div>
      <div role="tabpanel" id={`panel-${tab}`} aria-labelledby={`tab-${tab}`} className="tab-panel">
        {tab === 'overview' && <Overview report={report} />}
        {tab === 'keys' && <Keys report={report} />}
        {tab === 'allowances' && <Allowances report={report} />}
        {tab === 'fix' && <Fix report={report} buildFix={buildFix} isExample={isExample} />}
        {tab === 'json' && <Json report={report} />}
      </div>
      <p className="muted small">Nothing flagged is not a guarantee. The tool only sees what it was pointed at. Limits are listed in the README.</p>
    </section>
  );
}
