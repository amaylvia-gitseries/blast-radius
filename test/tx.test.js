import test from 'node:test';
import assert from 'node:assert/strict';
import { submitAndWait } from '../src/tx.js';

const noSleep = async () => {};

test('waits through NOT_FOUND until the transaction succeeds', async () => {
  const answers = ['NOT_FOUND', 'NOT_FOUND', 'SUCCESS'];
  const server = {
    sendTransaction: async () => ({ status: 'PENDING', hash: 'abc' }),
    getTransaction: async () => ({ status: answers.shift(), ledger: 42 }),
  };
  assert.deepEqual(await submitAndWait(server, {}, { sleep: noSleep }), { hash: 'abc', ledger: 42 });
});

test('a rejected submission throws before polling', async () => {
  let polled = false;
  const server = {
    sendTransaction: async () => ({ status: 'ERROR', errorResult: { toXDR: () => 'AAAA' } }),
    getTransaction: async () => { polled = true; return { status: 'SUCCESS' }; },
  };
  await assert.rejects(submitAndWait(server, {}, { sleep: noSleep }), /rejected.*AAAA/);
  assert.equal(polled, false);
});

test('a failed transaction throws with its hash', async () => {
  const server = {
    sendTransaction: async () => ({ status: 'PENDING', hash: 'dead' }),
    getTransaction: async () => ({ status: 'FAILED' }),
  };
  await assert.rejects(submitAndWait(server, {}, { sleep: noSleep }), /dead failed/);
});

test('gives up after the attempt limit', async () => {
  const server = {
    sendTransaction: async () => ({ status: 'PENDING', hash: 'slow' }),
    getTransaction: async () => ({ status: 'NOT_FOUND' }),
  };
  await assert.rejects(submitAndWait(server, {}, { attempts: 3, sleep: noSleep }), /not confirmed after 3/);
});
