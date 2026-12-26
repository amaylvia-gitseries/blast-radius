import test from 'node:test';
import assert from 'node:assert/strict';
import { proofMarkdown } from '../src/proof.js';

const proof = {
  network: 'testnet',
  generatedAt: '2026-12-25T10:00:00.000Z',
  accounts: { vault: 'GVAULT', agent: 'GAGENT' },
  steps: [
    { title: 'Add the agent as a signer', description: 'It can pay alone.', hash: 'a'.repeat(64), account: 'GVAULT' },
    { title: 'Create and fund the vault', description: 'Friendbot.', hash: null, account: 'GVAULT' },
  ],
  audits: {
    before: { label: 'HIGH RISK', headline: 'Agent can send funds.' },
    after: { label: 'NOTHING FLAGGED', headline: 'Only your own key can move funds.' },
  },
};

test('the proof table links every hash to a public explorer', () => {
  const md = proofMarkdown(proof);
  assert.match(md, /\(https:\/\/stellar\.expert\/explorer\/testnet\/tx\/a{64}\)/);
  assert.match(md, /\| Create and fund the vault \| Friendbot\. \| - \|/);
});

test('the proof states both audits and how to repeat them', () => {
  const md = proofMarkdown(proof);
  assert.match(md, /Audit before the fix: \*\*HIGH RISK\*\*/);
  assert.match(md, /Audit after the fix: \*\*NOTHING FLAGGED\*\*/);
  assert.match(md, /npm run audit -- GVAULT --network testnet --token native --spender GAGENT/);
});
