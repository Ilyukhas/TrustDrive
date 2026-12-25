pragma solidity ^0.8.20;

import {CarRegistry} from "./CarRegistry.sol";
import {DisputeResolver, IRentalEscrow} from "./DisputeResolver.sol";

contract RentalEscrow is IRentalEscrow {
    enum Status {
        None,
        Booked,
        Active,
        ReturnRequested,
        Completed,
        Cancelled,
        Disputed,
        AwaitingReceipt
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
    mapping(uint256 => bool) private disputedBeforeHandover;
    uint256 private constant RETURN_TIMEOUT = 24 hours;
    uint256 public nextRentalId;
    mapping(uint256 => Rental) public rentals;
    mapping(uint256 => bool) public carBusy;
    mapping(address => uint256) public balances;
    mapping(uint256 => uint256) public returnRequestedAt;

    event RentalBooked(uint256 indexed rentalId, uint256 indexed carId, address indexed renter);
    event BookingCancelled(uint256 indexed rentalId);
    event HandoverConfirmed(uint256 indexed rentalId);
    event RentalStarted(uint256 indexed rentalId);
    event AccessGranted(uint256 indexed rentalId, uint256 indexed carId, address indexed renter);
    event DisputeOpened(uint256 indexed rentalId, address indexed openedBy);
    event DisputeResolved(uint256 indexed rentalId, uint256 renterDeposit, uint256 ownerDeposit);
    event ReturnRequested(uint256 indexed rentalId);
    event ReturnTimedOut(uint256 indexed rentalId);
    event RentalCompleted(uint256 indexed rentalId);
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
        carBusy[carId] = true;
        emit RentalBooked(rentalId, carId, msg.sender);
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

    function confirmHandover(uint256 rentalId) external {
        Rental storage rental = rentals[rentalId];
        require(
            rental.status == Status.Booked,
            unicode"Действие недоступно в текущем статусе аренды"
        );
        require(msg.sender == rental.owner);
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
        rental.status = Status.Active;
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
        require(
            block.timestamp < returnRequestedAt[rentalId] + RETURN_TIMEOUT,
            unicode"Срок подтверждения возврата истёк"
        );
        rental.status = Status.Completed;
        carBusy[rental.carId] = false;
        balances[rental.owner] += rental.payment;
        balances[rental.renter] += rental.deposit;
        emit RentalCompleted(rentalId);
    }

    function claimReturnTimeout(uint256 rentalId) external {
        Rental storage rental = rentals[rentalId];
        require(
            rental.status == Status.ReturnRequested,
            unicode"Действие недоступно в текущем статусе аренды"
        );
        require(msg.sender == rental.renter);
        require(
            block.timestamp >= returnRequestedAt[rentalId] + RETURN_TIMEOUT,
            unicode"С момента запроса возврата ещё не прошло 24 часа"
        );

        rental.status = Status.Completed;
        carBusy[rental.carId] = false;
        balances[rental.owner] += rental.payment;
        balances[rental.renter] += rental.deposit;
        emit ReturnTimedOut(rentalId);
    }

    function openDispute(uint256 rentalId) external {
        _openDispute(rentalId);
    }

    function openDisputeWithDetails(uint256 rentalId, DisputeResolver.Claim calldata claim) external {
        _openDispute(rentalId);
        disputeResolver.registerDispute(rentalId, msg.sender, claim);
    }

    function _openDispute(uint256 rentalId) private {
        Rental storage rental = rentals[rentalId];
        require(msg.sender == rental.owner || msg.sender == rental.renter);
        require(address(disputeResolver) != address(0));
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
        if (status == Status.ReturnRequested) {
            require(
                block.timestamp < returnRequestedAt[rentalId] + RETURN_TIMEOUT,
                unicode"Срок открытия спора истёк"
            );
        }
        disputedBeforeHandover[rentalId] = status == Status.Booked || status == Status.AwaitingReceipt;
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
        carBusy[rental.carId] = false;
        balances[rental.renter] += renterDeposit + paymentRefund;
        balances[rental.owner] += ownerCompensation + rental.payment - paymentRefund;
        emit DisputeResolved(rentalId, renterDeposit, ownerCompensation);
        emit RentalCompleted(rentalId);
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
