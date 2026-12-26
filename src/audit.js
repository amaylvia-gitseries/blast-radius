// The audit pipeline, shared by the command line and the web page.
// Network access is passed in (`server`, `call`) so it can be faked in tests.

import { toStroops } from './amounts.js';
import { analyzeAllowance, makeSimulatingCaller, readTokenAllowance } from './allowance.js';
import { DEFAULT_BASE_RESERVE, analyzeClassic, normalizeAccount } from './classic.js';
import { fetchAccount, fetchTrustline, parseClassicAsset } from './ledger.js';
import { buildReport } from './report.js';

/**
 * Audits one account and returns the report object.
 *
 * Give either `account` (a G... address, read from `server`) or `raw` (an
 * already-loaded account, from a saved file). `onNetwork` is called just before
 * the first request to the network, so callers can tell a network failure from
 * bad input.
 */
export async function runAudit({
  server = null, call = null, networkName, passphrase,
  account = null, raw = null,
  tokens = [], spenders = [], trusted = [], baseReserve = null,
  onNetwork = () => {},
}) {
  const fromFile = raw !== null;
  const notes = [];

  let data = raw;
  if (!fromFile) {
    onNetwork();
    data = await fetchAccount(server, account);
  }

  // Trustlines for the classic assets the user named (shows clawback flags).
  const accountId = data.account_id ?? data.id;
  if (!fromFile) {
    const trustlines = [];
    for (const token of tokens) {
      if (!parseClassicAsset(token)) continue;
      const line = await fetchTrustline(server, accountId, token);
      if (line) trustlines.push(line);
      else notes.push(`No trustline for ${token} on this account.`);
    }
    data = { ...data, trustlines };
  } else if (tokens.some((t) => parseClassicAsset(t))) {
    notes.push('Trustline details are not read from a file; only the file\'s own balances are shown.');
  }

  const reserve = baseReserve === null ? DEFAULT_BASE_RESERVE : toStroops(baseReserve);
  const classic = analyzeClassic(normalizeAccount(data), { trusted, baseReserve: reserve });

  // Allowances: every token against every spender.
  const allowances = [];
  if (spenders.length > 0) {
    onNetwork();
    const caller = call ?? makeSimulatingCaller(server, passphrase);
    for (const token of tokens) {
      for (const spender of spenders) {
        const read = await readTokenAllowance({
          call: caller, networkPassphrase: passphrase, token, owner: classic.accountId, spender, server,
        });
        allowances.push(analyzeAllowance(read));
      }
    }
  }

  const report = buildReport({
    network: networkName,
    classic,
    allowances,
    allowancesChecked: spenders.length > 0,
    notes,
  });
  // The account's current sequence number, so a fix can be built from this report.
  return { ...report, sequence: data.sequence ?? null };
}
