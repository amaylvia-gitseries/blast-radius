// Finds spenders the user did not list, by reading the account's recent
// `approve` events from the RPC server.
//
// This is a window, not a full history: an RPC server only keeps recent events
// (about 24 hours by default, at most 7 days). An approval made before that is
// not found here; it can still be checked by listing the token and spender.
// Nothing in this file throws on a network or RPC failure: a failed scan is
// returned as { ok: false, error } so the rest of the audit still runs.

import { Address, scValToNative, xdr } from '@stellar/stellar-sdk';

const SECONDS_PER_LEDGER = 5; // approximate
const DEFAULT_WINDOW_LEDGERS = 17280; // about 24 hours, the RPC default
const START_MARGIN = 20; // stay clear of the oldest ledger, which moves as the server prunes

const symbolXdr = (name) => xdr.ScVal.scvSymbol(name).toXDR('base64');

/**
 * The two event shapes `approve` can have:
 *   [approve, from, spender]            tokens following SEP-41
 *   [approve, from, spender, asset]     Stellar Asset Contracts (asset name last)
 * A topic filter must match the number of topics, so both are asked for.
 */
export function approveFilters(owner) {
  const base = [symbolXdr('approve'), new Address(owner).toScVal().toXDR('base64')];
  return [
    { type: 'contract', topics: [[...base, '*']] },
    { type: 'contract', topics: [[...base, '*', '*']] },
  ];
}

function addressOf(scVal) {
  try {
    return Address.fromScVal(scVal).toString();
  } catch {
    return null;
  }
}

function nativeOrNull(scVal) {
  try {
    return scValToNative(scVal);
  } catch {
    return null;
  }
}

function contractIdOf(event) {
  const id = event.contractId;
  if (!id) return null;
  return typeof id === 'string' ? id : id.contractId();
}

/** [amount, live_until_ledger], or a map with those fields. */
function readApprovalData(value) {
  const native = scValToNative(value);
  let amount;
  let liveUntil;
  if (Array.isArray(native)) {
    [amount, liveUntil] = native;
  } else if (native && typeof native === 'object') {
    amount = native.amount;
    liveUntil = native.live_until_ledger ?? native.expiration_ledger;
  }
  return {
    amount: amount === undefined ? null : BigInt(amount),
    liveUntilLedger: Number.isFinite(Number(liveUntil)) && liveUntil !== undefined ? Number(liveUntil) : null,
  };
}

/** One RPC event -> an approval record, or null if it is not an approval by `owner`. */
export function parseApprovalEvent(event, owner) {
  const topics = event.topic ?? [];
  if (topics.length < 3 || topics.length > 4) return null;
  if (nativeOrNull(topics[0]) !== 'approve') return null;
  if (addressOf(topics[1]) !== owner) return null;
  const spender = addressOf(topics[2]);
  const tokenId = contractIdOf(event);
  if (!spender || !tokenId) return null;

  let data;
  try {
    data = readApprovalData(event.value);
  } catch {
    return null;
  }
  // The last topic of a Stellar Asset Contract event names the asset ("native" or CODE:ISSUER).
  let asset = null;
  if (topics.length === 4) {
    const name = nativeOrNull(topics[3]);
    if (typeof name === 'string') asset = name;
  }
  return {
    tokenId,
    spender,
    asset,
    amount: data.amount,
    liveUntilLedger: data.liveUntilLedger,
    ledger: event.ledger,
    closedAt: event.ledgerClosedAt ?? null,
    eventId: event.id ?? '',
    txHash: event.txHash ?? null,
  };
}

/** Keep the most recent approval for each token and spender. */
export function latestApprovals(events, owner) {
  const latest = new Map();
  for (const event of events) {
    const approval = parseApprovalEvent(event, owner);
    if (!approval) continue;
    const key = `${approval.tokenId}|${approval.spender}`;
    const seen = latest.get(key);
    const newer = !seen
      || approval.ledger > seen.ledger
      || (approval.ledger === seen.ledger && approval.eventId > seen.eventId);
    if (newer) latest.set(key, approval);
  }
  return [...latest.values()].sort((a, b) => b.ledger - a.ledger);
}

function approxHours(startLedger, latestLedger) {
  return Math.max(1, Math.round(((latestLedger - startLedger) * SECONDS_PER_LEDGER) / 3600));
}

/**
 * Scans the RPC server's retained history for approvals made by `owner`.
 * Returns { ok, error, found, window, truncated }. `found` has one entry per
 * token and spender: the most recent approval, not the current allowance
 * (read that afterwards, because it may have been used up or revoked).
 */
export async function discoverApprovals({
  server, owner, pageSize = 200, maxPages = 10,
}) {
  const failed = (error) => ({ ok: false, error, found: [], window: null, truncated: false });
  try {
    const health = await server.getHealth();
    const latest = Number(health.latestLedger);
    let oldest = Number(health.oldestLedger);
    if (!Number.isFinite(oldest)) {
      oldest = latest - (Number(health.ledgerRetentionWindow) || DEFAULT_WINDOW_LEDGERS);
    }
    if (!Number.isFinite(latest)) {
      return failed('the RPC server did not say which ledgers it holds');
    }
    const startLedger = Math.max(1, oldest + START_MARGIN);

    const filters = approveFilters(owner);
    const events = [];
    let cursor = null;
    let truncated = false;
    for (let page = 0; page < maxPages; page += 1) {
      const request = cursor
        ? { filters, cursor, limit: pageSize }
        : { filters, startLedger, limit: pageSize };
      const response = await server.getEvents(request);
      const batch = response.events ?? [];
      events.push(...batch);
      if (batch.length === 0 || !response.cursor || response.cursor === cursor) break;
      cursor = response.cursor;
      if (page === maxPages - 1) truncated = true;
    }

    return {
      ok: true,
      error: null,
      found: latestApprovals(events, owner),
      window: { startLedger, oldestLedger: oldest, latestLedger: latest, approxHours: approxHours(startLedger, latest) },
      truncated,
    };
  } catch (error) {
    return failed(error.message);
  }
}
