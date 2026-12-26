pragma solidity ^0.8.20;

import {Test} from "forge-std/Test.sol";
import {CarRegistry} from "../src/CarRegistry.sol";
import {RentalEscrow} from "../src/RentalEscrow.sol";
import {DisputeResolver} from "../src/DisputeResolver.sol";

contract HandoverCancellationTest is Test {
    CarRegistry registry;
    RentalEscrow escrow;
    DisputeResolver resolver;
    address owner = makeAddr("owner");
    address renter = makeAddr("renter");
    address stranger = makeAddr("stranger");
    address arbiter = makeAddr("arbiter");

    function dispute() internal {
        escrow.openDisputeWithDetails(0, DisputeResolver.Claim(unicode"Причина", "", 0, 0));
    }

    function setUp() public {
        vm.warp(10 days);
        registry = new CarRegistry();
        escrow = new RentalEscrow(registry);
        resolver = new DisputeResolver(escrow, arbiter);
        escrow.setDisputeResolver(resolver);
        vm.prank(owner);
        registry.listCar("Toyota", 1 ether, 3 ether);
        vm.deal(renter, 20 ether);
        vm.prank(renter);
        escrow.bookCar{value: 5 ether}(0, 2);
    }

    function confirmHandover() private {
        vm.prank(owner);
        escrow.confirmHandover(0);
    }

    function checkRefund() private view {
        (,,,,,, RentalEscrow.Status status) = escrow.rentals(0);
        assertEq(uint256(status), uint256(RentalEscrow.Status.Cancelled));
        assertFalse(escrow.carBusy(0));
        assertEq(escrow.balances(renter), 5 ether);
        assertEq(escrow.balances(owner), 0);
        assertEq(escrow.startedAt(0), 0);
        assertEq(escrow.expectedReturnAt(0), 0);
    }

    function test_OwnerRejectsAndRenterWithdrawsFullAmount() public {
        vm.expectEmit(true, false, false, true, address(escrow));
        emit RentalEscrow.BookingRejected(0);
        vm.prank(owner);
        escrow.rejectBooking(0);
        checkRefund();
        vm.prank(renter);
        escrow.withdraw();
        assertEq(renter.balance, 20 ether);
        assertEq(address(escrow).balance, 0);
        vm.prank(renter);
        escrow.bookCar{value: 5 ether}(0, 2);
        assertTrue(escrow.carBusy(0));
        assertEq(escrow.nextRentalId(), 2);
    }

    function test_OnlyOwnerCanRejectBooking() public {
        vm.prank(renter);
        vm.expectRevert();
        escrow.rejectBooking(0);
        vm.prank(stranger);
        vm.expectRevert();
        escrow.rejectBooking(0);
        assertTrue(escrow.carBusy(0));
        assertEq(escrow.balances(renter), 0);
    }

    function test_OwnerCannotRejectAfterConfirmingHandover() public {
        confirmHandover();
        vm.prank(owner);
        vm.expectRevert();
        escrow.rejectBooking(0);
        vm.prank(renter);
        escrow.confirmReceipt(0);
        vm.prank(owner);
        vm.expectRevert();
        escrow.rejectBooking(0);
        assertTrue(escrow.carBusy(0));
        assertEq(escrow.balances(renter), 0);
    }

    function test_NoRefundBeforeDeadline() public {
        assertEq(escrow.bookedAt(0), 10 days);
        assertEq(escrow.handoverDeadline(0), 11 days);
        vm.warp(11 days - 1);
        vm.prank(renter);
        vm.expectRevert(unicode"Срок передачи автомобиля ещё не истёк");
        escrow.claimHandoverTimeout(0);
        confirmHandover();
        vm.prank(renter);
        vm.expectRevert(unicode"Срок передачи автомобиля ещё не истёк");
        escrow.claimHandoverTimeout(0);
        assertEq(escrow.handoverDeadline(0), 11 days);
    }

    function test_TimeoutAtDeadlineRefundsFullAmount() public {
        vm.warp(11 days);
        vm.expectEmit(true, false, false, true, address(escrow));
        emit RentalEscrow.HandoverTimedOut(0);
        vm.prank(renter);
        escrow.claimHandoverTimeout(0);
        checkRefund();
    }

    function test_OwnerConfirmationDoesNotPreventTimeout() public {
        vm.warp(11 days - 1);
        confirmHandover();
        vm.warp(11 days);
        vm.prank(renter);
        escrow.claimHandoverTimeout(0);
        checkRefund();
        vm.prank(renter);
        escrow.withdraw();
        assertEq(renter.balance, 20 ether);
    }

    function test_StrangerCannotClaimTimeout() public {
        vm.warp(11 days);
        vm.prank(stranger);
        vm.expectRevert();
        escrow.claimHandoverTimeout(0);
        assertEq(escrow.balances(renter), 0);
        assertTrue(escrow.carBusy(0));
    }

    function test_OwnerCanFreeCarWhenRenterNeverConfirmsReceipt() public {
        confirmHandover();
        vm.warp(11 days);
        vm.prank(owner);
        escrow.claimHandoverTimeout(0);
        checkRefund();
    }

    function test_CannotConfirmHandoverAtOrAfterDeadline() public {
        vm.warp(11 days);
        vm.prank(owner);
        vm.expectRevert(unicode"Срок передачи автомобиля истёк");
        escrow.confirmHandover(0);
        vm.warp(12 days);
        vm.prank(owner);
        vm.expectRevert(unicode"Срок передачи автомобиля истёк");
        escrow.confirmHandover(0);
        vm.prank(renter);
        escrow.claimHandoverTimeout(0);
        checkRefund();
    }

    function test_CannotConfirmReceiptAtOrAfterDeadline() public {
        confirmHandover();
        vm.warp(11 days);
        vm.prank(renter);
        vm.expectRevert(unicode"Срок передачи автомобиля истёк");
        escrow.confirmReceipt(0);
        vm.warp(12 days);
        vm.prank(renter);
        vm.expectRevert(unicode"Срок передачи автомобиля истёк");
        escrow.confirmReceipt(0);
        vm.prank(renter);
        escrow.claimHandoverTimeout(0);
        checkRefund();
    }

    function test_ReceiptBeforeDeadlinePreventsTimeout() public {
        confirmHandover();
        vm.warp(11 days - 1);
        vm.prank(renter);
        escrow.confirmReceipt(0);
        vm.warp(11 days);
        vm.prank(renter);
        vm.expectRevert();
        escrow.claimHandoverTimeout(0);
        assertEq(escrow.startedAt(0), 11 days - 1);
        assertTrue(escrow.carBusy(0));
        assertEq(escrow.balances(renter), 0);
    }

    function test_CannotReceiveRefundTwice() public {
        vm.warp(11 days);
        vm.startPrank(renter);
        escrow.claimHandoverTimeout(0);
        vm.expectRevert();
        escrow.claimHandoverTimeout(0);
        vm.expectRevert();
        escrow.cancelBooking(0);
        vm.expectRevert();
        escrow.confirmReceipt(0);
        vm.stopPrank();
        vm.prank(owner);
        vm.expectRevert();
        escrow.rejectBooking(0);
        checkRefund();
    }

    function test_DisputeCannotBlockHandoverRefund() public {
        confirmHandover();
        vm.prank(owner);
        vm.expectRevert();
        dispute();
        vm.warp(11 days);
        vm.prank(renter);
        escrow.claimHandoverTimeout(0);
        assertEq(escrow.balances(renter), 5 ether);
    }

    function test_UnknownRentalCannotBeCancelled() public {
        vm.prank(renter);
        vm.expectRevert();
        escrow.claimHandoverTimeout(99);
        vm.prank(owner);
        vm.expectRevert();
        escrow.rejectBooking(99);
    }

    function testFuzz_TimeoutPreservesAllRentalFunds(uint8 daysCount, uint32 delay) public {
        daysCount = uint8(bound(daysCount, 1, 7));
        vm.prank(renter);
        escrow.cancelBooking(0);
        vm.prank(renter);
        escrow.withdraw();
        uint256 amount = uint256(daysCount) * 1 ether + 3 ether;
        vm.prank(renter);
        escrow.bookCar{value: amount}(0, daysCount);
        vm.prank(owner);
        escrow.confirmHandover(1);
        vm.warp(11 days + uint256(delay));
        vm.prank(renter);
        escrow.claimHandoverTimeout(1);
        assertEq(escrow.balances(renter), amount);
        assertEq(escrow.balances(owner), 0);
        vm.prank(renter);
        escrow.withdraw();
        assertEq(renter.balance, 20 ether);
        assertEq(address(escrow).balance, 0);
    }
}
