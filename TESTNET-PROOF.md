# Testnet record

Written by `npm run demo` on 2026-12-26T03:26:02.210Z, against Stellar testnet. Nothing here is mocked: every row is a transaction on the public test network.

- Vault (the account being audited): `GCU5R3JGQSA3SAQN7JKWSA662NGTMWN35OGU7IW4UPD42H5NPAIXHGBL`
- Agent (the key and spender given access): `GCD2LO4RIQ7GX3LQX2T6FG4CWAMFEHNGJ6IXG45AT2AJBLIHRPCDGUMW`

| Step | What happened | Transaction |
| --- | --- | --- |
| Create and fund the vault | Friendbot funds a new testnet account with test XLM. | [cbd20cce...2795ca](https://stellar.expert/explorer/testnet/tx/cbd20cceb18381397ef82d8cd656fc76734b670accc2ef33bf947411fe2795ca) |
| Add the agent as a signer | Master weight 2, agent weight 1, thresholds low 1, medium 1, high 2. The agent can now send payments alone. | [fe9c77c7...32048e](https://stellar.expert/explorer/testnet/tx/fe9c77c7c8f18cd10f6fd5cbf2e5904ac89f179efe5e300b56f7bac41b32048e) |
| Approve a 50 XLM allowance | The vault approves the agent to pull up to 50 XLM from the native token until about two days from now. | [539b19e0...727fc7](https://stellar.expert/explorer/testnet/tx/539b19e098dd73c96f963c37060a962f3d8f3c3d9ba27d0765c13576c3727fc7) |
| Remove signer GCD2LO…GUMW | Sets each signer's weight to 0. Changing signers needs the high threshold. Built by the same code as the website's Build fix button. | [7d70144e...235816](https://stellar.expert/explorer/testnet/tx/7d70144e4e7dc0990edefc51392073217166e101f4053de451695c9666235816) |
| Revoke native allowance for GCD2LO…GUMW | Calls approve with amount 0 and expiration ledger 0 on the token. Built by the same code as the website's Build fix button. | [653e00ce...a75a1b](https://stellar.expert/explorer/testnet/tx/653e00ce26c081ca902930fd10dcb06aed064062fd57c8eecc7e20ef05a75a1b) |

Audit before the fix: **HIGH RISK**. Extra signer GCD2LO4RIQ7GX3LQX2T6FG4CWAMFEHNGJ6IXG45AT2AJBLIHRPCDGUMW can send this account's funds without your master key.

Audit after the fix: **NOTHING FLAGGED**. Only your own key can move funds. None of the 1 token and spender pair(s) you asked about has an open allowance. Spenders you did not list were not checked.

Repeat the audit yourself: `npm run audit -- GCU5R3JGQSA3SAQN7JKWSA662NGTMWN35OGU7IW4UPD42H5NPAIXHGBL --network testnet --token native --spender GCD2LO4RIQ7GX3LQX2T6FG4CWAMFEHNGJ6IXG45AT2AJBLIHRPCDGUMW`

Testnet is reset from time to time, so the accounts may disappear later. The transaction hashes stay valid in explorers that keep history, and `npm run demo` makes a fresh record.
