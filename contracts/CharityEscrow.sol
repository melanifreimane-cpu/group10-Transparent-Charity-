// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

interface IERC20 {
    function transfer(address to, uint256 amount) external returns (bool);
    function transferFrom(address from, address to, uint256 amount) external returns (bool);
}

/**
 * @title CharityEscrow
 * @notice Milestone-based escrow for charity donations (Group 10 prototype).
 *
 * Money is released in stages (default 10/30/30/30). Every verified stage needs
 *   1. an automatic check  - bank-data oracle confirms that >= 80% of the milestone
 *                            was paid to supplier accounts fixed in the signed plan,
 *   2. an independent auditor - drawn by the contract from an approved pool,
 *   3. a beneficiary representative - from an owner-approved list,
 * followed by a 7-day public challenge window. The charity never votes.
 * Approvers post a deposit that is slashed if later found to have approved fraud.
 *
 * Every path ends with funds released or returned: the charity must sign within
 * SIGN_WINDOW, deadlines are bounded, and an arbiter who does not decide within
 * DISPUTE_WINDOW can be timed out.
 *
 * The platform owner can curate pools and the oracle address, but has NO function
 * that moves donor funds. Only the transitions below exist.
 *
 * PROTOTYPE LIMITS (see README): pseudo-randomness uses blockhash (use Chainlink
 * VRF in production); the bank oracle is a trusted address; no spot-checks yet.
 */
