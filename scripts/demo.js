// Live demo for the Monday presentation:  npx hardhat run scripts/demo.js
// Story: a shelter renovation is funded, paid out in stages, and one attempt to cheat is caught.
const { ethers } = require("hardhat");
const { time } = require("@nomicfoundation/hardhat-network-helpers");

const E = (n) => BigInt(n) * 10n ** 6n;
const fmt = (v) => (Number(v) / 1e6).toLocaleString("en", { minimumFractionDigits: 2 }) + " EUR";
const DAY = 86400;
const step = (t) => console.log("\n\x1b[1m\x1b[36m== " + t + " ==\x1b[0m");
const ok = (t) => console.log("  \x1b[32m✔\x1b[0m " + t);
const bad = (t) => console.log("  \x1b[31m✘\x1b[0m " + t);

async function expectRevert(p, label) {
  try { await p; bad("UNEXPECTED SUCCESS: " + label); }
  catch (e) { ok("blocked: " + label + "  \x1b[90m(" + (e.message.match(/reverted with reason string '(.*?)'/)?.[1] || "reverted") + ")\x1b[0m"); }
}

async function main() {
  const [owner, oracle, charity, rep, donor, whistle, a1, a2, a3] = await ethers.getSigners();
  const token = await (await ethers.getContractFactory("MockEURC")).deploy();
  const escrow = await (await ethers.getContractFactory("CharityEscrow")).deploy(await token.getAddress(), oracle.address, E(100), 150);
  const ea = await escrow.getAddress();
  const auditors = [a1, a2, a3];
  for (const a of auditors) { await escrow.addAuditor(a.address); await token.mint(a.address, E(1000)); await token.connect(a).approve(ea, ethers.MaxUint256); }
  await escrow.setApprovedRep(rep.address, true);
  for (const s of [rep, donor, whistle]) { await token.mint(s.address, E(50000)); await token.connect(s).approve(ea, ethers.MaxUint256); }

  const SUPPLIER = ethers.id("LV-ROOFING-LTD-IBAN"), FAKE = ethers.id("LV-ACCOUNT-CONTROLLED-BY-CHARITY");
  const now = await time.latest();

  step("1. Funding: donor gives 10,000 EUR to a shelter renovation (held in escrow, not by the charity)");
  await escrow.connect(charity).createProject(E(10000), now + 14 * DAY, rep.address, [1000, 3000, 3000, 3000], [0, now + 30 * DAY, now + 60 * DAY, now + 90 * DAY], [SUPPLIER]);
  await escrow.connect(donor).donate(1, E(10000), 0);
  ok("escrow holds " + fmt(await token.balanceOf(ea)) + "; charity holds " + fmt(await token.balanceOf(charity.address)));

  step("2. Plan signed: 10% released so work can start");
  await escrow.connect(charity).signPlan(1);
  ok("charity now holds " + fmt(await token.balanceOf(charity.address)));

  step("3. Milestone 1 (materials): charity submits evidence hash, the contract draws the auditor from the pool");
  await escrow.connect(charity).submitEvidence(1, 1, ethers.id("encrypted-invoice+photos"));
  let m = await escrow.getMilestone(1, 1);
  const aud = auditors.find((a) => a.address === m.auditor);
  ok("auditor drawn: " + aud.address.slice(0, 10) + "…  (charity cannot name its own auditor)");

  step("4. Attack attempts");
  await expectRevert(escrow.connect(oracle).attestPayment(1, 1, FAKE, E(3000)), "invoice paid to an account NOT in the signed plan");
  await expectRevert(escrow.connect(charity).approveAsAuditor(1, 1), "charity approving its own milestone");
  await expectRevert(escrow.release(1, 1), "releasing money before approvals");
  await expectRevert(escrow.connect(charity).submitEvidence(1, 2, ethers.id("skip")), "skipping ahead to milestone 2");
  await escrow.connect(oracle).attestPayment(1, 1, SUPPLIER, 10000n); // 0.01 EUR to the right supplier
  if (!(await escrow.getMilestone(1, 1)).autoCheck) ok("blocked: a token payment does not satisfy the bank check (autoCheck still false)");
  else bad("UNEXPECTED SUCCESS: token payment passed the bank check");

  step("5. Honest path: bank-data check passes; auditor + beneficiary rep approve (each posts a deposit)");
  await escrow.connect(oracle).attestPayment(1, 1, SUPPLIER, E(3000)); ok("automatic check passed (3,000 EUR paid to the approved supplier)");
  await escrow.connect(aud).approveAsAuditor(1, 1); ok("auditor approved, deposit locked");
  await escrow.connect(rep).approveAsBeneficiaryRep(1, 1); ok("beneficiary representative approved, deposit locked");
  m = await escrow.getMilestone(1, 1);
  ok("7-day public challenge window open until " + new Date(Number(m.challengeEnds) * 1000).toISOString().slice(0, 10));

  step("6. Nobody challenges for 7 days -> payment released");
  await time.increase(7 * DAY + 1);
  await escrow.release(1, 1);
  ok("charity holds " + fmt(await token.balanceOf(charity.address)) + "; auditor & rep got their deposits back + fee");

  step("7. Milestone 2: this time the approvers collude on a fake milestone");
  await escrow.connect(charity).submitEvidence(1, 2, ethers.id("FAKE-photos-reused"));
  m = await escrow.getMilestone(1, 2);
  const aud2 = auditors.find((a) => a.address === m.auditor);
  await escrow.connect(oracle).attestPayment(1, 2, SUPPLIER, E(3000));
  await escrow.connect(aud2).approveAsAuditor(1, 2);
  await escrow.connect(rep).approveAsBeneficiaryRep(1, 2);
  ok("colluding approvers signed off; challenge window open");
  const whistleBal = await token.balanceOf(whistle.address);

  step("8. A whistleblower challenges, a different reviewer is drawn and finds fraud");
  await escrow.connect(whistle).challenge(1, 2);
  m = await escrow.getMilestone(1, 2);
  const arb = auditors.find((a) => a.address === m.arbiter);
  ok("new reviewer drawn: " + arb.address.slice(0, 10) + "… (not the original auditor)");
  await escrow.connect(arb).resolveDispute(1, 2, true);
  ok("fraud confirmed -> vault moves to FALLBACK; no further money leaves for the charity");
  ok("colluding auditor's and rep's 100.00 EUR deposits are slashed and never returned");
  ok("whistleblower earned " + fmt((await token.balanceOf(whistle.address)) - whistleBal) + " net");

  step("9. Donor claims the unspent money, without asking the charity");
  const before = await token.balanceOf(donor.address);
  await escrow.connect(donor).claimFallback(1);
  ok("donor recovered " + fmt((await token.balanceOf(donor.address)) - before) + " of the 10,000 EUR (the rest was already released for verified work)");
  console.log("\n\x1b[1mTakeaway:\x1b[0m the contract does not judge the work. People with deposits at stake do, and the contract enforces their verdict.\n");
}
main().catch((e) => { console.error(e); process.exit(1); });
