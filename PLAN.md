# Blast Radius: plan against the hackathon guideline

> **Update, 27 December 2026.** This plan was written before the build. Since then the site became a single app on the Stellar Design System, with Audit and Examples screens, and the problem and limits text moved to the README. So the page names, the font list in section 3 and the Status column of the demo script below are out of date. The worst-case line, the fix builder and the testnet demo are built, and the testnet record is in [TESTNET-PROOF.md](TESTNET-PROOF.md).

Written 24 Dec 2026, before more building. Each step of the guideline has a "done when" line, the status today, and the evidence or next action. Every research finding has a link.

## 1. Read the brief

Done when the organizers' key phrases are written down in their words.

The DoraHacks page itself could not be opened from here (the site blocks automated fetches), so the phrases below come from the page's search snippet, DoraHacks' own post, and public listings that copy the brief. Please paste the full description from the page if it says more than this.

1. "No required theme or tech stack. Just build and ship on Stellar (testnet or mainnet)." DoraHacks, 11 Dec. https://x.com/DoraHacks/status/2131290124608844101
2. "The 2026 Year in Review Hackathon. One trip around the sun, and a full mixtape of new things to build with." Event page, tags include Soroban, Payments, Stablecoins, AI Agents, ZK. https://dorahacks.io/hackathon/stellar-hacks-full-orbit
3. "Entries need a public repository with source code and run instructions, plus a testnet or mainnet deployment that judges can verify." (A listing that restates the brief.) https://lumenloop.com/events/stellar-hacks-full-orbit
4. Scoring: working product 30, innovation 25, market fit 25, code quality 20. https://devgrantsdaily.com/items/2026-12-11-stellar-hacks-full-orbit/
5. "Only work done during the submission period (14 to 29 December 2026) counts." Same listing.

Dates: submissions close Tue 29 Dec 2026, 20:00 UTC (21:00 in Lagos).

## 2. Research

Done when every finding has a link.

**What Stellar itself says about delegating to agents**
- Stellar's "delegate spending" guide lists five ways to let an agent spend, "each with a different worst case": own funded account, SEP-41 allowance, co-signed vault, zero-XLM agent, claimable balance. It says "The master key is not in that array. Its weight is the first byte of `thresholds`", tells people to check by hand with `stellar ledger entry fetch account` and a hex string such as `02020202`, and warns that an audit of `signers` alone "will miss the key that can drain the vault". It also says none of the five gives a rolling window, a destination allow-list or a per-period limit. Revoke commands: set the signer weight to 0, and approve 0 with expiration ledger 0. https://developers.stellar.org/docs/tools/cli/agent-cli/guides/delegate-spending
- x402 on Stellar settles per-request payments using Soroban authorization entries and any SEP-41 token. https://developers.stellar.org/docs/build/agentic-payments
- SDF's x402 post lists "policy controls for automated spending" as work still ahead. https://stellar.org/blog/foundation-news/x402-on-stellar

**Newest tech and proposals**
- Protocol 26 "Yardstick" went live on mainnet on 6 May 2026, including Stellar Asset Contract improvements. https://stellar.org/blog/foundation-news/yardstick-stellar-protocol-26
- Protocol 25 "X-Ray" (BN254 and Poseidon, for ZK) went live on 22 Jan 2026. Not relevant to this project. https://stellar.org/blog/developers/stellar-x-ray-protocol-25-upgrade-guide
- CAP-71 auth delegation for contract accounts. https://developers.stellar.org/docs/build/smart-contracts/example-contracts/delegate-auth
- OpenZeppelin smart accounts (context rules, signers, policies, spending limits) are Stellar's documented route to programmable delegation. https://developers.stellar.org/docs/build/guides/contract-accounts/smart-wallets and https://docs.openzeppelin.com/stellar-contracts/accounts/smart-account

**What is being funded**
- Community Fund applicants are building tools that create agent policies on smart accounts. One pitch calls out "agent-readiness, smart-account (C-address) adoption, and developer experience" as Stellar 2026 priorities (the applicant's words, not SDF's). https://communityfund.stellar.org/project/policywright-j8x and https://communityfund.stellar.org/project/crediolabsai-ut9
- I did not find venture funding data for this category, so there is no VC claim here.

**What wins**
- Stellar Builder Summit São Paulo, Aug 2026: Agentic Payments first place went to StellarPay (x402 and MPP behind one interface). Second place in CLI plugins and dev tooling went to a plugin that lets an agent call a contract gated by an on-chain policy. https://developers.stellar.org/meetings/2026/08/13
- I could not find published winners for earlier 2026 Stellar Hacks rounds.

**Who else is in this hackathon** (public repos, README level only)
- Soroban Guard: paste an account, get a signer, threshold, clawback and trustline risk report. Horizon only, no allowances, no smart accounts, no fix transactions, no hosted demo. Has testnet evidence. https://github.com/purnomodwi703-source/soroban-guard
- Stellar Wallet Pulse: a 0 to 100 account health report. https://github.com/a7909a/stellar-wallet-pulse
- Agent spending guards that create limits: Orbit Allowance https://github.com/receh0910/orbit-allowance, ORBIT GUARD https://github.com/tommy-project/orbit-guard, Agent Wallet https://github.com/line-gram/stellar-agent-wallet, OrbitPay agent wallet https://github.com/AOB-C/orbitpay-agent-wallet
- A delegated signer plus a SAC allowance with an expiry, the exact setup we read: https://github.com/jamestuwairua77-cpu/full-orbit-agent
- A demo script that writes every transaction hash to a report file, the format judges are used to seeing: https://github.com/azkamahvin88/stellar-hacks-full-orbit

