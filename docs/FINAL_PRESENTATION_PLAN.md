# Final presentation plan: Monday 14 Dec, auditorium 18

**Slot:** ~15 min per group = **7 min talk** + 2 × 1 min commenting groups + expert questions. 11 groups, so the timing is tight: start the instant the previous group leaves.

## Before Monday

| By | To do | Owner |
|---|---|---|
| Thu 10 Dec | Push repo to GitHub (public, or give lecturer/experts access). Check `npm install && npm test` works on a clean clone. | Aigars |
| Thu 10 Dec | Rehearse the talk with a timer, twice. Cut anything that runs over 7:00. | all |
| **Fri 11 Dec** | **Paste the GitHub link into the course Google Sheet.** | Milana |
| Fri 11 Dec | Read the code of your two assigned groups and prepare 1 specific question each. | Melani, Raimonds |
| Mon 14 Dec | Arrive early. Slide 4 shows the demo output, so no live run is needed; still keep a terminal open in the repo with `npm run demo` run once, in case an expert asks to see it run. | all |

Experts will read the code beforehand, so the README and tests are part of the presentation.

## 7-minute structure (follows the lecturer's five suggested elements)

**7 slides, three speakers, ~2:20 each.** Each speaker presents one continuous block of slides, hands over by naming the next speaker, and does not speak again. Only two handovers, so the start and the swaps stay quick. The full text is in the speech script (about 6:50 at 130 words per minute).

| # | Time | Slide | Speaker | Content (what to say) |
|---|---|---|---|---|
| 1 | 0:00-0:20 | Title | Milana | Team, one-line pitch: "Follow a donation to where it is spent, and release money only when independent people confirm the work." |
| 2 | 0:20-1:05 | **Rationale** | Milana | Principal-agent gap. Only ~20% of first-time donors give again. Earlier projects (Giveth, Alice) locked donations until milestones were met, but one named reviewer approved with nothing to lose. |
| 3 | 1:05-2:20 | **The design** | Milana | Staged 10/30/30/30 escrow; three checks (bank data ≥ 80% paid to plan suppliers, drawn auditor, beneficiary rep); 7-day challenge; deposits slashed on fraud. Charity never votes. → "Aigars will show you that it works." |
| 4 | 2:20-3:10 | **Proof it works** | Aigars | Static slide with an excerpt of the `npm run demo` output (no live run): attacks blocked incl. the 1-cent payment, collusion caught, donor gets 6,000 EUR back. 18 automated tests, reproducible from GitHub. |
| 5 | 3:10-4:40 | **Obstacles & what we're proud of** | Aigars | See below. → "Raimonds will tell you where we go next." |
| 6 | 4:40-6:05 | **Future & commercialisation** | Raimonds | Chainlink VRF, paying suppliers directly from escrow, multi-source bank oracle, L2 testnet + audit. Latvian pilot with a PBO charity. The contract already pays checkers a 1.5% fee; a platform fee on top is our business hypothesis, not yet in the code. Privacy: only hashes on-chain; MiCA/AML/GDPR need legal review. |
| 7 | 6:05-6:50 | **Takeaways** | Raimonds | Three lessons (below). "Thank you, questions?" |

### Slide 5: obstacles and pride

**Key obstacles**
- **The oracle problem.** A hash proves a file did not change, not that it is true. Code cannot see a shelter.
- **Collusion between checkers and the charity**, the hardest threat in our model.
- *Engineering:* making sure money can never get stuck. Every path ends with funds released or returned: if the charity never signs, if a deadline is missed, or if a reviewer stops answering.

**Proud of**
- We did not pretend to solve the oracle problem. We made cheating costly: checkers drawn by the contract, deposits, public challenge, bank-verified supplier accounts.
- Every attack we defend against has an automated test (18 tests).
- The operator has no function that can move donor funds, though it does decide who is in the checker pool.
- The whole story is reproducible by anyone with one command.

Privacy versus AML/GDPR is covered on slide 6 (Raimonds), not here.

### Slide 7: takeaways

1. Verifying **off-chain reality** is the hard part of blockchain business cases, not writing the transfer.
2. Design incentives, not just code: deposits + drawn checkers + challenge beat "trust the checker".
3. Ask "do we need a blockchain?" first (Wüst & Gervais). Here the trust problem is the product.

## Likely questions (short answers: say "we will cover it in the report" if it takes >20 s)

