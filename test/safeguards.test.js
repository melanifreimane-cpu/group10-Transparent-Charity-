const { expect } = require("chai");
const { ethers } = require("hardhat");
const { time, loadFixture } = require("@nomicfoundation/hardhat-network-helpers");

const E = (n) => BigInt(n) * 10n ** 6n; // 6-decimals euro stablecoin
const DAY = 24 * 3600;
const State = { Funding: 0, Active: 1, Completed: 2, Fallback: 3 };
const M = { Pending: 0, UnderReview: 1, Challenge: 2, Disputed: 3, Released: 4 };
const SUPPLIER = ethers.id("LV00BANK0000000001");

async function deploy() {
  const [owner, oracle, charity, rep, donor1, donor2, a1, a2, a3, a4, attacker] =
    await ethers.getSigners();
  const token = await (await ethers.getContractFactory("MockEURC")).deploy();
  const escrow = await (await ethers.getContractFactory("CharityEscrow")).deploy(
    await token.getAddress(), oracle.address, E(100), 150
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

async function newProject(f, fundingDays = 14) {
  const fundEnd = (await time.latest()) + fundingDays * DAY;
  const deadlines = [0, fundEnd + 30 * DAY, fundEnd + 60 * DAY, fundEnd + 90 * DAY];
  await f.escrow.connect(f.charity).createProject(
    E(10000), fundEnd, f.rep.address, [1000, 3000, 3000, 3000], deadlines, [SUPPLIER]
  );
  return Number(await f.escrow.projectCount());
}

async function fund(f, id) {
  await f.escrow.connect(f.donor1).donate(id, E(6000), 0);
  await f.escrow.connect(f.donor2).donate(id, E(4000), 0);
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

const balances = async (f, addrs) => Promise.all(addrs.map((a) => f.token.balanceOf(a)));

describe("Safeguards: money never gets stuck, the bank check means something", () => {
  it("dispute deadline: an absent arbiter cannot lock funds", async () => {
    const f = await loadFixture(deploy);
    const id = await newProject(f);
    await fund(f, id);
    await f.escrow.connect(f.charity).signPlan(id);

    const who = [...f.auditors.map((a) => a.address), f.rep.address, f.attacker.address];
    const before = await balances(f, who);
    await submitAndApprove(f, id, 1);
    await f.escrow.connect(f.attacker).challenge(id, 1);
    const { arbiter } = await f.escrow.getMilestone(id, 1);
    const arb = f.auditors.find((a) => a.address === arbiter);

    // too early: the arbiter still has time to decide
    await expect(f.escrow.resolveDisputeTimeout(id, 1)).to.be.revertedWith("dispute not expired");

    await time.increase(15 * DAY);
    await expect(f.escrow.connect(arb).resolveDispute(id, 1, true)).to.be.revertedWith("dispute expired");
    await f.escrow.resolveDisputeTimeout(id, 1); // anyone may call it
    expect((await f.escrow.getProject(id)).state).to.equal(State.Fallback);

    // auditor, rep and challenger all have their stakes back
    expect(await balances(f, who)).to.deep.equal(before);
    // and it can only happen once
    await expect(f.escrow.resolveDisputeTimeout(id, 1)).to.be.revertedWith("not active");

    // donors reclaim the unspent 90%, nothing is left behind in the escrow
    await f.escrow.connect(f.donor1).claimFallback(id);
    await f.escrow.connect(f.donor2).claimFallback(id);
    expect(await f.token.balanceOf(f.ea)).to.equal(0n);
  });

  it("sign deadline: a charity that never signs cannot lock donations", async () => {
    const f = await loadFixture(deploy);
    const id = await newProject(f);
    await fund(f, id);
    await expect(f.escrow.connect(f.donor1).refundUnfunded(id)).to.be.revertedWith("not refundable");

    await time.increase(29 * DAY); // 14 days funding + 14 days to sign have passed
    await expect(f.escrow.connect(f.charity).signPlan(id)).to.be.revertedWith("sign window closed");

    const b = await f.token.balanceOf(f.donor1.address);
    await f.escrow.connect(f.donor1).refundUnfunded(id);
    expect(await f.token.balanceOf(f.donor1.address)).to.equal(b + E(6000));
  });

  it("bounded deadlines: a charity cannot postpone fallback forever", async () => {
    const f = await loadFixture(deploy);
    const create = (fundEnd, deadlines) => f.escrow.connect(f.charity).createProject(
      E(10000), fundEnd, f.rep.address, [1000, 3000, 3000, 3000], deadlines, [SUPPLIER]
    );
    const now = await time.latest();
    const fundEnd = now + 14 * DAY;
    const far = 2n ** 63n;

    await expect(create(fundEnd, [0, far, far + 1n, far + 2n])).to.be.revertedWith("project too long");
    await expect(create(fundEnd, [0, fundEnd + 60 * DAY, fundEnd + 30 * DAY, fundEnd + 90 * DAY]))
      .to.be.revertedWith("deadlines must increase");
    await expect(create(fundEnd, [0, fundEnd - 1, fundEnd + 30 * DAY, fundEnd + 90 * DAY]))
      .to.be.revertedWith("deadlines must increase"); // first milestone before funding even closes
    const lateFund = now + 200 * DAY;
    await expect(create(lateFund, [0, lateFund + 30 * DAY, lateFund + 60 * DAY, lateFund + 90 * DAY]))
      .to.be.revertedWith("funding too long");
  });

  it("bank check: a token payment does not count, real supplier payments add up", async () => {
    const f = await loadFixture(deploy);
    const id = await newProject(f);
    await fund(f, id);
    await f.escrow.connect(f.charity).signPlan(id);
    await f.escrow.connect(f.charity).submitEvidence(id, 1, ethers.id("ev"));

    await f.escrow.connect(f.oracle).attestPayment(id, 1, SUPPLIER, 1n); // 0.000001 EUR
    expect((await f.escrow.getMilestone(id, 1)).autoCheck).to.equal(false);

    // two invoices on a 3,000 EUR milestone: 1,200 + 1,200 = 80%
    await f.escrow.connect(f.oracle).attestPayment(id, 1, SUPPLIER, E(1200));
    expect((await f.escrow.getMilestone(id, 1)).autoCheck).to.equal(false);
    await f.escrow.connect(f.oracle).attestPayment(id, 1, SUPPLIER, E(1200));
    expect((await f.escrow.getMilestone(id, 1)).autoCheck).to.equal(true);
  });

  it("a dispute is resolved exactly once", async () => {
    const f = await loadFixture(deploy);
    const id = await newProject(f);
    await fund(f, id);
    await f.escrow.connect(f.charity).signPlan(id);
    await submitAndApprove(f, id, 1);
    await f.escrow.connect(f.attacker).challenge(id, 1);
    const m = await f.escrow.getMilestone(id, 1);
    const arb = f.auditors.find((a) => a.address === m.arbiter);

    await f.escrow.connect(arb).resolveDispute(id, 1, true);
    const escrowBal = await f.token.balanceOf(f.ea);
    await expect(f.escrow.connect(arb).resolveDispute(id, 1, true)).to.be.revertedWith("not active");
    await expect(f.escrow.connect(arb).resolveDispute(id, 1, false)).to.be.revertedWith("not active");
    expect(await f.token.balanceOf(f.ea)).to.equal(escrowBal); // no second payout
  });

  it("fallback goes through the milestone in progress, so its deposits are always settled", async () => {
    const f = await loadFixture(deploy);
    const id = await newProject(f);
    await fund(f, id);
    await f.escrow.connect(f.charity).signPlan(id);
    const aud = await submitAndApprove(f, id, 1);
    const audBefore = await f.token.balanceOf(aud.address);

    await time.increase(75 * DAY); // milestone 2's deadline has passed while milestone 1 is open
    await expect(f.escrow.triggerFallback(id, 2)).to.be.revertedWith("previous milestone open");

    await f.escrow.release(id, 1); // milestone 1 finishes normally, deposits come back
    expect(await f.token.balanceOf(aud.address)).to.be.gt(audBefore);
    expect((await f.escrow.getMilestone(id, 1)).state).to.equal(M.Released);

    await f.escrow.triggerFallback(id, 2); // now the missed deadline counts
    expect((await f.escrow.getProject(id)).state).to.equal(State.Fallback);
  });
});
