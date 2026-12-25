pragma solidity ^0.8.20;

import {CarRegistry} from "./CarRegistry.sol";
import {RentalEscrow} from "./RentalEscrow.sol";
import {DisputeResolver} from "./DisputeResolver.sol";
import {VehicleCondition} from "./VehicleCondition.sol";

contract DisputeView {
    struct DisputeCard {
        RentalEscrow.Rental rental;
        CarRegistry.Car car;
        CarRegistry.CarDetails carDetails;
        uint256 bookedAt;
        uint256 handoverDeadline;
        uint256 startedAt;
        uint256 expectedReturnAt;
        uint256 returnRequestedAt;
        DisputeResolver.Dispute dispute;
        DisputeResolver.DisputeInfo info;
        VehicleCondition.Report handoverCondition;
        VehicleCondition.Report returnCondition;
        bool requiresCondition;
        bool vehicleReturned;
    }

    RentalEscrow public immutable escrow;

    constructor(RentalEscrow escrow_) {
        require(address(escrow_) != address(0));
        escrow = escrow_;
    }

    function getDisputeCard(uint256 rentalId) external view returns (DisputeCard memory card) {
        DisputeResolver resolver = escrow.disputeResolver();
        require(rentalId < escrow.nextRentalId() && address(resolver) != address(0));
        card.dispute = resolver.getDispute(rentalId);
        require(card.dispute.openedBy != address(0), unicode"Карточка спора не найдена");
        (
            card.rental.carId,
            card.rental.owner,
            card.rental.renter,
            card.rental.daysCount,
            card.rental.payment,
            card.rental.deposit,
            card.rental.status
        ) = escrow.rentals(rentalId);
        CarRegistry registry = escrow.registry();
        (card.car.id, card.car.owner, card.car.model, card.car.pricePerDay, card.car.depositAmount, card.car.isActive) =
            registry.cars(card.rental.carId);
        card.carDetails = registry.getCarDetails(card.rental.carId);
        card.bookedAt = escrow.bookedAt(rentalId);
        card.handoverDeadline = escrow.handoverDeadline(rentalId);
        card.startedAt = escrow.startedAt(rentalId);
        card.expectedReturnAt = escrow.expectedReturnAt(rentalId);
        card.returnRequestedAt = escrow.returnRequestedAt(rentalId);
        card.info = resolver.getDisputeInfo(rentalId);
        VehicleCondition condition = escrow.vehicleCondition();
        card.requiresCondition = address(condition) != address(0);
        card.vehicleReturned = escrow.vehicleReturned(rentalId);
        if (card.requiresCondition) {
            card.handoverCondition = condition.getReport(rentalId, VehicleCondition.Stage.Handover);
            card.returnCondition = condition.getReport(rentalId, VehicleCondition.Stage.Return);
        }
    }
}
