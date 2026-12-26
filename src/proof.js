// The record of a testnet run: what was done, with every transaction hash, so a
// reader can check each step in a public explorer.

export const EXPLORER_TX = 'https://stellar.expert/explorer/testnet/tx/';

export function proofMarkdown(proof) {
  const rows = proof.steps.map((s) => (
    `| ${s.title} | ${s.description} | ${s.hash ? `[${s.hash.slice(0, 8)}...${s.hash.slice(-6)}](${EXPLORER_TX}${s.hash})` : '-'} |`
  ));
  const verdict = (a) => `**${a.label}**. ${a.headline}`;
  return [
    '# Testnet record',
    '',
    `Written by \`npm run demo\` on ${proof.generatedAt}, against Stellar ${proof.network}. Nothing here is mocked: every row is a transaction on the public test network.`,
    '',
    `- Vault (the account being audited): \`${proof.accounts.vault}\``,
    `- Agent (the key and spender given access): \`${proof.accounts.agent}\``,
    '',
    '| Step | What happened | Transaction |',
    '| --- | --- | --- |',
    ...rows,
    '',
    `Audit before the fix: ${verdict(proof.audits.before)}`,
    '',
    `Audit after the fix: ${verdict(proof.audits.after)}`,
    '',
    `Repeat the audit yourself: \`npm run audit -- ${proof.accounts.vault} --network testnet --token native --spender ${proof.accounts.agent}\``,
    '',
    'Testnet is reset from time to time, so the accounts may disappear later. The transaction hashes stay valid in explorers that keep history, and `npm run demo` makes a fresh record.',
    '',
  ].join('\n');
}
