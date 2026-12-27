import { useEffect, useState } from 'react';
import { Layout, ThemeSwitch } from '@stellar/design-system';

import AuditView from './views/AuditView.jsx';
import ExamplesView from './views/ExamplesView.jsx';
import { REPO } from './nav.js';

function parseHash() {
  const raw = window.location.hash.replace(/^#/, '') || '/audit';
  const [path, query = ''] = raw.split('?');
  return { path, params: new URLSearchParams(query) };
}

const NAV = [
  { path: '/audit', label: 'Audit' },
  { path: '/examples', label: 'Examples' },
];

export default function App() {
  const [route, setRoute] = useState(parseHash);
  useEffect(() => {
    const onChange = () => setRoute(parseHash());
    window.addEventListener('hashchange', onChange);
    return () => window.removeEventListener('hashchange', onChange);
  }, []);

  const active = route.path === '/examples' ? '/examples' : '/audit';
  useEffect(() => {
    document.title = active === '/examples' ? 'Examples | Blast Radius' : 'Audit | Blast Radius';
    window.scrollTo(0, 0);
  }, [active]);

  return (
    <>
      <a className="skip-link" href="#main">Skip to content</a>
      <div className="Layout__header">
        <Layout.Inset>
          <div className="Layout__header--left">
            <a className="brand" href="#/audit">Blast Radius</a>
          </div>
          <nav className="Layout__header--center" aria-label="Main">
            {NAV.map((item) => (
              <a
                key={item.path}
                className={`nav-link${active === item.path ? ' is-active' : ''}`}
                href={`#${item.path}`}
                aria-current={active === item.path ? 'page' : undefined}
              >
                {item.label}
              </a>
            ))}
            <a className="nav-link" href={`${REPO}#readme`} rel="noopener">Docs</a>
          </nav>
          <div className="Layout__header--right">
            <ThemeSwitch storageKeyId="stellarTheme:blastRadius" />
          </div>
        </Layout.Inset>
      </div>

      <main id="main">
        <Layout.Content>
          <Layout.Inset>
            {active === '/examples'
              ? <ExamplesView />
              : <AuditView params={route.params} />}
          </Layout.Inset>
        </Layout.Content>
      </main>

      <Layout.Footer hideLegalLinks gitHubLink={REPO} gitHubLabel="Source on GitHub">
        <span>Read-only. Reads public ledger data and never asks for a secret key. An independent project, not affiliated with or endorsed by the Stellar Development Foundation.</span>
      </Layout.Footer>
    </>
  );
}