| Question | Short answer |
|---|---|
| Who runs the bank oracle? Isn't it a trusted party? | Yes. The oracle problem is reduced, not removed. Production: several attesters / signed open-banking data; the contract already limits it to confirming payment to suppliers fixed in the signed plan. |
| `blockhash` randomness is manipulable. | Agreed, documented in the README. A charity could time its submission to get a preferred auditor. Production uses Chainlink VRF or drand. |
| What stops auditor + rep + charity colluding? | The contract draws the auditor, so the charity cannot simply name a friend; deposits are slashed; anyone can challenge within 7 days and gets the slashed deposits as reward; a different reviewer re-checks. Not impossible, just costly; deposits are still too small relative to milestones. |
| Why not a database? | Multiple writers, no party all sides trust, public verifiability: all three of the Wüst-Gervais criteria. If one trusted organisation ran it, a database would be cheaper. |
| Why a stablecoin, not ETH? | Donors think in euros; price volatility would break milestone percentages. EU-regulated euro coin (MiCA). Mock token in the prototype. |
| What if nobody challenges (apathy)? | Real weakness. Mitigation: challenge reward, spot-checks (future work), pool of professional checkers. We measure challenge rate in the pilot. |
| Gas costs / scalability? | Few transactions per milestone; target is an Ethereum L2 so fees are cents. Not benchmarked yet. |
| Is the auditor paid? What if no auditor wants to join? | 1.5% fee split auditor/rep. Pool bootstrapping is an organisational challenge, listed as a limitation. |
| Why would anyone be a checker for 1.5%? | At 1.5%, the fee only covers verification for larger projects. In a small pilot, the realistic checkers are municipal social services, who already inspect such projects, and NGOs that check each other as a condition of using the platform. Grant-makers already pay for monitoring of their grants, so they are the natural payer. One pilot metric is verification cost per 100 euros. Paying the arbiter and a minimum fee per milestone are on our roadmap. |
| Why not pay the supplier directly from escrow? | Good point, that's our planned next design. If the escrow pays the supplier account fixed in the plan, nobody needs to check whether the charity paid, and the charity doesn't need to pre-finance materials. What remains to verify is whether the work was done. |
| What if the arbiter disappears? | The arbiter has 14 days. After that, anyone can call `resolveDisputeTimeout`: everyone's stake is refunded and donors reclaim the unspent money. |
| Can a checker kill a project by rejecting? | Yes, in the prototype a rejection costs nothing and can't be appealed. In the next version a rejection needs a deposit too and can be challenged, the same as an approval. |
| How is this different from Giveth or Alice? | They used one named reviewer with no stake. We draw checkers who post deposits, add a public challenge with a reward, and let the donor choose a fallback. |
| Who wrote the code? | We worked on it as a group; each of us can explain our part, and the commit history shows the steps. |
| What if a charity just rejects everything? | Rejection comes only from the auditor/rep, never the charity; the charity cannot vote on its own milestone. |
| Privacy of beneficiaries? | Photos/invoices encrypted off-chain; only hashes on-chain. Donors are pseudonymous addresses; ZK is future work. |
| Security audit? | Not audited. Prototype only. Next step: static analysis (Slither) and formal review before any real funds. |
| Business model? | Checker fee already in the contract; a platform fee and SaaS for NGOs and grant-makers are our business hypothesis. |

## Questions for the groups you comment on (1 minute)

Template: **one praise + one specific question tied to their code**.
- "In `<file>:<function>`, what happens if `<edge case>`?"
- "Which part of your threat model has no test yet?"
- "What is the single trusted component in your design, and what does it cost to attack it?"

Submit longer written comments afterwards so they can address them in the January report.

## Known gaps to mention before experts find them

Same list as the README "Known limitations" table. Short versions to say out loud:

- **Predictable randomness:** "Our checker draw is not truly random yet. A charity could time its submission to get a preferred auditor. Production needs verifiable randomness such as Chainlink VRF."
- **One challenge per milestone:** "A colluding group could use it up with a fake challenge. Next version: keep the window open after a rejected challenge."
- **Weak economics:** "In the demo, colluders risk 200 EUR of deposits to unlock 3,000 EUR. That doesn't yet meet our own rule that cheating must cost more than it pays. Deposits must scale with milestone size."
- **Operator power:** "The operator can't move donor funds, but it decides who may check. That trust has to be governed, e.g. by a multisig or the partner organisations."
- **Trusted bank feed:** "The oracle problem is reduced, not removed."
- **Arbiter:** "Disputes are judged by one reviewer who has nothing at stake. In production that would be a paid panel with deposits."
- **Checkers are barely paid:** "At 1.5%, the fee only covers verification for larger projects."
- **Rejecting costs nothing:** "A rejection should also need a deposit and be open to challenge, just like an approval."
- **Charity picks the beneficiary rep** from the approved list: "In production, the municipality or community body would assign the rep."
- **Not implemented:** spot-checks, running-cost share per milestone, web UI, L2 deployment. "Scope cut to the core escrow logic."
- **Pre-financing:** "Small charities need working capital. A better design pays the supplier directly from escrow."
- **Not audited; legal open:** MiCA, AML, GDPR, Latvian PBO tax relief. "Needs legal review before any real money."

Saying this first earns credibility.
