pragma solidity ^0.8.20;

import {CarRegistry} from "./CarRegistry.sol";

contract RentalEscrow {
    enum Status {
        None,
        Booked,
        Active,
        ReturnRequested,
        Completed,
        Cancelled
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
    uint256 private constant RETURN_TIMEOUT = 24 hours;
    uint256 public nextRentalId;
    mapping(uint256 => Rental) public rentals;
    mapping(uint256 => bool) public carBusy;
    mapping(address => uint256) public balances;
    mapping(uint256 => uint256) public returnRequestedAt;

    event RentalBooked(uint256 indexed rentalId, uint256 indexed carId, address indexed renter);
    event BookingCancelled(uint256 indexed rentalId);
    event RentalStarted(uint256 indexed rentalId);
    event ReturnRequested(uint256 indexed rentalId);
    event ReturnTimedOut(uint256 indexed rentalId);
    event RentalCompleted(uint256 indexed rentalId);
    event Withdrawn(address indexed account, uint256 amount);

    constructor(CarRegistry registry_) {
        require(address(registry_) != address(0), "Invalid registry");
        registry = registry_;
    }

    function bookCar(uint256 carId, uint256 daysCount) external payable returns (uint256 rentalId) {
        CarRegistry.Car memory car = registry.getCar(carId);
        require(daysCount > 0, "Invalid duration");
        require(msg.sender != car.owner, "Owner cannot rent");
        require(!carBusy[carId], "Car busy");
        uint256 payment = car.pricePerDay * daysCount;
        require(msg.value == payment + car.depositAmount, "Incorrect payment");
        rentalId = nextRentalId++;
        rentals[rentalId] = Rental(carId, car.owner, msg.sender, daysCount, payment, car.depositAmount, Status.Booked);
        carBusy[carId] = true;
        emit RentalBooked(rentalId, carId, msg.sender);
    }

    function cancelBooking(uint256 rentalId) external {
        Rental storage rental = rentals[rentalId];

        require(rental.status == Status.Booked, "Invalid status");
        require(msg.sender == rental.renter, "Only renter");

        rental.status = Status.Cancelled;
        carBusy[rental.carId] = false;
        balances[rental.renter] += rental.payment + rental.deposit;

        emit BookingCancelled(rentalId);
    }

    function confirmHandover(uint256 rentalId) external {
        Rental storage rental = rentals[rentalId];
        require(rental.status == Status.Booked, "Invalid status");
        require(msg.sender == rental.owner, "Only owner");
        rental.status = Status.Active;
        emit RentalStarted(rentalId);
    }

    function requestReturn(uint256 rentalId) external {
        Rental storage rental = rentals[rentalId];
        require(rental.status == Status.Active, "Invalid status");
        require(msg.sender == rental.renter, "Only renter");
        rental.status = Status.ReturnRequested;
        returnRequestedAt[rentalId] = block.timestamp;
        emit ReturnRequested(rentalId);
    }

    function confirmReturn(uint256 rentalId) external {
        Rental storage rental = rentals[rentalId];
        require(rental.status == Status.ReturnRequested, "Invalid status");
        require(msg.sender == rental.owner, "Only owner");
        require(block.timestamp < returnRequestedAt[rentalId] + RETURN_TIMEOUT, "Return deadline passed");
        rental.status = Status.Completed;
        carBusy[rental.carId] = false;
        balances[rental.owner] += rental.payment;
        balances[rental.renter] += rental.deposit;
        emit RentalCompleted(rentalId);
    }

    function claimReturnTimeout(uint256 rentalId) external {
        Rental storage rental = rentals[rentalId];
        require(rental.status == Status.ReturnRequested, "Invalid status");
        require(msg.sender == rental.renter, "Only renter");
        require(block.timestamp >= returnRequestedAt[rentalId] + RETURN_TIMEOUT, "Return deadline not reached");

        rental.status = Status.Completed;
        carBusy[rental.carId] = false;
        balances[rental.owner] += rental.payment;
        balances[rental.renter] += rental.deposit;
        emit ReturnTimedOut(rentalId);
    }

    function withdraw() external {
        uint256 amount = balances[msg.sender];
        require(amount > 0, "Nothing to withdraw");
        balances[msg.sender] = 0;
        (bool success,) = payable(msg.sender).call{value: amount}("");
        require(success, "Transfer failed");
        emit Withdrawn(msg.sender, amount);
    }
}
