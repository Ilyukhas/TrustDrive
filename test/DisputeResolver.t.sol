pragma solidity ^0.8.20;

import {Test} from "forge-std/Test.sol";
import {CarRegistry} from "../src/CarRegistry.sol";
import {RentalEscrow} from "../src/RentalEscrow.sol";
import {DisputeResolver} from "../src/DisputeResolver.sol";

contract DisputeResolverTest is Test {
    CarRegistry registry;
    RentalEscrow escrow;
    DisputeResolver resolver;
    address owner = makeAddr("owner");
    address renter = makeAddr("renter");
    address arbiter = makeAddr("arbiter");
    address stranger = makeAddr("stranger");

    function setUp() public {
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

    function claim() private pure returns (DisputeResolver.Claim memory) {
        return DisputeResolver.Claim(unicode"Автомобиль повреждён", "ipfs://claim", 2 ether, 0);
    }

    function openClaim(address opener) private {
        vm.prank(owner);
        escrow.confirmHandover(0);
        vm.prank(renter);
        escrow.confirmReceipt(0);
        vm.prank(opener);
        escrow.openDisputeWithDetails(0, claim());
    }

    function respond(address author) private {
        vm.prank(author);
        resolver.submitResponse(
            0, unicode"Прошу учесть фотографии до передачи", "ipfs://response"
        );
    }

    function decide(uint256 refund, uint256 compensation) private {
        vm.prank(arbiter);
        resolver.resolveDisputeWithAmounts(
            0, refund, compensation, unicode"Материалы сторон рассмотрены"
        );
    }

    function test_FullRefundAfterHandover() public {
        openClaim(renter);
        DisputeResolver.Dispute memory dispute = resolver.getDispute(0);
        assertEq(dispute.openedBy, renter);
        assertEq(dispute.claim.description, unicode"Автомобиль повреждён");
        assertEq(dispute.claim.evidenceURI, "ipfs://claim");
        assertEq(dispute.claim.requestedRefund, 2 ether);
        assertEq(dispute.responseDeadline, block.timestamp + 24 hours);
        respond(owner);
        decide(2 ether, 0);

        dispute = resolver.getDispute(0);
        assertTrue(dispute.resolved);
        assertTrue(dispute.responded);
        assertEq(dispute.responseEvidenceURI, "ipfs://response");
        assertEq(dispute.decision, unicode"Материалы сторон рассмотрены");
        assertEq(dispute.paymentRefund, 2 ether);
        assertEq(dispute.ownerCompensation, 0);
        assertEq(dispute.resolvedAt, block.timestamp);
        assertFalse(escrow.carBusy(0));
        assertEq(escrow.balances(owner), 0);
        assertEq(escrow.balances(renter), 5 ether);
        vm.prank(renter);
        escrow.withdraw();
        assertEq(renter.balance, 20 ether);
        assertEq(address(escrow).balance, 0);
    }

    function test_OwnerOpensAndRenterResponds() public {
        openClaim(owner);
        respond(renter);
        decide(0.5 ether, 1 ether);
        assertEq(escrow.balances(renter), 2.5 ether);
        assertEq(escrow.balances(owner), 2.5 ether);
        vm.prank(owner);
        escrow.withdraw();
        vm.prank(renter);
        escrow.withdraw();
        assertEq(address(escrow).balance, 0);
    }

    function test_DecisionWaitsForReplyOrDeadline() public {
        openClaim(renter);
        uint256 deadline = resolver.getDispute(0).responseDeadline;
        vm.warp(deadline - 1);
        vm.prank(arbiter);
        vm.expectRevert();
        resolver.resolveDisputeWithAmounts(0, 2 ether, 0, unicode"Решение");
        vm.warp(deadline);
        vm.prank(owner);
        vm.expectRevert();
        resolver.submitResponse(0, unicode"Поздний ответ", "");
        decide(2 ether, 0);
        assertEq(escrow.balances(renter), 5 ether);
    }

    function test_OnlyOtherPartyCanRespondOnce() public {
        openClaim(renter);
        vm.prank(renter);
        vm.expectRevert();
        resolver.submitResponse(0, unicode"Ответ", "");
        vm.prank(stranger);
        vm.expectRevert();
        resolver.submitResponse(0, unicode"Ответ", "");
        vm.prank(arbiter);
        vm.expectRevert();
        resolver.submitResponse(0, unicode"Ответ", "");
        respond(owner);
        vm.prank(owner);
        vm.expectRevert();
        resolver.submitResponse(0, unicode"Другой ответ", "");
        assertEq(
            resolver.getDispute(0).response, unicode"Прошу учесть фотографии до передачи"
        );
    }

    function test_CannotUseLegacyDecisionForDetailedDispute() public {
        openClaim(renter);
        vm.prank(arbiter);
        vm.expectRevert();
        resolver.resolveDispute(0, 10000);
        assertTrue(escrow.carBusy(0));
        assertEq(escrow.balances(renter), 0);
    }

    function test_OnlyArbiterCanDecideAndOnlyResolverCanPay() public {
        openClaim(renter);
        respond(owner);
        vm.prank(owner);
        vm.expectRevert();
        resolver.resolveDisputeWithAmounts(0, 0, 3 ether, unicode"Решение");
        vm.prank(renter);
        vm.expectRevert();
        resolver.resolveDisputeWithAmounts(0, 2 ether, 0, unicode"Решение");
        vm.prank(stranger);
        vm.expectRevert();
        escrow.settleDispute(0, 2 ether, 0);
    }

    function test_InvalidAmountsRollbackDecision() public {
        openClaim(renter);
        respond(owner);
        vm.startPrank(arbiter);
        vm.expectRevert();
        resolver.resolveDisputeWithAmounts(0, 2 ether + 1, 0, unicode"Решение");
        vm.expectRevert();
        resolver.resolveDisputeWithAmounts(0, 0, 3 ether + 1, unicode"Решение");
        vm.stopPrank();
        assertFalse(resolver.getDispute(0).resolved);
        assertEq(resolver.getDispute(0).decision, "");
        assertEq(escrow.balances(renter), 0);
        assertEq(escrow.balances(owner), 0);
        decide(2 ether, 0);
    }

    function test_CannotRepeatDecisionOrAddLateMaterials() public {
        openClaim(renter);
        respond(owner);
        decide(0, 3 ether);
        vm.prank(arbiter);
        vm.expectRevert();
        resolver.resolveDisputeWithAmounts(0, 2 ether, 0, unicode"Новое решение");
        vm.prank(owner);
        vm.expectRevert();
        resolver.submitResponse(0, unicode"Ответ", "");
        vm.prank(renter);
        vm.expectRevert();
        escrow.openDisputeWithDetails(0, claim());
        assertEq(escrow.balances(owner), 5 ether);
        assertEq(escrow.balances(renter), 0);
    }

    function test_EmptyAndOversizedMaterialsRejected() public {
        DisputeResolver.Claim memory data = claim();
        data.description = "";
        vm.prank(renter);
        vm.expectRevert();
        escrow.openDisputeWithDetails(0, data);
        data.description = string(new bytes(4001));
        vm.prank(renter);
        vm.expectRevert();
        escrow.openDisputeWithDetails(0, data);
        data = claim();
        data.evidenceURI = string(new bytes(1001));
        vm.prank(renter);
        vm.expectRevert();
        escrow.openDisputeWithDetails(0, data);
        assertEq(resolver.getDispute(0).openedBy, address(0));
        (,,,,,, RentalEscrow.Status status) = escrow.rentals(0);
        assertEq(uint256(status), uint256(RentalEscrow.Status.Booked));
    }

    function test_ClaimsCannotExceedRentalFunds() public {
        DisputeResolver.Claim memory data = claim();
        data.requestedRefund = 2 ether + 1;
        vm.prank(renter);
        vm.expectRevert();
        escrow.openDisputeWithDetails(0, data);
        data = claim();
        data.requestedCompensation = 3 ether + 1;
        vm.prank(owner);
        vm.expectRevert();
        escrow.openDisputeWithDetails(0, data);
    }

    function test_ResponseAndDecisionRequireDescription() public {
        openClaim(renter);
        vm.startPrank(owner);
        vm.expectRevert();
        resolver.submitResponse(0, "", "");
        vm.expectRevert();
        resolver.submitResponse(0, string(new bytes(4001)), "");
        vm.expectRevert();
        resolver.submitResponse(0, unicode"Ответ", string(new bytes(1001)));
        vm.stopPrank();
        respond(owner);
        vm.startPrank(arbiter);
        vm.expectRevert();
        resolver.resolveDisputeWithAmounts(0, 0, 0, "");
        vm.expectRevert();
        resolver.resolveDisputeWithAmounts(0, 0, 0, string(new bytes(4001)));
        vm.stopPrank();
        decide(0, 0);
    }

    function test_UnknownDisputeAndDirectRegistrationRejected() public {
        vm.prank(stranger);
        vm.expectRevert();
        resolver.registerDispute(0, renter, claim());
        vm.prank(owner);
        vm.expectRevert();
        resolver.submitResponse(99, unicode"Ответ", "");
        vm.prank(arbiter);
        vm.expectRevert();
        resolver.resolveDisputeWithAmounts(99, 0, 0, unicode"Решение");
        vm.expectRevert();
        escrow.getDisputeTerms(99);
    }

    function test_DisputeBeforeHandoverCanRefundEverything() public {
        vm.prank(renter);
        escrow.openDisputeWithDetails(0, claim());
        respond(owner);
        decide(2 ether, 0);
        assertEq(escrow.balances(renter), 5 ether);
    }

    function test_OwnerCanDisputeWhileWaitingForReceipt() public {
        vm.prank(owner);
        escrow.confirmHandover(0);
        vm.prank(owner);
        escrow.openDisputeWithDetails(0, claim());
        respond(renter);
        decide(2 ether, 1 ether);
        assertEq(escrow.balances(owner), 1 ether);
        assertEq(escrow.balances(renter), 4 ether);
        assertFalse(escrow.carBusy(0));
    }

    function test_OptionalEvidenceCanBeEmpty() public {
        DisputeResolver.Claim memory data = claim();
        data.evidenceURI = "";
        vm.prank(owner);
        escrow.openDisputeWithDetails(0, data);
        vm.prank(renter);
        resolver.submitResponse(0, unicode"Ответ", "");
        decide(0, 0);
    }

    function testFuzz_PayoutsAlwaysMatchRentalFunds(uint256 refund, uint256 compensation) public {
        refund = bound(refund, 0, 2 ether);
        compensation = bound(compensation, 0, 3 ether);
        openClaim(renter);
        respond(owner);
        decide(refund, compensation);
        assertEq(escrow.balances(renter), 3 ether - compensation + refund);
        assertEq(escrow.balances(owner), 2 ether - refund + compensation);
        assertEq(escrow.balances(owner) + escrow.balances(renter), 5 ether);
    }

    function test_BackupCanResolveOnlyAfterReviewDeadline() public {
        address backup = makeAddr("backup");
        resolver.setBackupArbiter(backup);
        openClaim(renter);
        respond(owner);
        uint256 deadline = resolver.getDispute(0).responseDeadline + resolver.REVIEW_PERIOD();
        vm.warp(deadline - 1);
        vm.prank(backup);
        vm.expectRevert();
        resolver.resolveDisputeWithAmounts(0, 2 ether, 0, unicode"Решение");
        vm.warp(deadline);
        vm.prank(backup);
        resolver.resolveDisputeWithAmounts(0, 2 ether, 0, unicode"Решение резервного арбитра");
        assertEq(escrow.balances(renter), 5 ether);
        assertFalse(escrow.carBusy(0));
        assertTrue(resolver.getDispute(0).resolved);
        vm.prank(arbiter);
        vm.expectRevert();
        resolver.resolveDisputeWithAmounts(0, 0, 3 ether, unicode"Повторное решение");
    }

    function test_BackupCannotResolveOwnRental() public {
        resolver.setBackupArbiter(renter);
        openClaim(renter);
        vm.warp(resolver.getDispute(0).responseDeadline + resolver.REVIEW_PERIOD());
        vm.prank(renter);
        vm.expectRevert();
        resolver.resolveDisputeWithAmounts(0, 2 ether, 0, unicode"Решение");
        resolver.setBackupArbiter(owner);
        vm.prank(owner);
        vm.expectRevert();
        resolver.resolveDisputeWithAmounts(0, 0, 3 ether, unicode"Решение");
        assertFalse(resolver.getDispute(0).resolved);
        decide(2 ether, 0);
        assertEq(escrow.balances(renter), 5 ether);
    }

    function test_OnlyDeployerOrArbiterCanSetBackup() public {
        address backup = makeAddr("backup");
        vm.prank(stranger);
        vm.expectRevert();
        resolver.setBackupArbiter(backup);
        vm.expectRevert();
        resolver.setBackupArbiter(address(0));
        vm.expectRevert();
        resolver.setBackupArbiter(arbiter);
        vm.expectRevert();
        resolver.setBackupArbiter(address(escrow));
        vm.prank(arbiter);
        resolver.setBackupArbiter(backup);
        assertEq(resolver.backupArbiter(), backup);
    }

    function test_BackupCannotUseLegacyDecision() public {
        address backup = makeAddr("backup");
        resolver.setBackupArbiter(backup);
        openClaim(renter);
        vm.warp(resolver.getDispute(0).responseDeadline + resolver.REVIEW_PERIOD());
        vm.prank(backup);
        vm.expectRevert();
        resolver.resolveDispute(0, 10000);
        assertFalse(resolver.getDispute(0).resolved);
    }
}
