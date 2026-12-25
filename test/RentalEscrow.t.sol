pragma solidity ^0.8.20;

import {Test} from "forge-std/Test.sol";
import {CarRegistry} from "../src/CarRegistry.sol";
import {RentalEscrow} from "../src/RentalEscrow.sol";
import {DisputeResolver} from "../src/DisputeResolver.sol";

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

    function confirmReceipt() external {
        escrow.confirmReceipt(0);
    }

    function withdraw() external {
        escrow.withdraw();
    }
}

contract RentalEscrowTest is Test {
    address arbiter = makeAddr("arbiter");
    DisputeResolver resolver;
    CarRegistry registry;
    RentalEscrow escrow;
    address owner = makeAddr("owner");
    address renter = makeAddr("renter");
    address stranger = makeAddr("stranger");

    function setUp() public {
        registry = new CarRegistry();
        escrow = new RentalEscrow(registry);
        resolver = new DisputeResolver(escrow, arbiter);
        escrow.setDisputeResolver(resolver);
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
        escrow.confirmReceipt(0);
        vm.prank(renter);
        escrow.requestReturn(0);
    }

    function complete() internal {
        requestCarReturn();
        vm.prank(owner);
        escrow.confirmReturn(0);
    }

    function test_RentalStartsOnlyAfterBothConfirmations() public {
        book();
        vm.recordLogs();
        vm.prank(owner);
        escrow.confirmHandover(0);
        assertEq(vm.getRecordedLogs().length, 1);
        (,,,,,, RentalEscrow.Status status) = escrow.rentals(0);
        assertEq(uint256(status), uint256(RentalEscrow.Status.AwaitingReceipt));
        assertTrue(escrow.carBusy(0));
        assertEq(address(escrow).balance, 5 ether);
        assertEq(escrow.balances(owner), 0);
        assertEq(escrow.balances(renter), 0);

        vm.expectEmit(true, false, false, true, address(escrow));
        emit RentalEscrow.RentalStarted(0);
        vm.expectEmit(true, true, true, true, address(escrow));
        emit RentalEscrow.AccessGranted(0, 0, renter);
        vm.prank(renter);
        escrow.confirmReceipt(0);
        (,,,,,, status) = escrow.rentals(0);
        assertEq(uint256(status), uint256(RentalEscrow.Status.Active));
        assertTrue(escrow.carBusy(0));
        assertEq(address(escrow).balance, 5 ether);
    }

    function test_ReceiptRequiresOwnerConfirmationFirst() public {
        vm.prank(renter);
        vm.expectRevert();
        escrow.confirmReceipt(99);
        book();
        vm.prank(renter);
        vm.expectRevert();
        escrow.confirmReceipt(0);
        vm.prank(renter);
        vm.expectRevert();
        escrow.confirmHandover(0);
        (,,,,,, RentalEscrow.Status status) = escrow.rentals(0);
        assertEq(uint256(status), uint256(RentalEscrow.Status.Booked));
    }

    function test_OnlyRenterCanConfirmReceiptOnce() public {
        book();
        vm.prank(owner);
        escrow.confirmHandover(0);
        vm.prank(owner);
        vm.expectRevert();
        escrow.confirmReceipt(0);
        vm.prank(stranger);
        vm.expectRevert();
        escrow.confirmReceipt(0);
        vm.prank(owner);
        vm.expectRevert();
        escrow.confirmHandover(0);
        vm.startPrank(renter);
        escrow.confirmReceipt(0);
        vm.expectRevert();
        escrow.confirmReceipt(0);
        vm.stopPrank();
    }

    function test_PendingReceiptCannotReturnCancelOrRebook() public {
        book();
        vm.prank(owner);
        escrow.confirmHandover(0);
        vm.startPrank(renter);
        vm.expectRevert();
        escrow.requestReturn(0);
        vm.expectRevert();
        escrow.cancelBooking(0);
        vm.expectRevert();
        escrow.claimReturnTimeout(0);
        vm.expectRevert();
        escrow.bookCar{value: 5 ether}(0, 2);
        vm.stopPrank();
        vm.prank(owner);
        vm.expectRevert();
        escrow.confirmReturn(0);
        assertTrue(escrow.carBusy(0));
        assertEq(escrow.balances(renter), 0);
    }

    function test_RenterCanDisputeBeforeReceipt() public {
        book();
        vm.prank(owner);
        escrow.confirmHandover(0);
        vm.prank(renter);
        escrow.openDispute(0);
        vm.prank(renter);
        vm.expectRevert();
        escrow.confirmReceipt(0);
        vm.prank(arbiter);
        resolver.resolveDispute(0, 10000);
        assertEq(escrow.balances(renter), 5 ether);
        assertEq(escrow.balances(owner), 0);
        assertFalse(escrow.carBusy(0));
    }

    function test_DisputeLocksRentalUntilArbiterResolves() public {
        requestCarReturn();
        vm.prank(owner);
        escrow.openDispute(0);
        assertTrue(escrow.carBusy(0));
        vm.prank(owner);
        vm.expectRevert(unicode"Действие недоступно в текущем статусе аренды");
        escrow.confirmReturn(0);
        vm.warp(block.timestamp + 1 days);
        vm.prank(renter);
        vm.expectRevert(unicode"Действие недоступно в текущем статусе аренды");
        escrow.claimReturnTimeout(0);

        vm.startPrank(arbiter);
        vm.expectRevert();
        resolver.resolveDispute(0, 10001);
        resolver.resolveDispute(0, 2500);
        vm.expectRevert(unicode"Нет открытого спора");
        resolver.resolveDispute(0, 2500);
        vm.stopPrank();
        assertEq(escrow.balances(owner), 4.25 ether);
        assertEq(escrow.balances(renter), 0.75 ether);
        assertFalse(escrow.carBusy(0));
        (,,,,,, RentalEscrow.Status status) = escrow.rentals(0);
        assertEq(uint256(status), uint256(RentalEscrow.Status.Completed));
    }

    function test_DisputePermissions() public {
        book();
        vm.prank(stranger);
        vm.expectRevert();
        escrow.openDispute(0);
        vm.prank(renter);
        escrow.openDispute(0);
        vm.prank(owner);
        vm.expectRevert();
        resolver.resolveDispute(0, 0);
        vm.prank(renter);
        vm.expectRevert();
        escrow.resolveDispute(0, 10000);
        vm.expectRevert();
        escrow.setDisputeResolver(resolver);
        vm.prank(stranger);
        vm.expectRevert();
        escrow.setDisputeResolver(resolver);
    }

    function test_DisputeBeforeHandoverRefundsPayment() public {
        book();
        vm.prank(renter);
        escrow.openDispute(0);
        vm.prank(arbiter);
        resolver.resolveDispute(0, 0);
        assertEq(escrow.balances(renter), 2 ether);
        assertEq(escrow.balances(owner), 3 ether);
    }

    function test_DisputeWhileActive() public {
        book();
        vm.prank(owner);
        escrow.confirmHandover(0);
        vm.prank(renter);
        vm.expectEmit(true, true, true, false, address(escrow));
        emit RentalEscrow.AccessGranted(0, 0, renter);
        escrow.confirmReceipt(0);
        vm.prank(owner);
        escrow.openDispute(0);
        vm.prank(arbiter);
        resolver.resolveDispute(0, 10000);
        assertEq(escrow.balances(renter), 3 ether);
        assertEq(escrow.balances(owner), 2 ether);
    }

    function test_DisputeWindowEndsAtTimeout() public {
        requestCarReturn();
        vm.warp(block.timestamp + 1 days);
        vm.prank(owner);
        vm.expectRevert(unicode"Срок открытия спора истёк");
        escrow.openDispute(0);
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
        vm.expectRevert();
        escrow.cancelBooking(0);
    }

    function test_CannotCancelAfterHandover() public {
        book();

        vm.prank(owner);
        escrow.confirmHandover(0);
        vm.prank(renter);
        escrow.confirmReceipt(0);

        vm.prank(renter);
        vm.expectRevert(unicode"Действие недоступно в текущем статусе аренды");
        escrow.cancelBooking(0);
    }

    function test_CannotCancelTwice() public {
        book();

        vm.startPrank(renter);
        escrow.cancelBooking(0);

        vm.expectRevert(unicode"Действие недоступно в текущем статусе аренды");
        escrow.cancelBooking(0);
        vm.stopPrank();

        assertEq(escrow.balances(renter), 5 ether);
    }

    function test_CannotClaimTimeoutBeforeDeadline() public {
        vm.warp(2 days);
        requestCarReturn();
        vm.warp(3 days - 1 seconds);

        vm.prank(renter);
        vm.expectRevert(unicode"С момента запроса возврата ещё не прошло 24 часа");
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
        vm.expectRevert(unicode"Срок подтверждения возврата истёк");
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
        vm.expectRevert(unicode"Действие недоступно в текущем статусе аренды");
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
        vm.expectRevert();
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
        vm.prank(renter);
        escrow.confirmReceipt(0);
        vm.warp(3 days);

        vm.prank(renter);
        vm.expectRevert(unicode"Действие недоступно в текущем статусе аренды");
        escrow.claimReturnTimeout(0);
    }

    function test_RejectInvalidBooking() public {
        vm.startPrank(renter);
        vm.expectRevert(unicode"Автомобиль не найден или снят с публикации");
        escrow.bookCar(99, 2);
        vm.expectRevert();
        escrow.bookCar(0, 0);
        vm.expectRevert();
        escrow.bookCar{value: 4 ether}(0, 2);
        vm.expectRevert();
        escrow.bookCar{value: 6 ether}(0, 2);
        vm.stopPrank();
        vm.prank(owner);
        vm.expectRevert();
        escrow.bookCar(0, 2);
        book();
        vm.prank(renter);
        vm.expectRevert(unicode"Автомобиль уже занят");
        escrow.bookCar{value: 5 ether}(0, 2);
    }

    function test_RejectUnauthorizedActions() public {
        book();
        vm.startPrank(stranger);
        vm.expectRevert();
        escrow.confirmHandover(0);
        vm.stopPrank();
        vm.prank(owner);
        escrow.confirmHandover(0);
        vm.prank(renter);
        escrow.confirmReceipt(0);
        vm.prank(stranger);
        vm.expectRevert();
        escrow.requestReturn(0);
        vm.prank(renter);
        escrow.requestReturn(0);
        vm.prank(stranger);
        vm.expectRevert();
        escrow.confirmReturn(0);
    }

    function test_RejectInvalidTransitions() public {
        vm.expectRevert(unicode"Действие недоступно в текущем статусе аренды");
        escrow.confirmHandover(99);
        vm.expectRevert(unicode"Действие недоступно в текущем статусе аренды");
        escrow.requestReturn(99);
        vm.expectRevert(unicode"Действие недоступно в текущем статусе аренды");
        escrow.confirmReturn(99);
        book();
        vm.prank(renter);
        vm.expectRevert(unicode"Действие недоступно в текущем статусе аренды");
        escrow.requestReturn(0);
        vm.prank(owner);
        vm.expectRevert(unicode"Действие недоступно в текущем статусе аренды");
        escrow.confirmReturn(0);
    }

    function test_RejectRepeatedCompletionAndWithdrawal() public {
        complete();
        vm.prank(owner);
        vm.expectRevert(unicode"Действие недоступно в текущем статусе аренды");
        escrow.confirmReturn(0);
        vm.startPrank(renter);
        escrow.withdraw();
        vm.expectRevert();
        escrow.withdraw();
        vm.stopPrank();
    }

    function test_RejectZeroRegistry() public {
        vm.expectRevert();
        new RentalEscrow(CarRegistry(address(0)));
    }

    function test_FailedWithdrawalPreservesBalance() public {
        RejectingRenter rejecting = new RejectingRenter(escrow);
        vm.deal(address(this), 5 ether);
        rejecting.book{value: 5 ether}();
        vm.prank(owner);
        escrow.confirmHandover(0);
        rejecting.confirmReceipt();
        rejecting.requestReturn();
        vm.prank(owner);
        escrow.confirmReturn(0);
        vm.expectRevert(unicode"Не удалось перевести средства");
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
