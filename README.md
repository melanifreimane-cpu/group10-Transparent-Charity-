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
| Bank check requires ≥ 80% of the milestone paid to approved suppliers | `MIN_ATTESTED_BPS`, `attestPayment` |
| Independent auditor, drawn by the contract from an approved pool | `_draw`, `approveAsAuditor` |
| Beneficiary representative (must be on the approved list; in the prototype the charity proposes which one) | `isApprovedRep`, `approveAsBeneficiaryRep` |
| Charity never votes | role checks on every approval / challenge function |
| Deposits, slashed on proven fraud | `approverDeposit`, `resolveDispute` |
| 7-day public challenge window | `CHALLENGE_WINDOW`, `challenge`, `release` |
| Dispute re-reviewed by a different panel member | `challenge` → `_draw(... exclude original auditor)` |
| Fallback: deadline missed / evidence rejected | `triggerFallback`, `reject`, `_fallback` |
| Unspent funds → donor's backup project or back to donor | `donate(..., backup)`, `claimFallback` |
| Money never gets stuck: every path ends with funds released or returned | `SIGN_WINDOW`, `MAX_FUNDING_PERIOD`, `MAX_PROJECT_DURATION`, `DISPUTE_WINDOW`, `resolveDisputeTimeout` |
| Checkers paid from a 1–2 % fee | `feeBps` (≤ 3 %), split auditor / rep in `_pay`; the fee goes to the auditor and the rep, the platform takes nothing in the prototype |
| Operator cannot move funds | no owner function touches balances (tested against an exact list of functions) |

State machine: `Funding → Active → Completed`, with `Fallback` as the exit. Per milestone: `Pending → UnderReview → Challenge → Released`, or `→ Disputed`.

## Run it

Requires Node.js 22 or newer (v22 LTS recommended).

```bash
npm install
npm test          # 18 tests: every attack we defend against has a test
npm run demo      # ~60 s narrated scenario for the live presentation
```

If the official Solidity compiler download is blocked on your network, compile with the `solc` npm package instead:

```bash
npm run test:offline   # macOS / Linux / Git Bash
npm run demo:offline
```

```powershell
# Windows PowerShell
$env:SOLCJS=1; npx hardhat test
$env:SOLCJS=1; npx hardhat run scripts/demo.js
```

## Threat model → tests

| Attack | Defence | Test |
|---|---|---|
| Forged evidence / fake supplier | supplier accounts fixed in the signed plan | `fake supplier is rejected` |
| Token payment fakes the bank check | `MIN_ATTESTED_BPS` (80%) | `bank check: a token payment does not count…` |
| Charity approves itself | role checks | `charity cannot release money without all three approvals` |
| Collusion | public challenge, slashed deposits | `collusion is caught by a public challenge, approvers are slashed` |
| Frivolous challenge | challenger's bond goes to the approvers | `false challenge: challenger loses the bond` |
| Charity vanishes | deadline fallback | `charity vanishes -> deadline fallback` |
| Stalled project, donor's backup | donor-chosen backup project | `fallback: donor's pre-chosen backup project…` |
| Charity never signs the plan | refund after `SIGN_WINDOW` | `sign deadline: a charity that never signs…` |
| Endless deadlines | `MAX_FUNDING_PERIOD`, `MAX_PROJECT_DURATION` | `bounded deadlines: a charity cannot postpone fallback forever` |
| Arbiter never answers | `DISPUTE_WINDOW`, `resolveDisputeTimeout` | `dispute deadline: an absent arbiter cannot lock funds` |
| Dispute paid out twice | a dispute is resolved exactly once | `a dispute is resolved exactly once` |
| Fallback skips an open milestone | fallback only through the milestone in progress | `fallback goes through the milestone in progress…` |
| Operator abuse | no owner function touches balances | `operator has no way to move donor funds` |

## Prior art

Milestone escrow for donations is not new: Giveth (2017) released vault funds per milestone after reviewer approval, and Alice (2017, St Mungo's pilot) held tokens in escrow until a validator confirmed outcomes. Our addition: checkers drawn from a pool and posting deposits, a public challenge with a whistleblower reward, and a donor-chosen backup project.

## Known limitations (prototype ≠ production)

| Limitation | What it means |
|---|---|
| **Predictable randomness** | The auditor draw uses the previous block hash and the timestamp, so a charity could time its submission to get a preferred auditor, and a challenger could influence the arbiter draw the same way (for example, to get an arbiter who stays silent until the dispute times out). Production needs verifiable randomness such as Chainlink VRF. |
| **One challenge per milestone** | A colluding group could use up the challenge with a fake one judged by a friendly arbiter. Next version: keep the window open after a rejected challenge. |
| **Weak economics** | Deposits are a fixed 100 EUR, not scaled to the milestone; the charity posts no stake; released money is not clawed back. In the demo, colluders risk 200 EUR to unlock 3,000 EUR, which doesn't yet meet our own rule that cheating must cost more than it pays. |
| **Operator power** | The operator can't move donor funds, but it curates the auditor pool and approved reps and can change the bank oracle. That trust has to be governed, e.g. by a multisig or the partner organisations. |
| **Trusted bank feed** | One oracle address stands in for open-banking data. The oracle problem is reduced, not removed. |
| **Arbiter** | A single reviewer, unpaid, with no deposit. Production: a paid panel with deposits. |
| **Checkers are barely paid** | At 1.5%, the auditor and rep each get 22.50 EUR per 3,000 EUR milestone while locking a 100 EUR deposit. Realistic pilot checkers are municipal social services and NGOs checking each other. Next: a minimum fee per milestone and a paid arbiter. |
| **Rejecting costs nothing** | The auditor or rep can `reject()` with no deposit, penalty or appeal, and the project goes to fallback. Next: rejections need a deposit and can be challenged, like approvals. |
| **Charity picks the beneficiary rep** | From the approved list. In production, the municipality or community body would assign the rep. |
| **Pre-financing** | The charity pays suppliers before release (the 10% advance only partly covers this). A better design pays the supplier directly from escrow. |
| **Not implemented** | Spot-checks, running-cost share per milestone, web UI, L2 deployment (mock stablecoin on a local chain only). |
| **Not audited, legal open** | MiCA, AML, GDPR (hashes of personal data can still be personal data), and whether escrowed donations qualify for Latvian PBO tax relief. Do not use with real money. |

## Roadmap

1. Chainlink VRF for checker selection · 2. pay suppliers directly from escrow · 3. multi-source bank oracle · 4. L2 deployment (Base/Arbitrum testnet) · 5. web UI for donors (follow a donation milestone by milestone) · 6. Latvian pilot with a PBO-status charity (shelter renovation).

## License

MIT
