pragma solidity ^0.8.20;

interface IRentalEscrow {
    function resolveDispute(uint256 rentalId, uint256 renterBps) external;
    function settleDispute(uint256 rentalId, uint256 paymentRefund, uint256 ownerCompensation) external;
    function getDisputeTerms(uint256 rentalId)
        external
        view
        returns (address owner, address renter, uint256 payment, uint256 deposit);
}

contract DisputeResolver {
    enum Queue {
        All,
        WaitingForResponse,
        ReadyForArbiter,
        ReadyForBackup,
        Resolved
    }
    enum DecisionType {
        NoRefund,
        PartialRefund,
        FullRefund,
        Compensation,
        Mixed
    }

    struct PayoutPreview {
        uint256 renterPayment;
        uint256 renterDeposit;
        uint256 ownerPayment;
        uint256 ownerDeposit;
        uint256 renterTotal;
        uint256 ownerTotal;
        DecisionType decisionType;
    }
    uint256[] private disputeIds;
    enum Category {
        Other,
        NotDelivered,
        NotAsDescribed,
        Damage,
        LateReturn,
        NotReturned
    }

    struct Evidence {
        string uri;
        string description;
    }

    struct DisputeInfo {
        Category category;
        uint256 openedAt;
        uint256 respondedAt;
        address decidedBy;
        Evidence[] claimEvidence;
        Evidence[] responseEvidence;
    }

    struct Claim {
        string description;
        string evidenceURI;
        uint256 requestedRefund;
        uint256 requestedCompensation;
    }

    struct Dispute {
        address openedBy;
        uint256 responseDeadline;
        Claim claim;
        string response;
        string responseEvidenceURI;
        bool responded;
        bool resolved;
        string decision;
        uint256 paymentRefund;
        uint256 ownerCompensation;
        uint256 resolvedAt;
    }

    mapping(uint256 => Dispute) private disputes;
    mapping(uint256 => DisputeInfo) private disputeInfo;

    uint256 public constant RESPONSE_PERIOD = 24 hours;
    uint256 public constant REVIEW_PERIOD = 48 hours;
    uint256 public constant MAX_EVIDENCE = 5;

    event DisputeFiled(uint256 indexed rentalId, address indexed openedBy, uint256 responseDeadline);
    event ResponseSubmitted(uint256 indexed rentalId, address indexed author);
    event DecisionRecorded(uint256 indexed rentalId, uint256 paymentRefund, uint256 ownerCompensation);
    event BackupArbiterSet(address indexed backupArbiter);
    event CategoryAssigned(uint256 indexed rentalId, Category category);
    event EvidenceSubmitted(uint256 indexed rentalId, address indexed author, string uri, string description);

    IRentalEscrow public immutable escrow;
    address public immutable arbiter;
    address public backupArbiter;
    address private immutable deployer;

    constructor(IRentalEscrow escrow_, address arbiter_) {
        require(address(escrow_) != address(0));
        require(arbiter_ != address(0));
        escrow = escrow_;
        arbiter = arbiter_;
        deployer = msg.sender;
    }

    function setBackupArbiter(address backup_) external {
        require(msg.sender == deployer || msg.sender == arbiter);
        require(backup_ != address(0));
        require(backup_ != arbiter && backup_ != address(escrow));
        backupArbiter = backup_;
        emit BackupArbiterSet(backup_);
    }

    function resolveDispute(uint256 rentalId, uint256 renterBps) external {
        require(msg.sender == arbiter);
        require(disputes[rentalId].openedBy == address(0));
        escrow.resolveDispute(rentalId, renterBps);
    }

    function registerDispute(uint256 rentalId, address openedBy, Claim calldata claim) external {
        _registerDispute(rentalId, openedBy, claim, Category.Other);
    }

    function registerDisputeWithEvidence(
        uint256 rentalId,
        address openedBy,
        Claim calldata claim,
        Category category,
        Evidence[] calldata evidence
    ) external {
        _registerDispute(rentalId, openedBy, claim, category);
        _saveEvidence(rentalId, disputeInfo[rentalId].claimEvidence, evidence, openedBy);
    }

    function _registerDispute(uint256 rentalId, address openedBy, Claim calldata claim, Category category) private {
        require(msg.sender == address(escrow));
        require(disputes[rentalId].openedBy == address(0));
        (address owner, address renter, uint256 payment, uint256 deposit) = escrow.getDisputeTerms(rentalId);
        require(openedBy == owner || openedBy == renter);
        require(
            bytes(claim.description).length > 0 && bytes(claim.description).length <= 4000,
            unicode"Укажите описание спора допустимой длины"
        );
        require(
            bytes(claim.evidenceURI).length <= 1000,
            unicode"Ссылка на доказательства слишком длинная"
        );
        require(
            claim.requestedRefund <= payment && claim.requestedCompensation <= deposit,
            unicode"Требуемая сумма превышает средства аренды"
        );

        Dispute storage dispute = disputes[rentalId];
        dispute.openedBy = openedBy;
        dispute.responseDeadline = block.timestamp + RESPONSE_PERIOD;
        dispute.claim = claim;
        disputeIds.push(rentalId);
        DisputeInfo storage info = disputeInfo[rentalId];
        info.category = category;
        info.openedAt = block.timestamp;
        if (bytes(claim.evidenceURI).length > 0) {
            _addEvidence(rentalId, info.claimEvidence, claim.evidenceURI, "", openedBy);
        }
        emit DisputeFiled(rentalId, openedBy, dispute.responseDeadline);
        emit CategoryAssigned(rentalId, category);
    }

    function submitResponse(uint256 rentalId, string calldata response, string calldata evidenceURI) external {
        _submitResponse(rentalId, response, evidenceURI);
    }

    function submitResponseWithEvidence(uint256 rentalId, string calldata response, Evidence[] calldata evidence)
        external
    {
        _submitResponse(rentalId, response, "");
        _saveEvidence(rentalId, disputeInfo[rentalId].responseEvidence, evidence, msg.sender);
    }

    function _submitResponse(uint256 rentalId, string calldata response, string memory evidenceURI) private {
        Dispute storage dispute = disputes[rentalId];
        require(dispute.openedBy != address(0) && !dispute.resolved, unicode"Нет открытого спора");
        (address owner, address renter,,) = escrow.getDisputeTerms(rentalId);
        require((msg.sender == owner || msg.sender == renter) && msg.sender != dispute.openedBy);
        require(!dispute.responded, unicode"Ответ уже отправлен");
        require(block.timestamp < dispute.responseDeadline, unicode"Срок ответа истёк");
        require(
            bytes(response).length > 0 && bytes(response).length <= 4000,
            unicode"Укажите ответ допустимой длины"
        );
        require(
            bytes(evidenceURI).length <= 1000,
            unicode"Ссылка на доказательства слишком длинная"
        );

        dispute.response = response;
        dispute.responseEvidenceURI = evidenceURI;
        dispute.responded = true;
        DisputeInfo storage info = disputeInfo[rentalId];
        info.respondedAt = block.timestamp;
        if (bytes(evidenceURI).length > 0) {
            _addEvidence(rentalId, info.responseEvidence, evidenceURI, "", msg.sender);
        }
        emit ResponseSubmitted(rentalId, msg.sender);
    }

    function resolveDisputeWithAmounts(
        uint256 rentalId,
        uint256 paymentRefund,
        uint256 ownerCompensation,
        string calldata decision
    ) external {
        Dispute storage dispute = disputes[rentalId];
        require(
            msg.sender == arbiter
                || (msg.sender == backupArbiter
                    && backupArbiter != address(0)
                    && block.timestamp >= dispute.responseDeadline + REVIEW_PERIOD),
            unicode"Только арбитр или резервный арбитр после истечения срока"
        );
        require(dispute.openedBy != address(0) && !dispute.resolved, unicode"Нет открытого спора");
        (address owner, address renter,,) = escrow.getDisputeTerms(rentalId);
        require(
            msg.sender != owner && msg.sender != renter,
            unicode"Участник аренды не может решать свой спор"
        );
        require(
            dispute.responded || block.timestamp >= dispute.responseDeadline,
            unicode"Дождитесь ответа второй стороны или окончания срока"
        );
        require(
            bytes(decision).length > 0 && bytes(decision).length <= 4000,
            unicode"Укажите обоснование решения допустимой длины"
        );

        dispute.resolved = true;
        dispute.decision = decision;
        dispute.paymentRefund = paymentRefund;
        dispute.ownerCompensation = ownerCompensation;
        dispute.resolvedAt = block.timestamp;
        disputeInfo[rentalId].decidedBy = msg.sender;
        escrow.settleDispute(rentalId, paymentRefund, ownerCompensation);
        emit DecisionRecorded(rentalId, paymentRefund, ownerCompensation);
    }

    function getDispute(uint256 rentalId) external view returns (Dispute memory) {
        return disputes[rentalId];
    }

    function getDisputeInfo(uint256 rentalId) external view returns (DisputeInfo memory) {
        return disputeInfo[rentalId];
    }

    function previewDecision(uint256 rentalId, uint256 refund, uint256 compensation)
        external
        view
        returns (PayoutPreview memory result)
    {
        require(
            disputes[rentalId].openedBy != address(0) && !disputes[rentalId].resolved,
            unicode"Нет открытого спора"
        );
        (,, uint256 payment, uint256 deposit) = escrow.getDisputeTerms(rentalId);
        require(refund <= payment, unicode"Возврат превышает оплату аренды");
        require(compensation <= deposit, unicode"Компенсация превышает залог");
        result.renterPayment = refund;
        result.renterDeposit = deposit - compensation;
        result.ownerPayment = payment - refund;
        result.ownerDeposit = compensation;
        result.renterTotal = result.renterPayment + result.renterDeposit;
        result.ownerTotal = result.ownerPayment + result.ownerDeposit;
        if (compensation > 0) result.decisionType = refund > 0 ? DecisionType.Mixed : DecisionType.Compensation;
        else if (refund == payment) result.decisionType = DecisionType.FullRefund;
        else if (refund > 0) result.decisionType = DecisionType.PartialRefund;
    }

    function disputeCount() external view returns (uint256) {
        return disputeIds.length;
    }

    function getDisputePage(Queue queue, uint256 cursor, uint256 limit)
        external
        view
        returns (uint256[] memory ids, uint256 nextCursor)
    {
        require(limit > 0 && limit <= 50 && cursor <= disputeIds.length);
        uint256[] memory found = new uint256[](limit);
        uint256 count;
        uint256 end = cursor + 200;
        if (end > disputeIds.length) end = disputeIds.length;
        while (cursor < end && count < limit) {
            uint256 id = disputeIds[cursor++];
            Dispute storage dispute = disputes[id];
            bool ready = dispute.responded || block.timestamp >= dispute.responseDeadline;
            bool matches = queue == Queue.All || (queue == Queue.Resolved && dispute.resolved)
                || (!dispute.resolved
                    && ((queue == Queue.WaitingForResponse && !ready)
                        || (queue == Queue.ReadyForArbiter && ready)
                        || (queue == Queue.ReadyForBackup
                            && backupArbiter != address(0)
                            && block.timestamp >= dispute.responseDeadline + REVIEW_PERIOD)));
            if (matches) found[count++] = id;
        }
        ids = new uint256[](count);
        for (uint256 i = 0; i < count; i++) ids[i] = found[i];
        nextCursor = cursor;
    }

    function _saveEvidence(uint256 rentalId, Evidence[] storage saved, Evidence[] calldata evidence, address author)
        private
    {
        require(
            saved.length + evidence.length <= MAX_EVIDENCE,
            unicode"Можно приложить не больше пяти доказательств"
        );
        for (uint256 i = 0; i < evidence.length; i++) {
            _addEvidence(rentalId, saved, evidence[i].uri, evidence[i].description, author);
        }
    }

    function _addEvidence(
        uint256 rentalId,
        Evidence[] storage saved,
        string memory uri,
        string memory description,
        address author
    ) private {
        require(
            bytes(uri).length > 0 && bytes(uri).length <= 1000,
            unicode"Проверьте ссылку на доказательство"
        );
        require(
            bytes(description).length <= 500,
            unicode"Описание доказательства слишком длинное"
        );
        saved.push(Evidence(uri, description));
        emit EvidenceSubmitted(rentalId, author, uri, description);
    }
}
