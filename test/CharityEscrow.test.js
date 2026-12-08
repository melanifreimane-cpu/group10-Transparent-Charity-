const { expect } = require("chai");
const { ethers } = require("hardhat");
const { time, loadFixture } = require("@nomicfoundation/hardhat-network-helpers");

const E = (n) => BigInt(n) * 10n ** 6n; // 6-decimals euro stablecoin
const DAY = 24 * 3600;
const State = { Funding: 0, Active: 1, Completed: 2, Fallback: 3 };
const M = { Pending: 0, UnderReview: 1, Challenge: 2, Disputed: 3, Released: 4 };

async function deploy() {
  const [owner, oracle, charity, rep, donor1, donor2, a1, a2, a3, a4, attacker] =
    await ethers.getSigners();
  const token = await (await ethers.getContractFactory("MockEURC")).deploy();
  const escrow = await (await ethers.getContractFactory("CharityEscrow")).deploy(
    await token.getAddress(), oracle.address, E(100), 150 // 100 EUR deposit, 1.5% fee
  );
  const ea = await escrow.getAddress();
  const auditors = [a1, a2, a3, a4];
  for (const a of auditors) {
    await escrow.addAuditor(a.address);
    await token.mint(a.address, E(1000));
    await token.connect(a).approve(ea, ethers.MaxUint256);
  }
  await escrow.setApprovedRep(rep.address, true);
  await token.mint(rep.address, E(1000));
  await token.connect(rep).approve(ea, ethers.MaxUint256);
  for (const d of [donor1, donor2, attacker]) {
    await token.mint(d.address, E(100000));
    await token.connect(d).approve(ea, ethers.MaxUint256);
  }
  return { owner, oracle, charity, rep, donor1, donor2, attacker, auditors, token, escrow, ea };
}

const SUPPLIER = ethers.id("LV00BANK0000000001"); // hash of supplier IBAN, fixed in plan
const FAKE_SUPPLIER = ethers.id("LV00CHARITY-CONTROLLED");

async function newProject(f, target = E(10000), fundingDays = 14) {
  const now = await time.latest();
  const fundEnd = now + fundingDays * DAY;
  const deadlines = [0, fundEnd + 30 * DAY, fundEnd + 60 * DAY, fundEnd + 90 * DAY];
  await f.escrow.connect(f.charity).createProject(
    target, fundEnd, f.rep.address, [1000, 3000, 3000, 3000], deadlines, [SUPPLIER]
  );
  return Number(await f.escrow.projectCount());
}

async function fundAndSign(f, id, backup = 0) {
  await f.escrow.connect(f.donor1).donate(id, E(6000), backup);
  await f.escrow.connect(f.donor2).donate(id, E(4000), 0);
  await f.escrow.connect(f.charity).signPlan(id);
}

async function submitAndApprove(f, id, mi) {
  await f.escrow.connect(f.charity).submitEvidence(id, mi, ethers.id("evidence-" + mi));
  const m = await f.escrow.getMilestone(id, mi);
  const aud = f.auditors.find((a) => a.address === m.auditor);
  await f.escrow.connect(f.oracle).attestPayment(id, mi, SUPPLIER, E(2500));
  await f.escrow.connect(aud).approveAsAuditor(id, mi);
  await f.escrow.connect(f.rep).approveAsBeneficiaryRep(id, mi);
  return aud;
}

