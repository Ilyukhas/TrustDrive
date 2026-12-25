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

    uint256 public constant RESPONSE_PERIOD = 24 hours;
    uint256 public constant REVIEW_PERIOD = 48 hours;

    event DisputeFiled(uint256 indexed rentalId, address indexed openedBy, uint256 responseDeadline);
    event ResponseSubmitted(uint256 indexed rentalId, address indexed author);
    event DecisionRecorded(uint256 indexed rentalId, uint256 paymentRefund, uint256 ownerCompensation);
    event BackupArbiterSet(address indexed backupArbiter);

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
        emit DisputeFiled(rentalId, openedBy, dispute.responseDeadline);
    }

    function submitResponse(uint256 rentalId, string calldata response, string calldata evidenceURI) external {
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
        escrow.settleDispute(rentalId, paymentRefund, ownerCompensation);
        emit DecisionRecorded(rentalId, paymentRefund, ownerCompensation);
    }

    function getDispute(uint256 rentalId) external view returns (Dispute memory) {
        return disputes[rentalId];
    }
}
