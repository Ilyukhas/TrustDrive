pragma solidity ^0.8.20;

import {CarRegistry} from "./CarRegistry.sol";
import {DisputeResolver, IRentalEscrow} from "./DisputeResolver.sol";
import {VehicleCondition} from "./VehicleCondition.sol";

contract RentalEscrow is IRentalEscrow {
    enum Status {
        None, // 0
        Booked, // 1
        Active, // 2
        ReturnRequested, // 3
        Completed, // 4
        Cancelled, // 5
        Disputed, // 6
        AwaitingReceipt // 7
    }

    struct Rental {
        uint256 carId;
        address owner;
        address renter;
        uint256 daysCount;
        uint256 payment;
        uint256 deposit;
        Status status;
    }

    CarRegistry public immutable registry;
    address private immutable deployer;
    DisputeResolver public disputeResolver;
    VehicleCondition public vehicleCondition;
    mapping(uint256 => bool) public vehicleReturned;
    event VehicleReturned(uint256 indexed rentalId);

    uint256 public constant HANDOVER_TIMEOUT = 24 hours;
    uint256 public constant RETURN_TIMEOUT = 24 hours;
    uint256 public constant LATE_GRACE = 24 hours;
    uint256 public constant LATE_PENALTY_BPS = 1000; // 10% залога
    uint256 public constant OVERDUE_FORCE_AFTER = 72 hours;
    uint256 public constant OVERDUE_FORCE_PENALTY_BPS = 3000; // 30% залога

    uint256 public nextRentalId;
    mapping(uint256 => Rental) public rentals;
    mapping(uint256 => bool) public carBusy;
    mapping(uint256 => uint256) private activeRental;
    mapping(address => uint256) public balances;
    mapping(uint256 => uint256) public returnRequestedAt;

    mapping(uint256 => uint256) public bookedAt;
    mapping(uint256 => uint256) public handoverDeadline;
    mapping(uint256 => uint256) public startedAt;
    mapping(uint256 => uint256) public expectedReturnAt;
    mapping(uint256 => bool) private disputedBeforeHandover;

    event RentalBooked(uint256 indexed rentalId, uint256 indexed carId, address indexed renter);
    event BookingCancelled(uint256 indexed rentalId);
    event BookingRejected(uint256 indexed rentalId);
    event HandoverTimedOut(uint256 indexed rentalId);
    event HandoverConfirmed(uint256 indexed rentalId);
    event ReceiptConfirmed(uint256 indexed rentalId);
    event RentalStarted(uint256 indexed rentalId);
    event AccessGranted(uint256 indexed rentalId, uint256 indexed carId, address indexed renter);
    event ReturnRequested(uint256 indexed rentalId);
    event ReturnTimedOut(uint256 indexed rentalId);
    event OverdueReturnForced(uint256 indexed rentalId, uint256 penalty);
    event LatePenaltyApplied(uint256 indexed rentalId, uint256 penalty);
    event RentalCompleted(uint256 indexed rentalId);
    event DisputeOpened(uint256 indexed rentalId, address indexed openedBy);
    event DisputeResolved(uint256 indexed rentalId, uint256 renterDeposit, uint256 ownerDeposit);
    event Withdrawn(address indexed account, uint256 amount);

    constructor(CarRegistry registry_) {
        require(address(registry_) != address(0));
        registry = registry_;
        deployer = msg.sender;
    }

    function setDisputeResolver(DisputeResolver resolver) external {
        require(msg.sender == deployer);
        require(address(disputeResolver) == address(0));
        require(address(resolver.escrow()) == address(this));
        disputeResolver = resolver;
    }

    function bookCar(uint256 carId, uint256 daysCount) external payable returns (uint256 rentalId) {
        CarRegistry.Car memory car = registry.getCar(carId);
        require(daysCount > 0);
        require(msg.sender != car.owner);
        require(!carBusy[carId], unicode"Автомобиль уже занят");
        uint256 payment = car.pricePerDay * daysCount;
        require(msg.value == payment + car.depositAmount);
        rentalId = nextRentalId++;
        rentals[rentalId] = Rental(carId, car.owner, msg.sender, daysCount, payment, car.depositAmount, Status.Booked);
        bookedAt[rentalId] = block.timestamp;
        handoverDeadline[rentalId] = block.timestamp + HANDOVER_TIMEOUT;
        carBusy[carId] = true;
        activeRental[carId] = rentalId;
        emit RentalBooked(rentalId, carId, msg.sender);
    }

    function setVehicleCondition(VehicleCondition condition_) external {
        require(msg.sender == deployer && nextRentalId == 0);
        require(address(vehicleCondition) == address(0));
        require(address(condition_.escrow()) == address(this));
        vehicleCondition = condition_;
    }

    function cancelBooking(uint256 rentalId) external {
        Rental storage rental = rentals[rentalId];
        require(
            rental.status == Status.Booked,
            unicode"Действие недоступно в текущем статусе аренды"
        );
        require(msg.sender == rental.renter);
        rental.status = Status.Cancelled;
        carBusy[rental.carId] = false;
        balances[rental.renter] += rental.payment + rental.deposit;
        emit BookingCancelled(rentalId);
    }

    function rejectBooking(uint256 rentalId) external {
        Rental storage rental = rentals[rentalId];
        require(
            rental.status == Status.Booked,
            unicode"Отклонить можно только до подтверждения передачи"
        );
        require(msg.sender == rental.owner);
        rental.status = Status.Cancelled;
        carBusy[rental.carId] = false;
        balances[rental.renter] += rental.payment + rental.deposit;
        emit BookingRejected(rentalId);
    }

    function claimHandoverTimeout(uint256 rentalId) external {
        Rental storage rental = rentals[rentalId];
        require(
            rental.status == Status.Booked || rental.status == Status.AwaitingReceipt,
            unicode"Передача уже состоялась или аренда завершена"
        );
        require(msg.sender == rental.renter);
        require(
            block.timestamp >= handoverDeadline[rentalId],
            unicode"Срок передачи автомобиля ещё не истёк"
        );
        rental.status = Status.Cancelled;
        carBusy[rental.carId] = false;
        balances[rental.renter] += rental.payment + rental.deposit;
        emit HandoverTimedOut(rentalId);
    }

    function confirmHandover(uint256 rentalId) external {
        Rental storage rental = rentals[rentalId];
        require(
            rental.status == Status.Booked,
            unicode"Действие недоступно в текущем статусе аренды"
        );
        require(msg.sender == rental.owner);
        require(
            block.timestamp < handoverDeadline[rentalId],
            unicode"Срок передачи автомобиля истёк"
        );
        rental.status = Status.AwaitingReceipt;
        emit HandoverConfirmed(rentalId);
    }

    function confirmReceipt(uint256 rentalId) external {
        Rental storage rental = rentals[rentalId];
        require(
            rental.status == Status.AwaitingReceipt,
            unicode"Действие недоступно в текущем статусе аренды"
        );
        require(msg.sender == rental.renter);
        require(
            block.timestamp < handoverDeadline[rentalId],
            unicode"Срок передачи автомобиля истёк"
        );
        rental.status = Status.Active;
        if (address(vehicleCondition) != address(0)) {
            require(
                vehicleCondition.isConfirmed(rentalId, VehicleCondition.Stage.Handover),
                unicode"Подтвердите акт передачи обеими сторонами"
            );
        }
        startedAt[rentalId] = block.timestamp;
        expectedReturnAt[rentalId] = block.timestamp + rental.daysCount * 1 days;
        emit ReceiptConfirmed(rentalId);
        emit RentalStarted(rentalId);
        emit AccessGranted(rentalId, rental.carId, rental.renter);
    }

    function requestReturn(uint256 rentalId) external {
        Rental storage rental = rentals[rentalId];
        require(
            rental.status == Status.Active,
            unicode"Действие недоступно в текущем статусе аренды"
        );
        require(msg.sender == rental.renter);
        rental.status = Status.ReturnRequested;
        returnRequestedAt[rentalId] = block.timestamp;
        emit ReturnRequested(rentalId);
    }

    function confirmReturn(uint256 rentalId) external {
        Rental storage rental = rentals[rentalId];
        require(
            rental.status == Status.ReturnRequested,
            unicode"Действие недоступно в текущем статусе аренды"
        );
        require(msg.sender == rental.owner);
        _checkReturnReport(rentalId);
        vehicleReturned[rentalId] = true;
        require(
            block.timestamp < returnRequestedAt[rentalId] + RETURN_TIMEOUT,
            unicode"Срок подтверждения возврата истёк"
        );
        _completeRental(rentalId, _latePenalty(rentalId, rental));
    }

    function claimReturnTimeout(uint256 rentalId) external {
        Rental storage rental = rentals[rentalId];
        require(
            rental.status == Status.ReturnRequested,
            unicode"Действие недоступно в текущем статусе аренды"
        );
        require(msg.sender == rental.renter);
        _checkReturnReport(rentalId);
        require(
            block.timestamp >= returnRequestedAt[rentalId] + RETURN_TIMEOUT,
            unicode"С момента запроса возврата ещё не прошло 24 часа"
        );
        emit ReturnTimedOut(rentalId);
        _completeRental(rentalId, _latePenalty(rentalId, rental));
    }

    function forceOverdueReturn(uint256 rentalId) external {
        Rental storage rental = rentals[rentalId];
        require(
            rental.status == Status.Active,
            unicode"Принудительное завершение доступно только для активной аренды"
        );
        require(msg.sender == rental.owner);
        require(expectedReturnAt[rentalId] > 0, unicode"Аренда ещё не началась");
        require(
            block.timestamp >= expectedReturnAt[rentalId] + OVERDUE_FORCE_AFTER,
            unicode"Срок принудительного возврата ещё не наступил"
        );
        uint256 penalty = _depositShare(rental.deposit, OVERDUE_FORCE_PENALTY_BPS);
        emit OverdueReturnForced(rentalId, penalty);
        _completeRental(rentalId, penalty);
    }

    function openDispute(uint256 rentalId) external {
        _openDispute(rentalId);
    }

    function openDisputeWithDetails(uint256 rentalId, DisputeResolver.Claim calldata claim) external {
        _openDispute(rentalId);
        disputeResolver.registerDispute(rentalId, msg.sender, claim);
    }

    function openDisputeWithEvidence(
        uint256 rentalId,
        DisputeResolver.Claim calldata claim,
        DisputeResolver.Category category,
        DisputeResolver.Evidence[] calldata evidence
    ) external {
        _openDispute(rentalId);
        disputeResolver.registerDisputeWithEvidence(rentalId, msg.sender, claim, category, evidence);
    }

    function _openDispute(uint256 rentalId) private {
        Rental storage rental = rentals[rentalId];
        require(msg.sender == rental.owner || msg.sender == rental.renter);
        require(
            address(disputeResolver) != address(0),
            unicode"Контракт арбитра ещё не назначен"
        );
        address arbiter = disputeResolver.arbiter();
        require(
            arbiter != rental.owner && arbiter != rental.renter,
            unicode"Арбитр участвует в этой аренде"
        );
        Status status = rental.status;
        require(
            status == Status.Booked || status == Status.AwaitingReceipt || status == Status.Active
                || status == Status.ReturnRequested,
            unicode"В этом статусе нельзя открыть спор"
        );
        if (
            status == Status.ReturnRequested
                && (address(vehicleCondition) == address(0)
                    || vehicleCondition.isConfirmed(rentalId, VehicleCondition.Stage.Return))
        ) {
            require(
                block.timestamp < returnRequestedAt[rentalId] + RETURN_TIMEOUT,
                unicode"Срок открытия спора истёк"
            );
        }
        disputedBeforeHandover[rentalId] = (status == Status.Booked || status == Status.AwaitingReceipt);
        rental.status = Status.Disputed;
        emit DisputeOpened(rentalId, msg.sender);
    }

    function resolveDispute(uint256 rentalId, uint256 renterBps) external override {
        require(msg.sender == address(disputeResolver));
        Rental storage rental = rentals[rentalId];
        require(rental.status == Status.Disputed, unicode"Нет открытого спора");
        require(renterBps <= 10000);
        uint256 renterDeposit = (rental.deposit / 10000) * renterBps + (rental.deposit % 10000) * renterBps / 10000;
        uint256 ownerDeposit = rental.deposit - renterDeposit;
        uint256 paymentRefund = disputedBeforeHandover[rentalId] ? rental.payment : 0;
        _settleDispute(rentalId, paymentRefund, ownerDeposit);
    }

    function getDisputeTerms(uint256 rentalId)
        external
        view
        override
        returns (address owner, address renter, uint256 payment, uint256 deposit)
    {
        Rental storage rental = rentals[rentalId];
        require(rental.status == Status.Disputed, unicode"Нет открытого спора");
        return (rental.owner, rental.renter, rental.payment, rental.deposit);
    }

    function settleDispute(uint256 rentalId, uint256 paymentRefund, uint256 ownerCompensation) external override {
        require(msg.sender == address(disputeResolver));
        _settleDispute(rentalId, paymentRefund, ownerCompensation);
    }

    function _settleDispute(uint256 rentalId, uint256 paymentRefund, uint256 ownerCompensation) private {
        Rental storage rental = rentals[rentalId];
        require(rental.status == Status.Disputed, unicode"Нет открытого спора");
        require(paymentRefund <= rental.payment, unicode"Возврат превышает оплату аренды");
        require(ownerCompensation <= rental.deposit, unicode"Компенсация превышает залог");
        uint256 renterDeposit = rental.deposit - ownerCompensation;
        rental.status = Status.Completed;
        _updateVehicleState(rentalId);
        balances[rental.renter] += renterDeposit + paymentRefund;
        balances[rental.owner] += ownerCompensation + rental.payment - paymentRefund;
        emit DisputeResolved(rentalId, renterDeposit, ownerCompensation);
        emit RentalCompleted(rentalId);
    }

    function _latePenalty(uint256 rentalId, Rental storage rental) private view returns (uint256) {
        if (expectedReturnAt[rentalId] == 0) return 0;
        if (returnRequestedAt[rentalId] <= expectedReturnAt[rentalId] + LATE_GRACE) return 0;
        return _depositShare(rental.deposit, LATE_PENALTY_BPS);
    }

    function _depositShare(uint256 deposit, uint256 bps) private pure returns (uint256) {
        return (deposit / 10000) * bps + (deposit % 10000) * bps / 10000;
    }

    function _completeRental(uint256 rentalId, uint256 penalty) private {
        Rental storage rental = rentals[rentalId];
        rental.status = Status.Completed;
        _updateVehicleState(rentalId);
        balances[rental.owner] += rental.payment + penalty;
        balances[rental.renter] += rental.deposit - penalty;
        if (penalty > 0) emit LatePenaltyApplied(rentalId, penalty);
        emit RentalCompleted(rentalId);
    }

    function _updateVehicleState(uint256 rentalId) private {
        if (
            address(vehicleCondition) != address(0)
                && vehicleCondition.isConfirmed(rentalId, VehicleCondition.Stage.Return)
        ) {
            vehicleReturned[rentalId] = true;
        }
        carBusy[rentals[rentalId].carId] = !_canReleaseCar(rentalId);
    }

    function _checkReturnReport(uint256 rentalId) private view {
        if (address(vehicleCondition) != address(0)) {
            require(
                vehicleCondition.isConfirmed(rentalId, VehicleCondition.Stage.Return),
                unicode"Подтвердите акт возврата или откройте спор"
            );
        }
    }

    function _canReleaseCar(uint256 rentalId) private view returns (bool) {
        return address(vehicleCondition) == address(0) || expectedReturnAt[rentalId] == 0 || vehicleReturned[rentalId]
            || vehicleCondition.isConfirmed(rentalId, VehicleCondition.Stage.Return);
    }

    function markCarReturned(uint256 rentalId) external {
        Rental storage rental = rentals[rentalId];
        require(msg.sender == rental.owner);
        require(
            rental.status == Status.Completed && carBusy[rental.carId] && activeRental[rental.carId] == rentalId,
            unicode"Нет ожидающего возврата автомобиля"
        );
        vehicleReturned[rentalId] = true;
        carBusy[rental.carId] = false;
        emit VehicleReturned(rentalId);
    }

    function withdraw() external {
        uint256 amount = balances[msg.sender];
        require(amount > 0);
        balances[msg.sender] = 0;
        (bool success,) = payable(msg.sender).call{value: amount}("");
        require(success, unicode"Не удалось перевести средства");
        emit Withdrawn(msg.sender, amount);
    }
}