describe("CharityEscrow", () => {
  it("happy path: 10/30/30/30 staged release, checkers paid, deposits returned", async () => {
    const f = await loadFixture(deploy);
    const id = await newProject(f);
    await fundAndSign(f, id);

    // 10% released on plan signing
    expect(await f.token.balanceOf(f.charity.address)).to.equal(E(1000));

    for (const mi of [1, 2, 3]) {
      const aud = await submitAndApprove(f, id, mi);
      const before = await f.token.balanceOf(aud.address);
      await expect(f.escrow.release(id, mi)).to.be.revertedWith("window still open");
      await time.increase(7 * DAY + 1);
      await f.escrow.release(id, mi);
      // auditor: deposit returned (+ share of fee) -> never worse off than before this release
      expect(await f.token.balanceOf(aud.address)).to.be.gt(before);
    }
    const p = await f.escrow.getProject(id);
    expect(p.state).to.equal(State.Completed);
    // charity received 100% minus 1.5% fee on the three verified milestones (9000 * 1.5% = 135)
    expect(await f.token.balanceOf(f.charity.address)).to.equal(E(10000) - E(135));
    expect(await f.token.balanceOf(f.ea)).to.equal(0n);
  });

  it("charity cannot release money without all three approvals", async () => {
    const f = await loadFixture(deploy);
    const id = await newProject(f);
    await fundAndSign(f, id);
    await f.escrow.connect(f.charity).submitEvidence(id, 1, ethers.id("ev"));
    await time.increase(8 * DAY);
    await expect(f.escrow.release(id, 1)).to.be.revertedWith("window still open");
    // charity cannot approve its own milestone
    await expect(f.escrow.connect(f.charity).approveAsAuditor(id, 1)).to.be.revertedWith("not allowed");
    await expect(f.escrow.connect(f.charity).approveAsBeneficiaryRep(id, 1)).to.be.revertedWith("not allowed");
    await expect(f.escrow.connect(f.charity).attestPayment(id, 1, SUPPLIER, 1)).to.be.revertedWith("only oracle");
  });

  it("threat: fake supplier is rejected (accounts are fixed in the signed plan)", async () => {
    const f = await loadFixture(deploy);
    const id = await newProject(f);
    await fundAndSign(f, id);
    await f.escrow.connect(f.charity).submitEvidence(id, 1, ethers.id("ev"));
    await expect(f.escrow.connect(f.oracle).attestPayment(id, 1, FAKE_SUPPLIER, E(2500)))
      .to.be.revertedWith("supplier not in signed plan");
  });

  it("threat: milestones must go in order", async () => {
    const f = await loadFixture(deploy);
    const id = await newProject(f);
    await fundAndSign(f, id);
    await expect(f.escrow.connect(f.charity).submitEvidence(id, 2, ethers.id("ev")))
      .to.be.revertedWith("previous milestone open");
  });

  it("threat: collusion is caught by a public challenge, approvers are slashed", async () => {
    const f = await loadFixture(deploy);
    const id = await newProject(f);
    await fundAndSign(f, id);
    const aud = await submitAndApprove(f, id, 1);

    const audBefore = await f.token.balanceOf(aud.address);
    const repBefore = await f.token.balanceOf(f.rep.address);

    await f.escrow.connect(f.attacker).challenge(id, 1); // "attacker" here is an honest whistleblower
    const m = await f.escrow.getMilestone(id, 1);
    expect(m.state).to.equal(M.Disputed);
    expect(m.arbiter).to.not.equal(aud.address); // fresh reviewer
    const arb = f.auditors.find((a) => a.address === m.arbiter);

    const whistleBefore = await f.token.balanceOf(f.attacker.address);
    await f.escrow.connect(arb).resolveDispute(id, 1, true);

    expect((await f.escrow.getProject(id)).state).to.equal(State.Fallback);
    // challenger recovers bond and wins the two slashed deposits (net +200)
    expect(await f.token.balanceOf(f.attacker.address)).to.equal(whistleBefore + E(300));
    // original approvers' deposits are gone and never come back
    expect(await f.token.balanceOf(aud.address)).to.equal(audBefore);
    expect(await f.token.balanceOf(f.rep.address)).to.equal(repBefore);
  });

  it("false challenge: challenger loses the bond to the honest approvers", async () => {
    const f = await loadFixture(deploy);
    const id = await newProject(f);
    await fundAndSign(f, id);
    const aud = await submitAndApprove(f, id, 1);
    await f.escrow.connect(f.attacker).challenge(id, 1);
    const m = await f.escrow.getMilestone(id, 1);
    const arb = f.auditors.find((a) => a.address === m.arbiter);
    const before = await f.token.balanceOf(f.attacker.address);
    await f.escrow.connect(arb).resolveDispute(id, 1, false);
    expect(await f.token.balanceOf(f.attacker.address)).to.equal(before); // bond already paid in, not returned
    expect((await f.escrow.getMilestone(id, 1)).state).to.equal(M.Challenge);
    await f.escrow.release(id, 1); // can be released right away, no second challenge
    await expect(f.escrow.connect(f.attacker).challenge(id, 1)).to.be.reverted;
  });

  it("charity cannot challenge itself; challenges close with the window", async () => {
    const f = await loadFixture(deploy);
    const id = await newProject(f);
    await fundAndSign(f, id);
    await submitAndApprove(f, id, 1);
    await expect(f.escrow.connect(f.charity).challenge(id, 1)).to.be.revertedWith("charity cannot challenge itself");
    await time.increase(7 * DAY + 1);
    await expect(f.escrow.connect(f.attacker).challenge(id, 1)).to.be.revertedWith("window closed");
  });

  it("threat: charity vanishes -> deadline fallback returns unspent funds to donors", async () => {
    const f = await loadFixture(deploy);
    const id = await newProject(f);
    await fundAndSign(f, id);
    await expect(f.escrow.triggerFallback(id, 1)).to.be.revertedWith("deadline not passed");
    await time.increase(45 * DAY);
    await f.escrow.triggerFallback(id, 1);
    expect((await f.escrow.getProject(id)).state).to.equal(State.Fallback);

    const d1 = await f.token.balanceOf(f.donor1.address);
    await f.escrow.connect(f.donor1).claimFallback(id);
    // donor1 gave 6000 of 10000; 9000 unspent -> 5400 back
    expect(await f.token.balanceOf(f.donor1.address)).to.equal(d1 + E(5400));
    await expect(f.escrow.connect(f.donor1).claimFallback(id)).to.be.revertedWith("nothing to claim");
  });

  it("fallback: donor's pre-chosen backup project receives the unspent share", async () => {
    const f = await loadFixture(deploy);
    const id = await newProject(f);                 // project 1
    const backup = await newProject(f, E(10000), 60); // project 2, still open for funding later
    await fundAndSign(f, id, backup);
    await time.increase(45 * DAY);
    await f.escrow.triggerFallback(id, 1);
    await f.escrow.connect(f.donor1).claimFallback(id);
    expect(await f.escrow.contributionOf(backup, f.donor1.address)).to.equal(E(5400));
    expect((await f.escrow.getProject(backup)).totalFunded).to.equal(E(5400));
  });

  it("evidence rejected by a reviewer -> fallback, honest deposits returned", async () => {
    const f = await loadFixture(deploy);
    const id = await newProject(f);
    await fundAndSign(f, id);
    await f.escrow.connect(f.charity).submitEvidence(id, 1, ethers.id("ev"));
    const repBefore = await f.token.balanceOf(f.rep.address);
    await f.escrow.connect(f.rep).approveAsBeneficiaryRep(id, 1);
    const m = await f.escrow.getMilestone(id, 1);
    const aud = f.auditors.find((a) => a.address === m.auditor);
    await f.escrow.connect(aud).reject(id, 1);
    expect((await f.escrow.getProject(id)).state).to.equal(State.Fallback);
    expect(await f.token.balanceOf(f.rep.address)).to.equal(repBefore);
  });

  it("underfunded project: donors refund after the funding deadline", async () => {
    const f = await loadFixture(deploy);
    const id = await newProject(f);
    await f.escrow.connect(f.donor1).donate(id, E(100), 0);
    await time.increase(15 * DAY);
    const b = await f.token.balanceOf(f.donor1.address);
    await f.escrow.connect(f.donor1).refundUnfunded(id);
    expect(await f.token.balanceOf(f.donor1.address)).to.equal(b + E(100));
  });

  it("operator has no way to move donor funds", async () => {
    const f = await loadFixture(deploy);
    // Exact allowlist of state-changing functions. Adding ANY new one fails this test.
    const writes = f.escrow.interface.fragments
      .filter((x) => x.type === "function" && !["view", "pure"].includes(x.stateMutability))
      .map((x) => x.name).sort();
    expect(writes).to.deep.equal([
      "addAuditor", "approveAsAuditor", "approveAsBeneficiaryRep", "challenge", "claimFallback",
      "createProject", "donate", "refundUnfunded", "reject", "release", "removeAuditor",
      "resolveDispute", "resolveDisputeTimeout", "setApprovedRep", "setBankOracle", "signPlan",
      "submitEvidence", "triggerFallback", "attestPayment",
    ].sort());
    // the only owner functions curate who may check; none of them touches balances
    for (const n of ["addAuditor", "removeAuditor", "setApprovedRep", "setBankOracle"]) {
      const args = n === "setApprovedRep" ? [f.attacker.address, true] : [f.attacker.address];
      await expect(f.escrow.connect(f.attacker)[n](...args)).to.be.revertedWith("not owner");
    }
  });
});
