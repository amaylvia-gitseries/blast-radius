# Blast Radius

Paste a Stellar address. See who can move or take over the money in it, what a leaked key or spender could take, and get unsigned transactions that fix it.

Built for Stellar Hacks: Full Orbit (14 to 29 December 2026). Read-only: it never asks for a secret key.

- App: https://amaylvia-gitseries.github.io/blast-radius/ (built on the [Stellar Design System](https://design-system.stellar.org/), dark theme by default)
- Testnet record with transaction hashes: [TESTNET-PROOF.md](TESTNET-PROOF.md)
- Demo script and research with links: [PLAN.md](PLAN.md)

## The problem

Agents now pay for things on Stellar, so the owner of the money has to give a program some power over it. Stellar's [delegate spending guide](https://developers.stellar.org/docs/tools/cli/agent-cli/guides/delegate-spending) lists five ways to do that and says each has a different worst case. Two of its warnings are the reason this exists:

- On the ledger, the list of signers leaves out the master key. Its weight is the first byte of the thresholds field, so a check of the signers alone misses the key that can drain the account.
- A token allowance is not an account setting. It is stored on the token contract, so no account view shows it.

The guide's answer is to run a command and read four hex bytes by hand. Blast Radius does that check, adds the allowances, writes the worst case in plain words, and builds the fix.

## What it does

1. **Reads the account** from the ledger over Stellar RPC: signers, thresholds, master key, balances, flags, trustlines.
2. **Reads allowances** for each token and spender you name (SEP-41 `allowance`, with its expiry).
3. **Shows the radius**: which keys take the account over, which can send funds alone, which need others, and which spenders can pull tokens.
4. **States the worst case**: for each key or spender, the most it could take and for how long.
5. **Builds the fix**: unsigned transactions that set risky signers to weight 0 and revoke open allowances (`approve` with amount 0 and expiration ledger 0). You sign them yourself in Stellar Lab or a wallet.

Verdicts are CRITICAL, HIGH RISK, CAUTION or NOTHING FLAGGED. It never says "safe": it only knows about what it checked.

## How to run

Needs Node 18 or later.

```sh
npm install
npm test                      # runs the tests, no network needed
```

Audit an account on testnet:

```sh
npm run audit -- G... --network testnet
npm run audit -- G... --network testnet --token native --spender G...
npm run audit -- G... --network testnet --json
```

Build the fix (prints unsigned transactions; nothing is sent):

```sh
node src/cli.js fix G... --network testnet --token native --spender G...
```

Mainnet needs your own RPC endpoint, because the Stellar Foundation does not host a public one:

```sh
npm run audit -- G... --network mainnet --rpc https://your-rpc.example
```

Record the live testnet run (needs internet; uses Friendbot, no real money):

```sh
npm run demo            # setup, audit, fix, audit again; writes TESTNET-PROOF.md and docs/assets/proof.json
npm run demo:setup      # only the setup, to try the fix by hand in Stellar Lab
```

Run the app locally. It is a static React app built on the Stellar Design System, with no server code. The built files are committed in `docs/`, so this step is only needed after you change `web/`:

```sh
npm run build:web
cd docs && python3 -m http.server 8765      # open http://localhost:8765
```

To host it, serve the `docs` folder (GitHub Pages: branch `main`, folder `/docs`). Screens are `#/audit` and `#/examples`, and every result has a link you can share.

## How to check it

- `TESTNET-PROOF.md` lists every transaction of the demo run. Open any hash in a public explorer.
- The audit of the demo vault can be repeated with the command at the bottom of that file.
- The app's Examples page loads the same record from `docs/assets/proof.json`.

## What is not covered

- Allowances are read only for the token and spender pairs you list. Finding unknown spenders is not built.
- Claimable balances, the fifth pattern in Stellar's guide, are not checked.
- Smart accounts (contract accounts) are not read. Only classic accounts and their signers.
- Mainnet needs a user-supplied RPC and has not been tried.
- The fix builder covers what the report found, nothing more, and uses the minimum network fee.
- Nothing flagged does not mean safe.

## Disclosures

- The code was written with Claude (Anthropic) during the hackathon window. The automated tests use built ledger data. A live run on Stellar testnet, made on 26 December 2026, is recorded in TESTNET-PROOF.md.
- Dependencies: [`@stellar/stellar-sdk`](https://github.com/stellar/js-stellar-sdk) (Apache-2.0) for XDR and RPC, [`@stellar/design-system`](https://github.com/stellar/stellar-design-system) (Apache-2.0) and React for the interface, and [`esbuild`](https://esbuild.github.io/) to bundle the app.
- Fonts, self-hosted, SIL Open Font License: Inter and Inconsolata (via Fontsource), the pair the design system uses.
- Stellar's guide is paraphrased here, with links. It is not copied.

## Layout

```
src/        audit logic (classic accounts, allowances, worst case, fix builder), CLI
web/        the React app: screens, results tabs, radius diagram, audit client
docs/       the built app, served as static files
scripts/    demo-testnet.js, the live testnet run
test/       tests
examples/   saved accounts for the examples page and offline use
```

## License

MIT. See [LICENSE](LICENSE).