contract CharityEscrow {
    // ---------------------------------------------------------------- types
    enum VaultState { Funding, Active, Completed, Fallback }
    enum MState { Pending, UnderReview, Challenge, Disputed, Released }

    struct Milestone {
        uint16 bps;            // share of total funding, basis points
        uint64 deadline;       // submit/approve by this time or fallback is possible
        MState state;
        bytes32 evidenceHash;  // hash of encrypted off-chain invoices/photos
        bool autoCheck;        // bank oracle attested enough payment to approved suppliers
        uint256 attested;      // total supplier payments attested by the bank oracle
        bool auditorOk;        // auditor approved (and posted deposit)
        bool repOk;            // beneficiary rep approved (and posted deposit)
        bool challenged;       // a challenge was already resolved for this milestone
        uint64 challengeEnds;
        uint64 disputeEnds;    // arbiter must decide by this time
        address auditor;
        address arbiter;       // fresh reviewer drawn on dispute
        address challenger;
    }

    struct Project {
        address charity;
        address beneficiaryRep;
        uint256 target;
        uint256 totalFunded;
        uint256 released;      // everything paid out so far (incl. fees)
        uint64 fundingDeadline;
        VaultState state;
        Milestone[] milestones;
        mapping(bytes32 => bool) supplier;          // approved supplier account ids
        mapping(address => uint256) contribution;
        mapping(address => uint256) backupProject;  // donor's pre-chosen fallback
        mapping(address => bool) claimed;
    }

    // -------------------------------------------------------------- storage
    uint256 public constant BPS = 10_000;
    uint64 public constant CHALLENGE_WINDOW = 7 days;
    uint64 public constant DISPUTE_WINDOW = 14 days;        // arbiter must decide within this time
    uint64 public constant SIGN_WINDOW = 14 days;           // charity must sign within this time after funding closes
    uint64 public constant MAX_FUNDING_PERIOD = 180 days;   // funding deadline at most this far ahead
    uint64 public constant MAX_PROJECT_DURATION = 365 days; // last milestone deadline at most this long after funding closes
    uint16 public constant MIN_ATTESTED_BPS = 8_000;        // >= 80% of a milestone must be paid to suppliers

    IERC20 public immutable token;
    address public owner;
    address public bankOracle;
    uint256 public immutable approverDeposit;  // deposit each approver/challenger posts
    uint16 public immutable feeBps;            // checker fee, e.g. 150 = 1.5%

    address[] public auditorPool;
    mapping(address => bool) public isAuditor;
    mapping(address => bool) public isApprovedRep;

    uint256 public projectCount;
    mapping(uint256 => Project) private projects;

    // --------------------------------------------------------------- events
    event ProjectCreated(uint256 indexed id, address indexed charity, uint256 target);
    event Donated(uint256 indexed id, address indexed donor, uint256 amount);
    event PlanSigned(uint256 indexed id);
    event EvidenceSubmitted(uint256 indexed id, uint256 m, bytes32 hash, address auditor);
    event PaymentAttested(uint256 indexed id, uint256 m, bytes32 supplier, uint256 amount);
    event Approved(uint256 indexed id, uint256 m, address indexed approver);
    event ChallengeWindowOpened(uint256 indexed id, uint256 m, uint64 ends);
    event Challenged(uint256 indexed id, uint256 m, address indexed challenger, address arbiter);
    event DisputeResolved(uint256 indexed id, uint256 m, bool fraud);
    event Released(uint256 indexed id, uint256 m, uint256 toCharity, uint256 fee);
    event FallbackTriggered(uint256 indexed id, string reason);
    event FallbackClaimed(uint256 indexed id, address indexed donor, uint256 amount, uint256 backupProject);
    event Completed(uint256 indexed id);

    modifier onlyOwner() { require(msg.sender == owner, "not owner"); _; }

    constructor(address _token, address _oracle, uint256 _approverDeposit, uint16 _feeBps) {
        require(_feeBps <= 300, "fee too high");
        token = IERC20(_token);
        owner = msg.sender;
        bankOracle = _oracle;
        approverDeposit = _approverDeposit;
        feeBps = _feeBps;
    }

    // ------------------------------------------------- curation (no fund access)
    function addAuditor(address a) external onlyOwner {
        require(!isAuditor[a], "exists");
        isAuditor[a] = true;
        auditorPool.push(a);
    }

    function removeAuditor(address a) external onlyOwner {
        require(isAuditor[a], "unknown");
        isAuditor[a] = false;
        for (uint256 i; i < auditorPool.length; i++) {
            if (auditorPool[i] == a) {
                auditorPool[i] = auditorPool[auditorPool.length - 1];
                auditorPool.pop();
                break;
            }
        }
    }

    function setApprovedRep(address r, bool ok) external onlyOwner { isApprovedRep[r] = ok; }
    function setBankOracle(address o) external onlyOwner { bankOracle = o; }

    // ------------------------------------------------------------- 1. funding
    /// @param bps per-milestone shares (must sum to 10000); bps[0] is paid on plan signing
    /// @param deadlines per-milestone deadlines (unix seconds); deadlines[0] unused
    /// @param suppliers approved supplier account ids (e.g. keccak256 of IBAN), fixed in the plan
    function createProject(
        uint256 target,
        uint64 fundingDeadline,
        address rep,
        uint16[] calldata bps,
        uint64[] calldata deadlines,
        bytes32[] calldata suppliers
    ) external returns (uint256 id) {
        require(isApprovedRep[rep], "rep not approved");
        require(bps.length >= 2 && bps.length == deadlines.length, "bad milestones");
        require(suppliers.length > 0, "no suppliers");
        require(target > 0 && fundingDeadline > block.timestamp, "bad funding");
        require(fundingDeadline <= block.timestamp + MAX_FUNDING_PERIOD, "funding too long");

        uint256 sum;
        id = ++projectCount;
        Project storage p = projects[id];
        p.charity = msg.sender;
        p.beneficiaryRep = rep;
        p.target = target;
        p.fundingDeadline = fundingDeadline;

        for (uint256 i; i < bps.length; i++) {
            if (i > 0) {
                uint64 prev = i == 1 ? fundingDeadline : deadlines[i - 1];
                require(deadlines[i] > prev, "deadlines must increase");
            }
            sum += bps[i];
            Milestone storage m = p.milestones.push();
            m.bps = bps[i];
            m.deadline = deadlines[i];
        }
        require(sum == BPS, "bps != 100%");
        require(deadlines[bps.length - 1] <= fundingDeadline + MAX_PROJECT_DURATION, "project too long");
        for (uint256 i; i < suppliers.length; i++) p.supplier[suppliers[i]] = true;
        emit ProjectCreated(id, msg.sender, target);
    }

    /// @param backup optional project id that receives your share if this project falls back (0 = refund me)
    function donate(uint256 id, uint256 amount, uint256 backup) external {
        Project storage p = projects[id];
        require(p.state == VaultState.Funding, "not funding");
        require(block.timestamp <= p.fundingDeadline, "funding closed");
        require(amount > 0 && p.totalFunded + amount <= p.target, "exceeds target");
        require(backup != id && backup <= projectCount, "bad backup");

        p.totalFunded += amount;
        p.contribution[msg.sender] += amount;
        if (backup != 0) p.backupProject[msg.sender] = backup;
        require(token.transferFrom(msg.sender, address(this), amount), "transfer failed");
        emit Donated(id, msg.sender, amount);
    }

    /// If the target is not reached by the deadline, or the charity does not sign the plan
    /// within SIGN_WINDOW after it, donors take their money back.
    function refundUnfunded(uint256 id) external {
        Project storage p = projects[id];
        require(p.state == VaultState.Funding && block.timestamp > p.fundingDeadline, "not refundable");
        require(p.totalFunded < p.target || block.timestamp > p.fundingDeadline + SIGN_WINDOW, "fully funded");
        uint256 c = p.contribution[msg.sender];
        require(c > 0 && !p.claimed[msg.sender], "nothing to refund");
        p.claimed[msg.sender] = true;
        require(token.transfer(msg.sender, c), "transfer failed");
    }

    // ---------------------------------------------------------- 2. plan signed
    function signPlan(uint256 id) external {
        Project storage p = projects[id];
        require(msg.sender == p.charity, "only charity");
        require(p.state == VaultState.Funding && p.totalFunded == p.target, "not fully funded");
        require(block.timestamp <= p.fundingDeadline + SIGN_WINDOW, "sign window closed");
        p.state = VaultState.Active;
        p.milestones[0].state = MState.Released;
        emit PlanSigned(id);
        _pay(p, id, 0, 0);
    }

    // ------------------------------------------------ 3. evidence + approvals
    function submitEvidence(uint256 id, uint256 mi, bytes32 evidenceHash) external {
        Project storage p = projects[id];
        Milestone storage m = p.milestones[mi];
        require(msg.sender == p.charity, "only charity");
        require(p.state == VaultState.Active, "not active");
        require(mi > 0 && p.milestones[mi - 1].state == MState.Released, "previous milestone open");
        require(m.state == MState.Pending, "already submitted");
        require(block.timestamp <= m.deadline, "deadline passed");
        require(evidenceHash != bytes32(0), "empty hash");

        m.evidenceHash = evidenceHash;
        m.state = MState.UnderReview;
        m.auditor = _draw(id, mi, p.charity, p.beneficiaryRep, address(0), address(0));
        emit EvidenceSubmitted(id, mi, evidenceHash, m.auditor);
    }

    /// Automatic check: bank-side data shows the invoice was paid to an approved supplier account.
    function attestPayment(uint256 id, uint256 mi, bytes32 supplierId, uint256 amount) external {
        Project storage p = projects[id];
        Milestone storage m = p.milestones[mi];
        require(msg.sender == bankOracle, "only oracle");
        require(m.state == MState.UnderReview, "not under review");
        require(p.supplier[supplierId], "supplier not in signed plan");
        require(amount > 0, "zero amount");
        m.attested += amount;
        if (m.attested * BPS >= _milestoneAmount(p, mi) * MIN_ATTESTED_BPS) m.autoCheck = true;
        emit PaymentAttested(id, mi, supplierId, amount);
        _maybeOpenWindow(id, mi);
    }

    function approveAsAuditor(uint256 id, uint256 mi) external {
        Milestone storage m = projects[id].milestones[mi];
        require(m.state == MState.UnderReview && msg.sender == m.auditor && !m.auditorOk, "not allowed");
        m.auditorOk = true;
        require(token.transferFrom(msg.sender, address(this), approverDeposit), "deposit failed");
        emit Approved(id, mi, msg.sender);
        _maybeOpenWindow(id, mi);
    }

    function approveAsBeneficiaryRep(uint256 id, uint256 mi) external {
        Project storage p = projects[id];
        Milestone storage m = p.milestones[mi];
        require(m.state == MState.UnderReview && msg.sender == p.beneficiaryRep && !m.repOk, "not allowed");
        m.repOk = true;
        require(token.transferFrom(msg.sender, address(this), approverDeposit), "deposit failed");
        emit Approved(id, mi, msg.sender);
        _maybeOpenWindow(id, mi);
    }

    /// Auditor or beneficiary rep rejects the evidence -> fallback.
    function reject(uint256 id, uint256 mi) external {
        Project storage p = projects[id];
        Milestone storage m = p.milestones[mi];
        require(m.state == MState.UnderReview, "not under review");
        require(msg.sender == m.auditor || msg.sender == p.beneficiaryRep, "not a reviewer");
        _fallback(p, id, mi, "evidence rejected");
    }

    function _maybeOpenWindow(uint256 id, uint256 mi) internal {
        Milestone storage m = projects[id].milestones[mi];
        if (m.autoCheck && m.auditorOk && m.repOk && m.state == MState.UnderReview) {
            m.state = MState.Challenge;
            m.challengeEnds = uint64(block.timestamp) + CHALLENGE_WINDOW;
            emit ChallengeWindowOpened(id, mi, m.challengeEnds);
        }
    }

    // ---------------------------------------------------- 4. challenge window
    /// Anyone can challenge during the window by posting a bond equal to the approver deposit.
    function challenge(uint256 id, uint256 mi) external {
        Project storage p = projects[id];
        Milestone storage m = p.milestones[mi];
        require(m.state == MState.Challenge && block.timestamp < m.challengeEnds, "window closed");
        require(!m.challenged, "already challenged once");
        require(msg.sender != p.charity, "charity cannot challenge itself");

        m.state = MState.Disputed;
        m.challenger = msg.sender;
        // fresh reviewer: not the original auditor, rep, charity or challenger
        m.arbiter = _draw(id, mi, p.charity, p.beneficiaryRep, m.auditor, msg.sender);
        m.disputeEnds = uint64(block.timestamp) + DISPUTE_WINDOW;
        require(token.transferFrom(msg.sender, address(this), approverDeposit), "bond failed");
        emit Challenged(id, mi, msg.sender, m.arbiter);
    }

    function resolveDispute(uint256 id, uint256 mi, bool fraudConfirmed) external {
        Project storage p = projects[id];
        Milestone storage m = p.milestones[mi];
        require(m.state == MState.Disputed && msg.sender == m.arbiter, "not arbiter");
        require(block.timestamp <= m.disputeEnds, "dispute expired");
        require(p.state == VaultState.Active, "not active");  // a dispute is resolved only once
        m.challenged = true;
        emit DisputeResolved(id, mi, fraudConfirmed);

        if (fraudConfirmed) {
            // approvers lose both deposits; challenger gets bond back + reward
            uint256 reward = approverDeposit * 3;
            address ch = m.challenger;
            _fallback(p, id, mi, "fraud confirmed");
            // _fallback skips deposit refunds for disputed milestones (see below)
            require(token.transfer(ch, reward), "payout failed");
        } else {
            // challenger bond is split between the two honest approvers
            m.state = MState.Challenge;
            m.challengeEnds = uint64(block.timestamp);
            require(token.transfer(m.auditor, approverDeposit / 2), "payout failed");
            require(token.transfer(p.beneficiaryRep, approverDeposit - approverDeposit / 2), "payout failed");
        }
    }

    /// Arbiter missed the deadline: nobody is proven guilty, everyone gets their stake back,
    /// and donors get the unspent money.
    function resolveDisputeTimeout(uint256 id, uint256 mi) external {
        Project storage p = projects[id];
        Milestone storage m = p.milestones[mi];
        require(m.state == MState.Disputed && block.timestamp > m.disputeEnds, "dispute not expired");
        require(p.state == VaultState.Active, "not active");  // a dispute is resolved only once
        m.challenged = true;
        _fallback(p, id, mi, "arbiter timeout");
        require(token.transfer(m.auditor, approverDeposit), "refund failed");
        require(token.transfer(p.beneficiaryRep, approverDeposit), "refund failed");
        require(token.transfer(m.challenger, approverDeposit), "refund failed");
    }

    // ------------------------------------------------------------- 5. release
    function release(uint256 id, uint256 mi) external {
        Project storage p = projects[id];
        Milestone storage m = p.milestones[mi];
        require(p.state == VaultState.Active, "not active");
        require(m.state == MState.Challenge && block.timestamp >= m.challengeEnds, "window still open");
        m.state = MState.Released;

        // approvers get their deposits back
        require(token.transfer(m.auditor, approverDeposit), "refund failed");
        require(token.transfer(p.beneficiaryRep, approverDeposit), "refund failed");
        _pay(p, id, mi, feeBps);

        if (mi == p.milestones.length - 1) {
            p.state = VaultState.Completed;
            emit Completed(id);
        }
    }

    function _milestoneAmount(Project storage p, uint256 mi) internal view returns (uint256) {
        return (mi == p.milestones.length - 1)
            ? p.totalFunded - p.released                      // last milestone sweeps rounding dust
            : (p.totalFunded * p.milestones[mi].bps) / BPS;
    }

    function _pay(Project storage p, uint256 id, uint256 mi, uint16 fee) internal {
        uint256 amount = _milestoneAmount(p, mi);
        uint256 f = (amount * fee) / BPS;
        p.released += amount;
        if (f > 0) {
            Milestone storage m = p.milestones[mi];
            require(token.transfer(m.auditor, f / 2), "fee failed");
            require(token.transfer(p.beneficiaryRep, f - f / 2), "fee failed");
        }
        require(token.transfer(p.charity, amount - f), "payout failed");
        emit Released(id, mi, amount - f, f);
    }

    // ---------------------------------------------------------- 6. fallback
    /// Anyone may trigger fallback once a deadline is missed.
    function triggerFallback(uint256 id, uint256 mi) external {
        Project storage p = projects[id];
        Milestone storage m = p.milestones[mi];
        require(p.state == VaultState.Active, "not active");
        require(block.timestamp > m.deadline, "deadline not passed");
        require(mi > 0 && p.milestones[mi - 1].state == MState.Released, "previous milestone open");
        require(m.state == MState.Pending || m.state == MState.UnderReview, "in progress or done");
        _fallback(p, id, mi, "deadline missed");
    }

    function _fallback(Project storage p, uint256 id, uint256 mi, string memory reason) internal {
        Milestone storage m = p.milestones[mi];
        p.state = VaultState.Fallback;
        // honest deposits go back, except when fraud was confirmed (they are slashed)
        if (m.state == MState.UnderReview) {
            if (m.auditorOk) require(token.transfer(m.auditor, approverDeposit), "refund failed");
            if (m.repOk) require(token.transfer(p.beneficiaryRep, approverDeposit), "refund failed");
        }
        emit FallbackTriggered(id, reason);
    }

    /// Unspent funds go to the donor's backup project, or back to the donor - no charity permission needed.
    function claimFallback(uint256 id) external {
        Project storage p = projects[id];
        require(p.state == VaultState.Fallback, "not in fallback");
        uint256 c = p.contribution[msg.sender];
        require(c > 0 && !p.claimed[msg.sender], "nothing to claim");
        p.claimed[msg.sender] = true;

        uint256 share = (c * (p.totalFunded - p.released)) / p.totalFunded;
        uint256 bp = p.backupProject[msg.sender];
        uint256 toBackup;

        if (bp != 0 && projects[bp].state == VaultState.Funding && block.timestamp <= projects[bp].fundingDeadline) {
            Project storage b = projects[bp];
            toBackup = share < b.target - b.totalFunded ? share : b.target - b.totalFunded;
            if (toBackup > 0) {
                b.totalFunded += toBackup;
                b.contribution[msg.sender] += toBackup;
                emit Donated(bp, msg.sender, toBackup);
            }
        }
        if (share > toBackup) require(token.transfer(msg.sender, share - toBackup), "refund failed");
        emit FallbackClaimed(id, msg.sender, share, toBackup);
    }

    // ------------------------------------------------------------ randomness
    /// Prototype randomness - replace with Chainlink VRF / drand in production.
    function _draw(uint256 id, uint256 mi, address x1, address x2, address x3, address x4)
        internal view returns (address)
    {
        uint256 n = auditorPool.length;
        require(n > 0, "empty pool");
        uint256 start = uint256(keccak256(abi.encode(blockhash(block.number - 1), id, mi, block.timestamp))) % n;
        for (uint256 i; i < n; i++) {
            address a = auditorPool[(start + i) % n];
            if (a != x1 && a != x2 && a != x3 && a != x4) return a;
        }
        revert("no eligible checker");
    }

    // ----------------------------------------------------------------- views
    function getProject(uint256 id) external view returns (
        address charity, address rep, uint256 target, uint256 totalFunded, uint256 released, VaultState state, uint256 milestoneCount
    ) {
        Project storage p = projects[id];
        return (p.charity, p.beneficiaryRep, p.target, p.totalFunded, p.released, p.state, p.milestones.length);
    }

    function getMilestone(uint256 id, uint256 mi) external view returns (Milestone memory) {
        return projects[id].milestones[mi];
    }

    function contributionOf(uint256 id, address donor) external view returns (uint256) {
        return projects[id].contribution[donor];
    }
}
