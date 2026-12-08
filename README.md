# Transparent Charity & Donation Tracking — Group 10

> Following a donation to where it is spent, not just to the charity's bank account.

Course: *Blockchain in Business* · Team: Milana Komisarova, Melani Paničuka, Aigars Rācenis, Raimonds Belkovskis

## What this is

A working Solidity prototype of the **milestone-based escrow** from our design. Donated euros (a MiCA euro stablecoin; a mock token in tests) sit in a vault and are released in stages (10 / 30 / 30 / 30 %) only after independent people confirm the work was done.

Core idea: **the contract does not judge the work, people with deposits at stake do, and the contract enforces their verdict.**

## Design → code map

| Slide / design element | Where in `contracts/CharityEscrow.sol` |
|---|---|
| Staged payouts 10/30/30/30 | `createProject`, `signPlan`, `_pay` |
| Hashes on-chain, evidence encrypted off-chain | `submitEvidence(id, m, evidenceHash)` |
| Automatic check: payment to supplier fixed in the signed plan | `attestPayment` (bank-data oracle), `supplier` mapping |
| Independent auditor, drawn at random | `_draw`, `approveAsAuditor` |
| Beneficiary representative (nominated, not chosen by charity) | `isApprovedRep`, `approveAsBeneficiaryRep` |
| Charity never votes | role checks on every approval / challenge function |
| Deposits, slashed on proven fraud | `approverDeposit`, `resolveDispute` |
| 7-day public challenge window | `CHALLENGE_WINDOW`, `challenge`, `release` |
| Dispute re-reviewed by a fresh panel member | `challenge` → `_draw(... exclude original auditor)` |
| Fallback: deadline missed / evidence rejected | `triggerFallback`, `reject`, `_fallback` |
| Unspent funds → donor's backup project or back to donor | `donate(..., backup)`, `claimFallback` |
| Checkers paid from a 1–2 % fee | `feeBps` (≤ 3 %), split auditor / rep in `_pay` |
| Operator cannot move funds | no owner function touches balances (tested) |

State machine: `Funding → Active → Completed`, with `Fallback` as the exit. Per milestone: `Pending → UnderReview → Challenge → Released`, or `→ Disputed`.

## Run it

Requires Node.js 22 or newer (v22 LTS recommended). On Windows PowerShell, if the compiler download is blocked, use:
$env:SOLCJS=1; npx hardhat test
$env:SOLCJS=1; npx hardhat run scripts/demo.js


```bash
npm install
npm test          # 12 tests, incl. one per threat-model attack
npm run demo      # ~60 s narrated scenario for the live presentation
```

If the official Solidity compiler download is blocked on your network, use `npm run test:offline` / `npm run demo:offline` (compiles with the `solc` npm package).

## Threat model → tests

| Attack (slide 14) | Test |
|---|---|
| Forged evidence / fake supplier | `fake supplier is rejected` |
| Charity approves itself | `charity cannot release money without all three approvals` |
| Collusion | `collusion is caught by a public challenge, approvers are slashed` |
| Frivolous challenge | `false challenge: challenger loses the bond` |
| Charity vanishes | `charity vanishes -> deadline fallback` |
| Stalled project, donor's backup | `fallback: donor's pre-chosen backup project…` |
| Operator abuse | `operator has no way to move donor funds` |

## Honest limitations (prototype ≠ production)

- **Oracle problem reduced, not removed.** `bankOracle` is a single trusted address standing in for an open-banking data feed. Production: multiple attesters / signed bank data.
- **Randomness** uses `blockhash`, which a block producer can influence. Production: Chainlink VRF or drand.
- **Arbiter is not paid** in this version; no spot-checks of already-released milestones yet.
- **Auditor pool is curated by the owner.** Bootstrapping a large, independent pool is an organisational problem, not a code problem.
- **No privacy layer.** Donors are plain addresses (pseudonymous). Identity/AML checks and photo encryption are off-chain. Zero-knowledge is future work.
- **Not audited.** Do not use with real money. MiCA / AML / GDPR need legal review.

## Roadmap

1. Chainlink VRF for checker selection · 2. multi-source bank oracle · 3. L2 deployment (Base/Arbitrum testnet) · 4. web UI for donors (follow a donation milestone by milestone) · 5. Latvian pilot with a PBO-status charity (shelter renovation).

## License

MIT