## 3. Rules check

Done when the history is clean or disclosed.

- Everything in this project was written from 21 Dec 2026, inside the 14 to 29 Dec window. There is no git history yet. When the repository is created, commit honestly (do not backdate) and say in the first commit message that the work started 21 Dec.
- Disclose in the README: third-party packages (`@stellar/stellar-sdk`, `esbuild`), self-hosted fonts (Source Serif 4, Public Sans and IBM Plex Mono, all under the SIL Open Font License), and that Claude helped write the code.
- To check on the DoraHacks page: any rule about AI assistance, and whether a demo video is required.

## 4. Pick

Done when there is one pick, its trade-off and one runner-up.

**Pick: Blast Radius, re-centred on the worst case of Stellar's five agent-delegation patterns.**
The pitch: Stellar's own guide says each delegation pattern has a different worst case and tells people to check by hand. Blast Radius reads the ledger and says what the worst case actually is for this account, with the amount, the key and the expiry. Then it builds the fix.

**Trade-off.** The classic signer and threshold report is not new in this hackathon (Soroban Guard and others do it). Our case for innovation rests on four things they do not have: SEP-41 allowance reading with expiry, a single worst-case figure, a revoke transaction, and a hosted page with shareable links. It also does not cover smart accounts or claimable balances.

**Runner-up: a read-only auditor for OpenZeppelin smart accounts** (list a C-address's rules, signers and policies). It is the newest thing in the brief's "new things to build with" and nobody listed does it, but it needs a deployed smart account on testnet and contract methods I have not verified, so it is too risky for five days on a phone.

## 5. Demo script (90 seconds, five beats)

Setup, done by `npm run demo` before recording: a testnet vault where the agent can pay alone (thresholds low 1, medium 1, high 2, master weight 2, agent weight 1) and holds an open SEP-41 allowance of 50 XLM on the native token.

| Beat | Seconds | On screen | Line | Status |
| --- | --- | --- | --- | --- |
| 1. The problem | 0 to 15 | The delegate-spending guide: "each with a different worst case", and the `02020202` hand check | "Stellar tells you to check this by hand. Here is the same check in one paste." | Quote on the site: not yet |
| 2. Paste | 15 to 35 | Vault address pasted into the live page. Verdict: High risk, the radius picture, the agent on the "moves funds alone" ring, the allowance on the "pulls tokens" ring | "The agent key can send funds without me, and it also holds an allowance." | Needs a live run, then the demo accounts |
| 3. Worst case | 35 to 55 | A "Worst case if this key leaks" line: X XLM now, plus the allowance, with expiry | "This is the most it can take, and until when." | Not built |
| 4. Fix | 55 to 75 | "Build fix" produces an unsigned transaction (agent weight 0, approve 0). Sign it in Stellar Lab and submit | "I revoke it. Here is the transaction." | Not built |
| 5. Proof | 75 to 90 | Re-run: Nothing flagged. The Examples page lists every transaction hash, each opening in a public block explorer | "Every step is on the ledger. Check the hashes." | Needs `npm run demo` and `proof.json` |

## 6. Build order (only after the demo script is agreed)

1. Run the current CLI against a real testnet account in Termux. Blocker: nothing else counts until this works.
2. `npm run demo`: create the vault, agent and allowance on testnet and write `docs/assets/proof.json` with every transaction hash.
3. Worst-case line in the report (beat 3).
4. Revoke transaction builder, unsigned, for Stellar Lab or a wallet (beat 4).
5. README written to match the demo script.
6. Site polish and a phone check, then publish on GitHub Pages.
7. Demo video and the X post.

Corrections already found, to make during the build:
- The allowance fix text should say "approve 0 with expiration ledger 0", as Stellar's guide does.
- Name claimable balances (the fifth pattern) on the limits page as not covered.
- Replace "RPC keeps only a few days of events" on the limits page with a cited figure, or soften it.
- The footer links to `github.com/amaylvia-gitseries/blast-radius`. Change it if the repository has another name.

## 7. Get seen

Done when the organizers have seen it before judging. Free only: the GitHub Pages address (no paid domain), a thread on the existing X account with screenshots of the verdict and the fix, tagging @BuildOnStellar, and posting in the hackathon's community channel if there is one.

## 8. Bounties

One third-party README says this event has no tracks and no partner prizes, only a single leaderboard. Confirm on the DoraHacks page. If that is right, this step does not apply.

## 9. Ship

Code freeze Sun 27 Dec. Submit Mon 28 Dec, a day early. Check every requirement is visible: public repo, README, run instructions, live link, contract IDs or transaction hashes, and a demo video if the page asks for one.
