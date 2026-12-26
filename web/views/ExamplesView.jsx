import { useEffect, useState } from 'react';
import { Badge, Button, Card, Link, Loader } from '@stellar/design-system';
import { StrKey } from '@stellar/stellar-sdk';

import { EXAMPLES, EXPLORER_TX } from '../audit-client.js';
import { DataTable } from '../components.jsx';
import { REPO, go } from '../nav.js';

const LEVEL_BADGE = { critical: 'error', high: 'warning', medium: 'tertiary', low: 'success', none: 'success' };

function ProofTable({ proof }) {
  const agent = proof.accounts?.agent;
  const rows = proof.steps.map((step) => {
    const hashOk = /^[0-9a-f]{64}$/i.test(step.hash ?? '');
    const accountOk = StrKey.isValidEd25519PublicKey(step.account ?? '');
    const query = new URLSearchParams({ account: step.account ?? '', network: 'testnet' });
    if (agent && StrKey.isValidEd25519PublicKey(agent)) { query.append('token', 'native'); query.append('spender', agent); }
    return [
      step.title,
      step.description,
      {
        mono: true,
        text: hashOk
          ? <Link href={`${EXPLORER_TX}${step.hash}`} target="_blank" rel="noopener noreferrer">{`${step.hash.slice(0, 8)}...${step.hash.slice(-6)}`}</Link>
          : '-',
      },
      accountOk ? { text: <Link href={`#/audit?${query}`}>Audit this account</Link> } : '-',
    ];
  });
  return <DataTable id="proof" columns={['Step', 'What happened', 'Transaction', 'Audit']} rows={rows} />;
}

export default function ExamplesView() {
  const [proof, setProof] = useState({ status: 'loading' });

  useEffect(() => {
    let cancelled = false;
    fetch('assets/proof.json', { cache: 'no-cache' })
      .then((r) => (r.ok ? r.json() : null))
      .catch(() => null)
      .then((data) => {
        if (cancelled) return;
        const ok = data && Array.isArray(data.steps) && data.steps.length > 0;
        setProof(ok ? { status: 'done', data } : { status: 'none' });
      });
    return () => { cancelled = true; };
  }, []);

  return (
    <div className="stack page">
      <header>
        <h1>Examples</h1>
        <p className="muted lead">Try a report without an address, then check the transactions behind a live testnet run.</p>
      </header>

      <section className="stack tight">
        <h2>Saved accounts</h2>
        <p className="muted">These run from files in this app, not from the live network. The addresses are samples.</p>
        <div className="card-grid">
          {Object.entries(EXAMPLES).map(([name, ex]) => (
            <Card key={name}>
              <div className="stack tight">
                <h3>{ex.title}</h3>
                <p className="muted">{ex.description}</p>
                <div><Button variant="secondary" size="md" onClick={() => go('/audit', `example=${name}`)}>Open this report</Button></div>
              </div>
            </Card>
          ))}
        </div>
      </section>

      <section className="stack tight">
        <h2>Testnet record</h2>
        {proof.status === 'loading' && <div className="loading"><Loader size="2rem" /> <span>Loading the record...</span></div>}
        {proof.status === 'none' && (
          <Card variant="secondary">
            <div className="stack tight">
              <p><strong>No testnet run is recorded yet.</strong></p>
              <p className="muted">Running <span className="mono">npm run demo</span> creates accounts on Stellar testnet and writes every transaction hash here. See the <Link href={`${REPO}#readme`} target="_blank" rel="noopener noreferrer">README</Link>.</p>
            </div>
          </Card>
        )}
        {proof.status === 'done' && (
          <>
            <p className="muted">
              Real accounts created on Stellar testnet. Recorded {proof.data.generatedAt ? `at ${proof.data.generatedAt}` : ''}. Each transaction opens in a public block explorer, and each account can be audited live.
            </p>
            {proof.data.audits && (
              <p className="proof-verdicts">
                <span>Before the fix</span> <Badge variant={LEVEL_BADGE[proof.data.audits.before?.level] ?? 'secondary'} size="md">{proof.data.audits.before?.label ?? 'unknown'}</Badge>
                <span>After the fix</span> <Badge variant={LEVEL_BADGE[proof.data.audits.after?.level] ?? 'secondary'} size="md">{proof.data.audits.after?.label ?? 'unknown'}</Badge>
              </p>
            )}
            <ProofTable proof={proof.data} />
            <p className="muted small">Testnet is reset from time to time, so the accounts may disappear later. The hashes stay in explorers that keep history. <span className="mono">npm run demo</span> makes a fresh record.</p>
          </>
        )}
      </section>
    </div>
  );
}
