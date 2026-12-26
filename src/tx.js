// Sending a signed transaction and waiting for the ledger to confirm it.

const sleepMs = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

/** Submit `tx` and wait until it succeeds. Throws with the reason if it does not. */
export async function submitAndWait(server, tx, { attempts = 40, delayMs = 1000, sleep = sleepMs } = {}) {
  const sent = await server.sendTransaction(tx);
  if (sent.status === 'ERROR') {
    const detail = sent.errorResult ? sent.errorResult.toXDR('base64') : 'no detail';
    throw new Error(`The network rejected the transaction (${detail}).`);
  }
  for (let i = 0; i < attempts; i += 1) {
    const result = await server.getTransaction(sent.hash);
    if (result.status === 'SUCCESS') return { hash: sent.hash, ledger: result.ledger };
    if (result.status === 'FAILED') throw new Error(`Transaction ${sent.hash} failed on the ledger.`);
    await sleep(delayMs);
  }
  throw new Error(`Transaction ${sent.hash} was not confirmed after ${attempts} checks.`);
}
