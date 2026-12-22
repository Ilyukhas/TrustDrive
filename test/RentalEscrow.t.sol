pragma solidity ^0.8.20;

import {Test} from "forge-std/Test.sol";
import {CarRegistry} from "../src/CarRegistry.sol";
import {RentalEscrow} from "../src/RentalEscrow.sol";

contract RejectingRenter {
    RentalEscrow public escrow;

    constructor(RentalEscrow escrow_) {
        escrow = escrow_;
    }

    function book() external payable {
        escrow.bookCar{value: msg.value}(0, 2);
    }

    function requestReturn() external {
        escrow.requestReturn(0);
    }

    function withdraw() external {
        escrow.withdraw();
    }
}

contract RentalEscrowTest is Test {
    CarRegistry registry;
    RentalEscrow escrow;
    address owner = makeAddr("owner");
    address renter = makeAddr("renter");
    address stranger = makeAddr("stranger");

    function setUp() public {
        registry = new CarRegistry();
        escrow = new RentalEscrow(registry);
        vm.prank(owner);
        registry.listCar("Toyota", 1 ether, 3 ether);
        vm.deal(renter, 20 ether);
    }

    function book() internal {
        vm.prank(renter);
        escrow.bookCar{value: 5 ether}(0, 2);
    }

    function requestCarReturn() internal {
        book();
        vm.prank(owner);
        escrow.confirmHandover(0);
        vm.prank(renter);
        escrow.requestReturn(0);
    }

    function complete() internal {
        requestCarReturn();
        vm.prank(owner);
        escrow.confirmReturn(0);
    }

    function test_FullCycle() public {
        complete();
        assertEq(escrow.balances(owner), 2 ether);
        assertEq(escrow.balances(renter), 3 ether);
        assertFalse(escrow.carBusy(0));
        assertEq(escrow.nextRentalId(), 1);
        (
            uint256 carId,
            address carOwner,
            address carRenter,
            uint256 daysCount,
            uint256 payment,
            uint256 deposit,
            RentalEscrow.Status status
        ) = escrow.rentals(0);
        assertEq(carId, 0);
        assertEq(carOwner, owner);
        assertEq(carRenter, renter);
        assertEq(daysCount, 2);
        assertEq(payment, 2 ether);
        assertEq(deposit, 3 ether);
        assertEq(uint256(status), uint256(RentalEscrow.Status.Completed));
        vm.prank(owner);
        escrow.withdraw();
        vm.prank(renter);
        escrow.withdraw();
        assertEq(owner.balance, 2 ether);
        assertEq(renter.balance, 18 ether);
        assertEq(address(escrow).balance, 0);
        assertEq(escrow.balances(owner), 0);
        assertEq(escrow.balances(renter), 0);
    }

    function test_RebookAfterReturn() public {
        complete();
        book();
        assertTrue(escrow.carBusy(0));
        assertEq(escrow.nextRentalId(), 2);
    }

    function test_CancelBooking() public {
        book();

        vm.prank(renter);
        escrow.cancelBooking(0);

        (,,,,,, RentalEscrow.Status status) = escrow.rentals(0);
        assertEq(uint256(status), uint256(RentalEscrow.Status.Cancelled));
        assertFalse(escrow.carBusy(0));
        assertEq(escrow.balances(renter), 5 ether);
        assertEq(escrow.balances(owner), 0);

        vm.prank(renter);
        escrow.withdraw();

        assertEq(renter.balance, 20 ether);
        assertEq(escrow.balances(renter), 0);

        book();
        assertTrue(escrow.carBusy(0));
        assertEq(escrow.nextRentalId(), 2);
    }

    function test_OnlyRenterCanCancel() public {
        book();

        vm.prank(owner);
        vm.expectRevert("Only renter");
        escrow.cancelBooking(0);
    }

    function test_CannotCancelAfterHandover() public {
        book();

        vm.prank(owner);
        escrow.confirmHandover(0);

        vm.prank(renter);
        vm.expectRevert("Invalid status");
        escrow.cancelBooking(0);
    }

    function test_CannotCancelTwice() public {
        book();

        vm.startPrank(renter);
        escrow.cancelBooking(0);

        vm.expectRevert("Invalid status");
        escrow.cancelBooking(0);
        vm.stopPrank();

        assertEq(escrow.balances(renter), 5 ether);
    }

    function test_CannotClaimTimeoutBeforeDeadline() public {
        vm.warp(2 days);
        requestCarReturn();
        vm.warp(3 days - 1 seconds);

        vm.prank(renter);
        vm.expectRevert("Return deadline not reached");
        escrow.claimReturnTimeout(0);

        assertTrue(escrow.carBusy(0));
        assertEq(escrow.balances(renter), 0);
    }

    function test_ClaimTimeoutAtDeadline() public {
        vm.warp(2 days);
        requestCarReturn();
        assertEq(escrow.returnRequestedAt(0), 2 days);
        vm.warp(3 days);

        vm.prank(owner);
        vm.expectRevert("Return deadline passed");
        escrow.confirmReturn(0);

        vm.prank(renter);
        escrow.claimReturnTimeout(0);

        (,,,,,, RentalEscrow.Status status) = escrow.rentals(0);
        assertEq(uint256(status), uint256(RentalEscrow.Status.Completed));
        assertFalse(escrow.carBusy(0));
        assertEq(escrow.balances(owner), 2 ether);
        assertEq(escrow.balances(renter), 3 ether);

        vm.prank(owner);
        escrow.withdraw();

        vm.startPrank(renter);
        vm.expectRevert("Invalid status");
        escrow.claimReturnTimeout(0);
        escrow.withdraw();
        vm.stopPrank();

        assertEq(owner.balance, 2 ether);
        assertEq(renter.balance, 18 ether);
        assertEq(address(escrow).balance, 0);
    }

    function test_OnlyRenterCanClaimTimeout() public {
        vm.warp(2 days);
        requestCarReturn();
        vm.warp(3 days + 1 seconds);

        vm.prank(stranger);
        vm.expectRevert("Only renter");
        escrow.claimReturnTimeout(0);

        vm.prank(renter);
        escrow.claimReturnTimeout(0);
        assertEq(escrow.balances(owner), 2 ether);
        assertEq(escrow.balances(renter), 3 ether);
    }

    function test_CannotClaimTimeoutWithoutReturnRequest() public {
        book();
        vm.prank(owner);
        escrow.confirmHandover(0);
        vm.warp(3 days);

        vm.prank(renter);
        vm.expectRevert("Invalid status");
        escrow.claimReturnTimeout(0);
    }

    function test_RejectInvalidBooking() public {
        vm.startPrank(renter);
        vm.expectRevert(unicode"Автомобиль не найден или снят с публикации");
        escrow.bookCar(99, 2);
        vm.expectRevert("Invalid duration");
        escrow.bookCar(0, 0);
        vm.expectRevert("Incorrect payment");
        escrow.bookCar{value: 4 ether}(0, 2);
        vm.expectRevert("Incorrect payment");
        escrow.bookCar{value: 6 ether}(0, 2);
        vm.stopPrank();
        vm.prank(owner);
        vm.expectRevert("Owner cannot rent");
        escrow.bookCar(0, 2);
        book();
        vm.prank(renter);
        vm.expectRevert("Car busy");
        escrow.bookCar{value: 5 ether}(0, 2);
    }

    function test_RejectUnauthorizedActions() public {
        book();
        vm.startPrank(stranger);
        vm.expectRevert("Only owner");
        escrow.confirmHandover(0);
        vm.stopPrank();
        vm.prank(owner);
        escrow.confirmHandover(0);
        vm.prank(stranger);
        vm.expectRevert("Only renter");
        escrow.requestReturn(0);
        vm.prank(renter);
        escrow.requestReturn(0);
        vm.prank(stranger);
        vm.expectRevert("Only owner");
        escrow.confirmReturn(0);
    }

    function test_RejectInvalidTransitions() public {
        vm.expectRevert("Invalid status");
        escrow.confirmHandover(99);
        vm.expectRevert("Invalid status");
        escrow.requestReturn(99);
        vm.expectRevert("Invalid status");
        escrow.confirmReturn(99);
        book();
        vm.prank(renter);
        vm.expectRevert("Invalid status");
        escrow.requestReturn(0);
        vm.prank(owner);
        vm.expectRevert("Invalid status");
        escrow.confirmReturn(0);
    }

    function test_RejectRepeatedCompletionAndWithdrawal() public {
        complete();
        vm.prank(owner);
        vm.expectRevert("Invalid status");
        escrow.confirmReturn(0);
        vm.startPrank(renter);
        escrow.withdraw();
        vm.expectRevert("Nothing to withdraw");
        escrow.withdraw();
        vm.stopPrank();
    }

    function test_RejectZeroRegistry() public {
        vm.expectRevert("Invalid registry");
        new RentalEscrow(CarRegistry(address(0)));
    }

    function test_FailedWithdrawalPreservesBalance() public {
        RejectingRenter rejecting = new RejectingRenter(escrow);
        vm.deal(address(this), 5 ether);
        rejecting.book{value: 5 ether}();
        vm.prank(owner);
        escrow.confirmHandover(0);
        rejecting.requestReturn();
        vm.prank(owner);
        escrow.confirmReturn(0);
        vm.expectRevert("Transfer failed");
        rejecting.withdraw();
        assertEq(escrow.balances(address(rejecting)), 3 ether);
    }

    function testFuzz_ExactPayment(uint96 price, uint96 deposit, uint8 daysCount) public {
        vm.assume(price > 0 && deposit > 0 && daysCount > 0);
        vm.prank(owner);
        registry.listCar("Other", price, deposit);
        uint256 total = uint256(price) * daysCount + deposit;
        vm.deal(renter, total);
        vm.prank(renter);
        escrow.bookCar{value: total}(1, daysCount);
        assertEq(address(escrow).balance, total);
        assertTrue(escrow.carBusy(1));
    }
}
