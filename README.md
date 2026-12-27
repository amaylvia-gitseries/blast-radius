# Blast Radius

Paste a Stellar address. See who can move or take over the money in it, what a leaked key or spender could take, and get unsigned transactions that fix it.

Built for Stellar Hacks: Full Orbit (14 to 29 December 2026). Read-only: it never asks for a secret key.

- App: https://amaylvia-gitseries.github.io/blast-radius/ (built on the [Stellar Design System](https://design-system.stellar.org/), dark theme by default)
- Testnet record with transaction hashes: [TESTNET-PROOF.md](TESTNET-PROOF.md)
- Demo script and research with links: [PLAN.md](PLAN.md)

[![tests](https://github.com/amaylvia-gitseries/blast-radius/actions/workflows/test.yml/badge.svg)](https://github.com/amaylvia-gitseries/blast-radius/actions/workflows/test.yml)

## Try it in a minute

1. Open the [app](https://amaylvia-gitseries.github.io/blast-radius/). On the Audit screen, tap **Agent that can take over** to read a report. These saved examples run from files inside the app, not from the live network.
2. Open the [testnet record](https://amaylvia-gitseries.github.io/blast-radius/#/examples). It lists real transactions on Stellar testnet, each opening in a public explorer.
3. Audit the vault from that record [live](https://amaylvia-gitseries.github.io/blast-radius/#/audit?account=GCU5R3JGQSA3SAQN7JKWSA662NGTMWN35OGU7IW4UPD42H5NPAIXHGBL&network=testnet&token=native&spender=GCD2LO4RIQ7GX3LQX2T6FG4CWAMFEHNGJ6IXG45AT2AJBLIHRPCDGUMW). It reads the account from Stellar testnet. Testnet is reset from time to time, so if the account is gone, `npm run demo` makes a new one.

![A saved example report: the verdict and who has power over the account](docs/screenshots/audit-report.png)

![The testnet record: five real transactions, each linked to a public explorer](docs/screenshots/testnet-record.png)

<img src="docs/screenshots/phone.png" alt="The same report on a phone" width="300">

## Who it is for

- Owners about to give an agent access to a Stellar account, or who gave it last month and lost track of what it can do.
- Developers of agent wallets, who can check on the ledger that what they configured is what is there.
- Anyone reviewing an agent setup who needs an answer that does not depend on trusting the app that created it.

## Proof on Stellar testnet

Real transactions, nothing mocked. Before the fix the audit says HIGH RISK, after it NOTHING FLAGGED. The full table, with the accounts and a command to repeat the audit, is in [TESTNET-PROOF.md](TESTNET-PROOF.md).

| Step | Transaction |
| --- | --- |
| Create and fund the vault | [`cbd20cce...2795ca`](https://stellar.expert/explorer/testnet/tx/cbd20cceb18381397ef82d8cd656fc76734b670accc2ef33bf947411fe2795ca) |
| Add the agent as a signer | [`fe9c77c7...32048e`](https://stellar.expert/explorer/testnet/tx/fe9c77c7c8f18cd10f6fd5cbf2e5904ac89f179efe5e300b56f7bac41b32048e) |
| Approve a 50 XLM allowance | [`539b19e0...727fc7`](https://stellar.expert/explorer/testnet/tx/539b19e098dd73c96f963c37060a962f3d8f3c3d9ba27d0765c13576c3727fc7) |
| Remove signer GCD2LO…GUMW | [`7d70144e...235816`](https://stellar.expert/explorer/testnet/tx/7d70144e4e7dc0990edefc51392073217166e101f4053de451695c9666235816) |
| Revoke native allowance for GCD2LO…GUMW | [`653e00ce...a75a1b`](https://stellar.expert/explorer/testnet/tx/653e00ce26c081ca902930fd10dcb06aed064062fd57c8eecc7e20ef05a75a1b) |

The allowance is on the native token's Stellar Asset Contract on testnet: `CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC`.

## The problem

Agents now pay for things on Stellar, so the owner of the money has to give a program some power over it. Stellar's [delegate spending guide](https://developers.stellar.org/docs/tools/cli/agent-cli/guides/delegate-spending) lists five ways to do that and says each has a different worst case. Two of its warnings are the reason this exists:

- On the ledger, the list of signers leaves out the master key. Its weight is the first byte of the thresholds field, so a check of the signers alone misses the key that can drain the account.
- A token allowance is not an account setting. It is stored on the token contract, so no account view shows it.

The guide's answer is to run a command and read four hex bytes by hand. Blast Radius does that check, adds the allowances, writes the worst case in plain words, and builds the fix.

## What it does

1. **Reads the account** from the ledger over Stellar RPC: signers, thresholds, master key, balances, flags, trustlines.
2. **Reads allowances** for each token and spender you name (SEP-41 `allowance`, with its expiry), and **scans the account's recent `approve` events** to find spenders you did not name. The scan reaches only as far back as the RPC server keeps events (about 24 hours on public servers).
3. **Shows who has power**: four labelled boxes, strongest first: who can take the account over, who can move money alone, who can act only together with others, and which spenders can pull tokens. Each key is named (the owner's master key, an extra signer, a spender) with its weight or allowance.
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
npm run audit -- G... --network testnet --no-discover   # skip the scan for unlisted spenders
```

By default an audit also scans recent approvals made by the account and checks every spender it finds. Those rows are marked "found by scan".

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

- Unknown spenders are found only from approvals inside the RPC server's retained history (about 24 hours on public servers, at most 7 days). An older approval is found only if you list its token and spender. At most 25 scan-found pairs are read per audit.
- Allowances for the pairs you list are read directly and are not limited by that window.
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
- Blast Radius is an independent project made for the hackathon. It is not affiliated with or endorsed by the Stellar Development Foundation. It uses no Stellar logo; "Stellar" is named only to say which network it works with.

## Layout

```
src/        audit logic (classic accounts, allowances, worst case, fix builder), CLI
web/        the React app: screens, results tabs, power levels, audit client
docs/       the built app, served as static files
scripts/    demo-testnet.js, the live testnet run
test/       tests
examples/   saved accounts for the examples page and offline use
```

## License

MIT. See [LICENSE](LICENSE).
