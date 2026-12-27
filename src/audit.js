// The audit pipeline, shared by the command line and the web page.
// Network access is passed in (`server`, `call`) so it can be faked in tests.

import { toStroops } from './amounts.js';
import {
  analyzeAllowance, makeSimulatingCaller, readTokenAllowance, tokenContractId,
} from './allowance.js';
import { DEFAULT_BASE_RESERVE, analyzeClassic, normalizeAccount } from './classic.js';
import { discoverApprovals } from './discover.js';
import { fetchAccount, fetchTrustline, parseClassicAsset } from './ledger.js';
import { buildReport } from './report.js';

/**
 * Audits one account and returns the report object.
 *
 * Give either `account` (a G... address, read from `server`) or `raw` (an
 * already-loaded account, from a saved file). `onNetwork` is called just before
 * the first request to the network, so callers can tell a network failure from
 * bad input. Set `discover` to also look for spenders that were not listed
 * (needs a live `server`; a saved file has nothing to scan).
 */
export async function runAudit({
  server = null, call = null, networkName, passphrase,
  account = null, raw = null,
  tokens = [], spenders = [], trusted = [], baseReserve = null,
  discover = false, // also scan recent approvals for spenders that were not listed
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

  // Spenders the user did not list: recent approvals found on the RPC server.
  let discovery = null;
  if (discover && !fromFile && server) {
    onNetwork();
    discovery = await discoverApprovals({ server, owner: classic.accountId });
  }

  // Allowances: every listed token against every listed spender, then the
  // pairs the scan found that were not listed.
  const pairs = planPairs({ tokens, spenders, discovery, passphrase });
  const allowances = [];
  if (pairs.length > 0) {
    onNetwork();
    const caller = call ?? makeSimulatingCaller(server, passphrase);
    for (const pair of pairs) {
      const read = await readTokenAllowance({
        call: caller,
        networkPassphrase: passphrase,
        token: pair.token,
        owner: classic.accountId,
        spender: pair.spender,
        server,
        knownExpiry: pair.approval && discovery?.window
          ? { liveUntilLedger: pair.approval.liveUntilLedger, latestLedger: discovery.window.latestLedger }
          : null,
      });
      allowances.push({
        ...analyzeAllowance(read),
        source: pair.source,
        lastApproval: pair.approval
          ? { ledger: pair.approval.ledger, closedAt: pair.approval.closedAt, txHash: pair.approval.txHash }
          : null,
      });
    }
  }

  const report = buildReport({
    network: networkName,
    classic,
    allowances,
    allowancesChecked: spenders.length > 0 || Boolean(discovery?.ok),
    notes,
    discovery: summarizeDiscovery(discovery, pairs),
  });
  // The account's current sequence number, so a fix can be built from this report.
  return { ...report, sequence: data.sequence ?? null };
}

/** At most this many scan-found pairs are read, newest first, to keep requests few. */
export const MAX_FOUND_PAIRS = 25;

/** The token to read for a pair found by the scan: the most readable spec that maps to its contract. */
function specForFound(found, passphrase) {
  if (found.tokenId === tokenContractId('native', passphrase)) return 'native';
  if (found.asset && found.asset !== 'native') {
    try {
      if (tokenContractId(found.asset, passphrase) === found.tokenId) return found.asset;
    } catch {
      // not a CODE:ISSUER name; use the contract id
    }
  }
  return found.tokenId;
}

/** Listed pairs first, then pairs only the scan found. */
function planPairs({ tokens, spenders, discovery, passphrase }) {
  const pairs = [];
  const byKey = new Map();
  for (const token of tokens) {
    const tokenId = tokenContractId(token, passphrase);
    for (const spender of spenders) {
      const pair = { token, spender, source: 'listed', approval: null };
      pairs.push(pair);
      byKey.set(`${tokenId}|${spender}`, pair);
    }
  }
  let extra = 0;
  for (const found of discovery?.ok ? discovery.found : []) {
    const existing = byKey.get(`${found.tokenId}|${found.spender}`);
    if (existing) {
      existing.source = 'both';
      existing.approval = found;
    } else if (extra < MAX_FOUND_PAIRS) {
      extra += 1;
      pairs.push({ token: specForFound(found, passphrase), spender: found.spender, source: 'scan', approval: found });
    }
  }
  return pairs;
}

/** What the report says about the scan; no BigInt, safe for JSON. */
function summarizeDiscovery(discovery, pairs) {
  if (!discovery) return { ran: false };
  const scanOnly = pairs.filter((p) => p.source === 'scan').length;
  return {
    ran: true,
    ok: discovery.ok,
    error: discovery.error,
    windowHours: discovery.window?.approxHours ?? null,
    oldestLedger: discovery.window?.oldestLedger ?? null,
    latestLedger: discovery.window?.latestLedger ?? null,
    eventsSeen: discovery.eventsSeen ?? 0,
    approvalsSeen: discovery.found.length,
    newSpenders: scanOnly,
    notRead: Math.max(0, discovery.found.length - pairs.filter((p) => p.approval).length),
    truncated: discovery.truncated,
  };
}
