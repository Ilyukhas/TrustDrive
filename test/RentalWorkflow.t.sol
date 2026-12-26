pragma solidity ^0.8.20;

import {Test} from "forge-std/Test.sol";
import {CarRegistry} from "../src/CarRegistry.sol";
import {RentalEscrow} from "../src/RentalEscrow.sol";
import {DisputeResolver} from "../src/DisputeResolver.sol";
import {DisputeView} from "../src/DisputeView.sol";
import {VehicleCondition, IConditionEscrow} from "../src/VehicleCondition.sol";

contract RentalWorkflowTest is Test {
    CarRegistry registry;
    RentalEscrow escrow;
    DisputeResolver resolver;
    VehicleCondition condition;
    DisputeView reader;
    address owner = makeAddr("owner");
    address renter = makeAddr("renter");
    address arbiter = makeAddr("arbiter");
    address stranger = makeAddr("stranger");

    function dispute() internal {
        escrow.openDisputeWithDetails(0, DisputeResolver.Claim(unicode"Причина", "", 0, 0));
    }

    function setUp() public {
        vm.warp(10 days);
        registry = new CarRegistry();
        escrow = new RentalEscrow(registry);
        resolver = new DisputeResolver(escrow, arbiter);
        escrow.setDisputeResolver(resolver);
        condition = new VehicleCondition(IConditionEscrow(address(escrow)));
        escrow.setVehicleCondition(condition);
        reader = new DisputeView(escrow);
        vm.deal(renter, 100 ether);
        vm.prank(owner);
        registry.listCar("Toyota", 1 ether, 3 ether);
        vm.prank(renter);
        escrow.bookCar{value: 5 ether}(0, 2);
    }

    function record(VehicleCondition.Stage stage, address author, uint256 mileage) private {
        string[] memory photos = new string[](1);
        photos[0] = "ipfs://photo";
        vm.prank(author);
        condition.recordCondition(0, stage, mileage, 80, unicode"Без новых повреждений", photos);
    }

    function start() private {
        record(VehicleCondition.Stage.Handover, owner, 10000);
        vm.prank(renter);
        condition.confirmCondition(0, VehicleCondition.Stage.Handover);
        vm.prank(owner);
        escrow.confirmHandover(0);
        vm.prank(renter);
        escrow.confirmReceipt(0);
    }

    function requestReturn() private {
        vm.prank(renter);
        escrow.requestReturn(0);
    }

    function returnReport() private {
        record(VehicleCondition.Stage.Return, renter, 10100);
        vm.prank(owner);
        condition.confirmCondition(0, VehicleCondition.Stage.Return);
    }

    function open(uint256 id) private {
        vm.prank(renter);
        escrow.openDisputeWithDetails(id, DisputeResolver.Claim(unicode"Причина спора", "", 1 ether, 0));
    }

    function test_HandoverRequiresBothConfirmationsOfReport() public {
        vm.prank(owner);
        escrow.confirmHandover(0);
        vm.prank(renter);
        vm.expectRevert();
        escrow.confirmReceipt(0);
        record(VehicleCondition.Stage.Handover, renter, 10000);
        vm.prank(renter);
        vm.expectRevert();
        escrow.confirmReceipt(0);
        vm.prank(owner);
        condition.confirmCondition(0, VehicleCondition.Stage.Handover);
        vm.prank(renter);
        escrow.confirmReceipt(0);
        assertEq(escrow.startedAt(0), 10 days);
        assertTrue(condition.isConfirmed(0, VehicleCondition.Stage.Handover));
    }

    function test_ReportsCannotBeChangedOrConfirmedByStranger() public {
        record(VehicleCondition.Stage.Handover, owner, 10000);
        vm.prank(stranger);
        vm.expectRevert();
        condition.confirmCondition(0, VehicleCondition.Stage.Handover);
        vm.prank(owner);
        vm.expectRevert();
        condition.confirmCondition(0, VehicleCondition.Stage.Handover);
        vm.prank(owner);
        vm.expectRevert();
        condition.recordCondition(0, VehicleCondition.Stage.Handover, 50, 1, "", new string[](0));
        vm.prank(renter);
        condition.confirmCondition(0, VehicleCondition.Stage.Handover);
        VehicleCondition.Report memory report = condition.getReport(0, VehicleCondition.Stage.Handover);
        assertEq(report.mileage, 10000);
        assertEq(report.photos[0], "ipfs://photo");
        assertEq(report.submittedBy, owner);
        assertEq(report.confirmedAt, block.timestamp);
    }

    function test_ReturnNeedsPhysicalReportAndMarksVehicleReturned() public {
        start();
        requestReturn();
        vm.prank(owner);
        vm.expectRevert();
        escrow.confirmReturn(0);
        returnReport();
        vm.prank(owner);
        escrow.confirmReturn(0);
        assertTrue(escrow.vehicleReturned(0));
        assertFalse(escrow.carBusy(0));
        assertEq(escrow.balances(renter), 3 ether);
    }

    function test_FalseReturnCannotWithdrawByTimeoutAndCanStillDispute() public {
        start();
        requestReturn();
        record(VehicleCondition.Stage.Return, renter, 10100);
        vm.warp(14 days);
        vm.prank(renter);
        vm.expectRevert();
        escrow.claimReturnTimeout(0);
        assertEq(escrow.balances(renter), 0);
        open(0);
        assertTrue(escrow.carBusy(0));
    }

    function test_ConfirmedReturnAllowsTimeoutButNoLateDispute() public {
        start();
        requestReturn();
        returnReport();
        vm.warp(11 days);
        vm.prank(owner);
        vm.expectRevert();
        dispute();
        vm.prank(renter);
        escrow.claimReturnTimeout(0);
        assertFalse(escrow.carBusy(0));
        assertTrue(escrow.vehicleReturned(0));
        assertEq(escrow.balances(renter), 3 ether);
    }

    function test_FinancialCompletionDoesNotMakeMissingCarAvailable() public {
        start();
        vm.warp(15 days);
        vm.prank(owner);
        escrow.forceOverdueReturn(0);
        assertTrue(escrow.carBusy(0));
        assertFalse(escrow.vehicleReturned(0));
        assertEq(escrow.balances(owner), 2.9 ether);
        vm.prank(renter);
        vm.expectRevert();
        escrow.bookCar{value: 5 ether}(0, 2);
        vm.prank(stranger);
        vm.expectRevert();
        escrow.markCarReturned(0);
        vm.prank(owner);
        escrow.markCarReturned(0);
        assertFalse(escrow.carBusy(0));
        vm.prank(renter);
        escrow.bookCar{value: 5 ether}(0, 2);
        vm.prank(owner);
        vm.expectRevert();
        escrow.markCarReturned(0);
        assertTrue(escrow.carBusy(0));
    }

    function test_ArbiterPayoutWithoutReturnKeepsCarBusyAndCardHasReports() public {
        start();
        requestReturn();
        record(VehicleCondition.Stage.Return, renter, 10100);
        open(0);
        vm.prank(owner);
        resolver.submitResponse(0, unicode"Автомобиль не передан", "");
        vm.prank(arbiter);
        resolver.resolveDisputeWithAmounts(0, 1 ether, 1 ether, unicode"Решение");
        assertTrue(escrow.carBusy(0));
        DisputeView.DisputeCard memory card = reader.getDisputeCard(0);
        assertTrue(card.requiresCondition);
        assertFalse(card.vehicleReturned);
        assertEq(card.handoverCondition.mileage, 10000);
        assertEq(card.returnCondition.mileage, 10100);
        assertFalse(card.returnCondition.ownerConfirmed);
        assertEq(escrow.balances(owner), 2 ether);
        vm.prank(owner);
        escrow.markCarReturned(0);
        assertTrue(reader.getDisputeCard(0).vehicleReturned);
    }

    function test_PreviewMatchesActualPayoutWithoutChangingState() public {
        start();
        open(0);
        DisputeResolver.PayoutPreview memory preview = resolver.previewDecision(0, 1 ether, 0.5 ether);
        assertEq(preview.renterPayment, 1 ether);
        assertEq(preview.renterDeposit, 2.5 ether);
        assertEq(preview.ownerPayment, 1 ether);
        assertEq(preview.ownerDeposit, 0.5 ether);
        assertEq(preview.renterTotal + preview.ownerTotal, 5 ether);
        assertEq(uint256(preview.decisionType), uint256(DisputeResolver.DecisionType.Mixed));
        assertEq(escrow.balances(renter), 0);
        vm.prank(owner);
        resolver.submitResponse(0, unicode"Ответ", "");
        vm.prank(arbiter);
        resolver.resolveDisputeWithAmounts(0, 1 ether, 0.5 ether, unicode"Решение");
        assertEq(escrow.balances(renter), preview.renterTotal);
        assertEq(escrow.balances(owner), preview.ownerTotal);
        assertTrue(escrow.carBusy(0));
        vm.expectRevert();
        resolver.previewDecision(0, 0, 0);
    }

    function test_PreviewTypesAndAmountBounds() public {
        start();
        open(0);
        assertEq(uint256(resolver.previewDecision(0, 0, 0).decisionType), 0);
        assertEq(uint256(resolver.previewDecision(0, 1 ether, 0).decisionType), 1);
        assertEq(uint256(resolver.previewDecision(0, 2 ether, 0).decisionType), 2);
        assertEq(uint256(resolver.previewDecision(0, 0, 1 ether).decisionType), 3);
        vm.expectRevert();
        resolver.previewDecision(0, 2 ether + 1, 0);
        vm.expectRevert();
        resolver.previewDecision(0, 0, 3 ether + 1);
        vm.expectRevert();
        resolver.previewDecision(99, 0, 0);
    }

    function test_QueuesAndHistoryFollowDeadlinesAndDecisions() public {
        start();
        open(0);
        (uint256[] memory ids, uint256 cursor) =
            resolver.getDisputePage(DisputeResolver.Queue.WaitingForResponse, 0, 10);
        assertEq(ids.length, 1);
        assertEq(cursor, 1);
        assertEq(resolver.disputeCount(), 1);
        vm.prank(owner);
        resolver.submitResponse(0, unicode"Ответ", "");
        (ids,) = resolver.getDisputePage(DisputeResolver.Queue.ReadyForArbiter, 0, 10);
        assertEq(ids.length, 1);
        (ids,) = resolver.getDisputePage(DisputeResolver.Queue.ReadyForBackup, 0, 10);
        assertEq(ids.length, 0);
        resolver.setBackupArbiter(stranger);
        vm.warp(resolver.getDispute(0).responseDeadline + resolver.REVIEW_PERIOD());
        (ids,) = resolver.getDisputePage(DisputeResolver.Queue.ReadyForBackup, 0, 10);
        assertEq(ids[0], 0);
        vm.prank(stranger);
        resolver.resolveDisputeWithAmounts(0, 0, 0, unicode"Решение");
        (ids,) = resolver.getDisputePage(DisputeResolver.Queue.Resolved, 0, 10);
        assertEq(ids.length, 1);
        (ids,) = resolver.getDisputePage(DisputeResolver.Queue.ReadyForArbiter, 0, 10);
        assertEq(ids.length, 0);
        (ids, cursor) = resolver.getDisputePage(DisputeResolver.Queue.All, 1, 10);
        assertEq(ids.length, 0);
        assertEq(cursor, 1);
        assertEq(reader.getDisputeCard(0).info.decidedBy, stranger);
    }

    function test_QueuePaginationRejectsInvalidInput() public {
        vm.expectRevert();
        resolver.getDisputePage(DisputeResolver.Queue.All, 0, 0);
        vm.expectRevert();
        resolver.getDisputePage(DisputeResolver.Queue.All, 0, 51);
        vm.expectRevert();
        resolver.getDisputePage(DisputeResolver.Queue.All, 1, 1);
    }

    function test_QueuePagesDoNotSkipOrRepeatDisputes() public {
        start();
        open(0);
        for (uint256 i = 1; i < 3; i++) {
            vm.prank(owner);
            registry.listCar("Other", 1 ether, 3 ether);
            vm.prank(renter);
            escrow.bookCar{value: 5 ether}(i, 2);
            string[] memory photos = new string[](0);
            vm.prank(owner);
            condition.recordCondition(i, VehicleCondition.Stage.Handover, 10000, 80, "", photos);
            vm.prank(renter);
            condition.confirmCondition(i, VehicleCondition.Stage.Handover);
            vm.prank(owner);
            escrow.confirmHandover(i);
            vm.prank(renter);
            escrow.confirmReceipt(i);
            open(i);
        }
        (uint256[] memory ids, uint256 cursor) = resolver.getDisputePage(DisputeResolver.Queue.All, 0, 2);
        assertEq(ids.length, 2);
        assertEq(ids[0], 0);
        assertEq(ids[1], 1);
        (ids, cursor) = resolver.getDisputePage(DisputeResolver.Queue.All, cursor, 2);
        assertEq(ids.length, 1);
        assertEq(ids[0], 2);
        assertEq(cursor, 3);
        vm.warp(11 days);
        (ids,) = resolver.getDisputePage(DisputeResolver.Queue.WaitingForResponse, 0, 2);
        assertEq(ids.length, 0);
        (ids,) = resolver.getDisputePage(DisputeResolver.Queue.ReadyForArbiter, 0, 2);
        assertEq(ids.length, 2);
    }

    function test_ConditionModuleCannotBeReplacedOrAttachedToWrongEscrow() public {
        RentalEscrow other = new RentalEscrow(registry);
        vm.expectRevert();
        other.setVehicleCondition(condition);
        VehicleCondition correct = new VehicleCondition(IConditionEscrow(address(other)));
        vm.prank(stranger);
        vm.expectRevert();
        other.setVehicleCondition(correct);
        other.setVehicleCondition(correct);
        vm.expectRevert();
        other.setVehicleCondition(correct);
    }

    function test_RenterCannotConfirmOwnReportTwiceAndUnknownRentalIsRejected() public {
        record(VehicleCondition.Stage.Handover, renter, 10);
        vm.prank(renter);
        vm.expectRevert();
        condition.confirmCondition(0, VehicleCondition.Stage.Handover);
        vm.prank(owner);
        vm.expectRevert();
        condition.confirmCondition(99, VehicleCondition.Stage.Handover);
        vm.prank(owner);
        vm.expectRevert();
        escrow.markCarReturned(0);
    }

    function test_InvalidReportDataAndWrongStagesAreRejected() public {
        string[] memory photos = new string[](0);
        vm.startPrank(owner);
        vm.expectRevert();
        condition.recordCondition(0, VehicleCondition.Stage.Handover, 1, 101, "", photos);
        vm.expectRevert();
        condition.recordCondition(0, VehicleCondition.Stage.Handover, 1, 50, string(new bytes(4001)), photos);
        vm.expectRevert();
        condition.recordCondition(0, VehicleCondition.Stage.Handover, 1, 50, "", new string[](6));
        vm.expectRevert();
        condition.recordCondition(0, VehicleCondition.Stage.Return, 1, 50, "", photos);
        vm.expectRevert();
        condition.confirmCondition(0, VehicleCondition.Stage.Handover);
        vm.stopPrank();
        start();
        requestReturn();
        vm.prank(renter);
        vm.expectRevert();
        condition.recordCondition(0, VehicleCondition.Stage.Return, 9999, 50, "", photos);
        vm.prank(owner);
        vm.expectRevert();
        condition.confirmCondition(0, VehicleCondition.Stage.Handover);
    }

    function test_ReportPhotoValidationAndConfiguration() public {
        vm.prank(stranger);
        vm.expectRevert();
        condition.recordCondition(0, VehicleCondition.Stage.Handover, 0, 0, "", new string[](0));
        string[] memory photos = new string[](1);
        vm.prank(owner);
        vm.expectRevert();
        condition.recordCondition(0, VehicleCondition.Stage.Handover, 0, 0, "", photos);
        photos[0] = string(new bytes(1001));
        vm.prank(owner);
        vm.expectRevert();
        condition.recordCondition(0, VehicleCondition.Stage.Handover, 0, 0, "", photos);
        vm.expectRevert();
        escrow.setVehicleCondition(condition);
        vm.expectRevert();
        new VehicleCondition(IConditionEscrow(address(0)));
    }

    function test_LateReportAgreementKeepsOwnerDisputeWindow() public {
        start();
        requestReturn();
        record(VehicleCondition.Stage.Return, owner, 10100);
        vm.warp(block.timestamp + 2 days);
        vm.prank(renter);
        condition.confirmCondition(0, VehicleCondition.Stage.Return);
        vm.prank(renter);
        vm.expectRevert();
        escrow.claimReturnTimeout(0);
        assertEq(escrow.returnDeadline(0), block.timestamp + 1 days);
        vm.prank(owner);
        escrow.openDisputeWithDetails(0, DisputeResolver.Claim(unicode"Повреждения", "", 0, 1 ether));
    }

    function test_LateReportAgreementLetsOwnerConfirmReturn() public {
        start();
        requestReturn();
        record(VehicleCondition.Stage.Return, renter, 10100);
        vm.warp(block.timestamp + 2 days);
        vm.prank(owner);
        condition.confirmCondition(0, VehicleCondition.Stage.Return);
        vm.prank(owner);
        escrow.confirmReturn(0);
        assertFalse(escrow.carBusy(0));
    }
}
