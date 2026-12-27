import { useEffect, useState } from 'react';
import { Button, Card, Input, Loader, Notification, Select, Textarea } from '@stellar/design-system';

import {
  EMPTY_FORM, EXAMPLES, NETWORKS, auditExample, auditLive, explainError, formFromValues,
  fromParams, toParams, validate, valuesFromForm,
} from '../audit-client.js';
import { go } from '../nav.js';
import Results from './Results.jsx';

const formFromParams = (params) => (params.get('account') ? formFromValues(fromParams(params)) : EMPTY_FORM);

export default function AuditView({ params }) {
  const [form, setForm] = useState(() => formFromParams(params));
  const [errors, setErrors] = useState({});
  const [run, setRun] = useState({ status: 'idle' });
  const [nonce, setNonce] = useState(0);
  const key = params.toString();

  useEffect(() => {
    let cancelled = false;
    const live = (fn) => (arg) => { if (!cancelled) fn(arg); };

    const example = params.get('example');
    if (example) {
      if (!EXAMPLES[example]) {
        setRun({ status: 'error', error: { title: 'Unknown example', body: 'That saved example does not exist. Pick one from the Examples page.' } });
        return undefined;
      }
      setRun({ status: 'loading' });
      auditExample(example)
        .then(live((report) => setRun({ status: 'done', report, example })))
        .catch(live((error) => setRun({ status: 'error', error: { title: 'The example could not be read', body: error.message } })));
      return () => { cancelled = true; };
    }

    if (!params.get('account')) {
      setRun({ status: 'idle' });
      return undefined;
    }
    const values = fromParams(params);
    setForm(formFromValues(values));
    const found = validate(values);
    setErrors(found);
    if (Object.keys(found).length > 0) {
      setRun({ status: 'idle' });
      return undefined;
    }
    setRun({ status: 'loading' });
    auditLive(values)
      .then(live(({ report, buildFix }) => setRun({ status: 'done', report, buildFix, values })))
      .catch(live((error) => setRun({ status: 'error', error: explainError(error, values) })));
    return () => { cancelled = true; };
  }, [key, nonce]);

  const set = (name) => (event) => setForm((f) => ({ ...f, [name]: event.target.value }));

  const submit = (event) => {
    event.preventDefault();
    const values = valuesFromForm(form);
    const found = validate(values);
    setErrors(found);
    if (Object.keys(found).length > 0) {
      const first = Object.keys(found)[0];
      document.getElementById(first)?.focus();
      return;
    }
    const next = toParams(values);
    if (next.toString() === key) setNonce((n) => n + 1);
    else go('/audit', next.toString());
  };

  const permalink = run.status === 'done' && run.values
    ? `${window.location.origin}${window.location.pathname}#/audit?${toParams(run.values).toString()}`
    : null;
  const mainnet = form.network === 'mainnet';
  const busy = run.status === 'loading';

  return (
    <div className="stack page">
      <header>
        <h1>Audit a Stellar account</h1>
        <p className="muted lead">See who can move or take over its funds, what each key or spender could take, and build the fix.</p>
      </header>

      <form className="audit-form" onSubmit={submit} noValidate>
        <div className="form-grid">
          <Input
            id="account" name="account" fieldSize="md" label="Account address" placeholder="G..."
            value={form.account} onChange={set('account')} autoComplete="off" spellCheck={false}
            error={errors.account} isError={Boolean(errors.account)}
          />
          <Select id="network" name="network" fieldSize="md" label="Network" value={form.network} onChange={set('network')}>
            <option value="testnet">Testnet</option>
            <option value="mainnet">Mainnet</option>
          </Select>
        </div>
        {(mainnet || form.rpc) && (
          <Input
            id="rpc" name="rpc" fieldSize="md" label="RPC server address" placeholder={NETWORKS.testnet.rpc}
            value={form.rpc} onChange={set('rpc')} autoComplete="off" spellCheck={false}
            note={mainnet ? 'Mainnet needs your own RPC address. The Stellar Development Foundation does not run a public one.' : undefined}
            error={errors.rpc} isError={Boolean(errors.rpc)}
          />
        )}
        <details className="advanced" open={Boolean(form.tokens || form.spenders || form.trusted || errors.tokens || errors.spenders || errors.trusted) || undefined}>
          <summary>Token allowances and trusted keys</summary>
          <div className="stack tight">
            <Textarea
              id="tokens" name="tokens" fieldSize="md" label="Tokens" rows={2} value={form.tokens} onChange={set('tokens')}
              note="One per line: native, CODE:ISSUER or a C... contract address."
              error={errors.tokens} isError={Boolean(errors.tokens)}
            />
            <Textarea
              id="spenders" name="spenders" fieldSize="md" label="Spenders to check" rows={2} value={form.spenders} onChange={set('spenders')}
              note="One per line. Every token is checked against every spender. Recent approvals made by this account are also found automatically; list a spender here to check an older one."
              error={errors.spenders} isError={Boolean(errors.spenders)}
            />
            <Textarea
              id="trusted" name="trusted" fieldSize="md" label="Keys that are yours" rows={2} value={form.trusted} onChange={set('trusted')}
              note="Signers you control. They are shown as information, not as a risk."
              error={errors.trusted} isError={Boolean(errors.trusted)}
            />
          </div>
        </details>
        <div className="form-actions">
          <Button type="submit" variant="primary" size="md" isLoading={busy} disabled={busy}>Check account</Button>
        </div>
      </form>

      <div aria-live="polite">
        {run.status === 'loading' && <div className="loading"><Loader size="2rem" /> <span>Reading the ledger...</span></div>}
        {run.status === 'error' && (
          <Notification variant="error" title={run.error.title}>
            {run.error.body}{run.error.detail && <span className="mono detail"> {run.error.detail}</span>}
          </Notification>
        )}
      </div>

      {run.status === 'done' && (
        <Results key={`${key}-${nonce}`} report={run.report} buildFix={run.buildFix} permalink={permalink} isExample={Boolean(run.example)} />
      )}

      {run.status === 'idle' && (
        <Card variant="secondary">
          <div className="stack tight">
            <h2>No address handy?</h2>
            <p className="muted">Open a saved example to see how a report reads. These run from files in this app, not from the live network.</p>
            <div className="example-buttons">
              {Object.entries(EXAMPLES).map(([name, ex]) => (
                <Button key={name} variant="secondary" size="md" onClick={() => go('/audit', `example=${name}`)}>{ex.title}</Button>
              ))}
            </div>
          </div>
        </Card>
      )}
    </div>
  );
}
