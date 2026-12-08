# Final presentation plan: Monday 14 Dec, auditorium 18

**Slot:** ~15 min per group = **7 min talk** + 2 × 1 min commenting groups + expert questions. 11 groups, so the timing is tight: start the instant the previous group leaves.

## Before Monday

| By | To do | Owner |
|---|---|---|
| Thu 10 Dec | Push repo to GitHub (public, or give lecturer/experts access). Check `npm install && npm test` works on a clean clone. | Aigars |
| Thu 10 Dec | Rehearse the talk with a timer, twice. Cut anything that runs over 7:00. | all |
| **Fri 11 Dec** | **Paste the GitHub link into the course Google Sheet.** | Milana |
| Fri 11 Dec | Read the code of your two assigned groups and prepare 1 specific question each. | Melani, Raimonds |
| Mon 14 Dec | Arrive early, laptop open, terminal pre-opened in repo, `npm run demo` tested once, backup recording or screenshots in the slides. | all |

Experts will read the code beforehand, so the README and tests are part of the presentation.

## 7-minute structure (follows the lecturer's five suggested elements)

Reuse your 20-slide theory deck as the source, but show only **8 slides**. Keep the rest as backup for questions.

| # | Time | Slide | Speaker | Content (what to say) | Reuse from old deck |
|---|---|---|---|---|---|
| 1 | 0:00-0:20 | Title | Milana | Team, one-line pitch: "Follow a donation to where it is spent, and release money only when independent people confirm the work." | 1 |
| 2 | 0:20-1:00 | **Rationale** | Milana | Principal-agent gap. Only ~20% of first-time donors give again. Existing trackers stop at the charity's account. | 3, 4, 6 (merge into one) |
| 3 | 1:00-2:00 | **The design** | Melani | Staged 10/30/30/30 escrow + three-part approval + 7-day challenge. Charity never votes. | 10, 11 |
| 4 | 2:00-2:30 | **Architecture** | Aigars | One diagram: donor → escrow contract → charity; oracle, auditor pool, rep, challenger around it. Solidity + Hardhat + mock EURC; L2 target. | new (state machine from 13) |
| 5 | 2:30-4:00 | **Live demo** (60-90 s) | Aigars | `npm run demo`: attacks blocked → honest release → collusion caught → donor claims fallback. Narrate the green ticks. | new |
| 6 | 4:00-5:15 | **Obstacles & what we're proud of** | Raimonds | See below. | 12, 14 |
| 7 | 5:15-6:15 | **Future & commercialisation** | Raimonds | Chainlink VRF, multi-source bank oracle, L2 testnet, Latvian pilot with a PBO charity. Revenue idea: 1-2% verification fee already in the contract; SaaS for NGOs/grants/procurement. | 16, 17, 18 |
| 8 | 6:15-7:00 | **Takeaways** | Milana | Three lessons (below). "Thank you, questions?" | 19, 20 |

### Slide 6: obstacles and pride (adapt to what really happened to you)

**Key obstacles**
- **The oracle problem.** A hash proves a file did not change, not that it is true. Code cannot see a shelter.
- **Collusion between checkers and the charity**, the hardest threat in our model.
- **Privacy vs compliance** (public chain vs AML/GDPR).
- *Engineering:* escrow accounting edge cases (slashing, deposit refunds, last-milestone rounding) and test-time control of the 7-day window.

**Proud of**
- We did not pretend to solve the oracle problem. We made cheating cost more than it pays: random checkers, deposits, public challenge, bank-verified supplier accounts.
- Every attack in the threat model has a **test that fails if the defence is removed** (12 tests).
- The operator has no function that can move funds.
- A narrated 60-second demo anyone can reproduce with one command.

### Slide 8: takeaways

1. Verifying **off-chain reality** is the hard part of blockchain business cases, not writing the transfer.
2. Design incentives, not just code: deposits + randomness + challenge beat "trust the checker".
3. Ask "do we need a blockchain?" first (Wüst & Gervais). Here the trust problem is the product.

## Likely questions (short answers: say "we will cover it in the report" if it takes >20 s)

| Question | Short answer |
|---|---|
| Who runs the bank oracle? Isn't it a trusted party? | Yes. The oracle problem is reduced, not removed. Production: several attesters / signed open-banking data; the contract already limits it to confirming payment to suppliers fixed in the signed plan. |
| `blockhash` randomness is manipulable. | Agreed, documented in the README. Production uses Chainlink VRF or drand. For a prototype it keeps tests deterministic. |
| What stops auditor + rep + charity colluding? | Auditor is randomly drawn so the charity cannot pick a friend; deposits are slashed; anyone can challenge within 7 days and gets the slashed deposits as reward; a fresh reviewer re-checks. Not impossible, just costly. |
| Why not a database? | Multiple writers, no party all sides trust, public verifiability: all three of the Wüst-Gervais criteria. If one trusted organisation ran it, a database would be cheaper. |
| Why a stablecoin, not ETH? | Donors think in euros; price volatility would break milestone percentages. EU-regulated euro coin (MiCA). Mock token in the prototype. |
| What if nobody challenges (apathy)? | Real weakness. Mitigation: challenge reward, spot-checks (future work), pool of professional checkers. We measure challenge rate in the pilot. |
| Gas costs / scalability? | Few transactions per milestone; target is an Ethereum L2 so fees are cents. Not benchmarked yet. |
| Is the auditor paid? What if no auditor wants to join? | 1.5% fee split auditor/rep. Pool bootstrapping is an organisational challenge, listed as a limitation. |
| What if a charity just rejects everything? | Rejection comes only from the auditor/rep, never the charity; the charity cannot vote on its own milestone. |
| Privacy of beneficiaries? | Photos/invoices encrypted off-chain; only hashes on-chain. Donors are pseudonymous addresses; ZK is future work. |
| Security audit? | Not audited. Prototype only. Next step: static analysis (Slither) and formal review before any real funds. |
| Business model? | Verification fee (already in contract), SaaS for NGOs and grant-makers, same pattern for procurement and aid logistics. |

## Questions for the groups you comment on (1 minute)

Template: **one praise + one specific question tied to their code**.
- "In `<file>:<function>`, what happens if `<edge case>`?"
- "Which part of your threat model has no test yet?"
- "What is the single trusted component in your design, and what does it cost to attack it?"

Submit longer written comments afterwards so they can address them in the January report.

## Known gaps to mention before experts find them

No spot-checks · arbiter unpaid · single trusted oracle · blockhash randomness · no frontend yet · not audited.
Saying this first earns credibility.
