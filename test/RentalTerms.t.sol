pragma solidity ^0.8.20;

import {Test} from "forge-std/Test.sol";
import {CarRegistry} from "../src/CarRegistry.sol";
import {RentalEscrow} from "../src/RentalEscrow.sol";
import {DisputeResolver} from "../src/DisputeResolver.sol";

contract RentalTermsTest is Test {
    RentalEscrow escrow;
    address owner = makeAddr("owner");
    address renter = makeAddr("renter");
    address arbiter = makeAddr("arbiter");

    function dispute() internal {
        escrow.openDisputeWithDetails(0, DisputeResolver.Claim(unicode"Причина", "", 0, 0));
    }

    function setUp() public {
        vm.warp(10 days);
        CarRegistry registry = new CarRegistry();
        escrow = new RentalEscrow(registry);
        DisputeResolver resolver = new DisputeResolver(escrow, arbiter);
        escrow.setDisputeResolver(resolver);
        vm.prank(owner);
        registry.listCar("Toyota", 1 ether, 3 ether);
        vm.deal(renter, 20 ether);
        vm.prank(renter);
        escrow.bookCar{value: 5 ether}(0, 2);
        vm.prank(owner);
        escrow.confirmHandover(0);
    }

    function receiveCar() private {
        vm.prank(renter);
        escrow.confirmReceipt(0);
    }

    function requestReturn(uint256 time) private {
        vm.warp(time);
        vm.prank(renter);
        escrow.requestReturn(0);
    }

    function test_PaidPeriodStartsAfterReceipt() public {
        assertEq(escrow.startedAt(0), 0);
        assertEq(escrow.expectedReturnAt(0), 0);
        vm.warp(10 days + 20 hours);
        receiveCar();
        assertEq(escrow.startedAt(0), 10 days + 20 hours);
        assertEq(escrow.expectedReturnAt(0), 12 days + 20 hours);
    }

    function test_EarlyReturnDoesNotGetPenaltyFromDelayedWithdrawal() public {
        receiveCar();
        requestReturn(12 days - 1);
        vm.warp(16 days);
        vm.prank(renter);
        escrow.claimReturnTimeout(0);
        assertEq(escrow.balances(owner), 2 ether);
        assertEq(escrow.balances(renter), 3 ether);
    }

    function test_OwnerDelayDoesNotCreatePenalty() public {
        receiveCar();
        requestReturn(12 days + 23 hours);
        vm.warp(13 days + 22 hours);
        vm.prank(owner);
        escrow.confirmReturn(0);
        assertEq(escrow.balances(owner), 2 ether);
        assertEq(escrow.balances(renter), 3 ether);
    }

    function test_ReturnAtGraceDeadlineHasNoPenalty() public {
        receiveCar();
        requestReturn(13 days);
        vm.warp(14 days);
        vm.prank(renter);
        escrow.claimReturnTimeout(0);
        assertEq(escrow.balances(renter), 3 ether);
    }

    function test_LateReturnHasTenPercentPenalty() public {
        receiveCar();
        requestReturn(13 days + 1);
        vm.prank(owner);
        escrow.confirmReturn(0);
        assertEq(escrow.balances(owner), 2.3 ether);
        assertEq(escrow.balances(renter), 2.7 ether);
    }

    function test_OwnerCannotForceCompletionAfterReturnRequested() public {
        receiveCar();
        requestReturn(12 days - 1);
        vm.warp(16 days);
        vm.prank(owner);
        vm.expectRevert();
        escrow.forceOverdueReturn(0);
        assertEq(escrow.balances(owner), 0);
        vm.prank(renter);
        escrow.claimReturnTimeout(0);
        assertEq(escrow.balances(renter), 3 ether);
    }

    function test_OnlyOwnerCanForceAfterThreeDays() public {
        receiveCar();
        vm.warp(15 days - 1);
        vm.prank(owner);
        vm.expectRevert();
        escrow.forceOverdueReturn(0);
        vm.warp(15 days);
        vm.prank(renter);
        vm.expectRevert();
        escrow.forceOverdueReturn(0);
        vm.prank(owner);
        escrow.forceOverdueReturn(0);
        assertEq(escrow.balances(owner), 2.9 ether);
        assertEq(escrow.balances(renter), 2.1 ether);
        assertFalse(escrow.carBusy(0));
        vm.prank(owner);
        vm.expectRevert();
        escrow.forceOverdueReturn(0);
    }

    function test_DisputeBlocksForcedCompletion() public {
        receiveCar();
        vm.prank(renter);
        dispute();
        vm.warp(16 days);
        vm.prank(owner);
        vm.expectRevert();
        escrow.forceOverdueReturn(0);
        assertTrue(escrow.carBusy(0));
        assertEq(escrow.balances(renter), 0);
    }
}
