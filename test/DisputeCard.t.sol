pragma solidity ^0.8.20;

import {Test} from "forge-std/Test.sol";
import {CarRegistry} from "../src/CarRegistry.sol";
import {RentalEscrow} from "../src/RentalEscrow.sol";
import {DisputeResolver} from "../src/DisputeResolver.sol";
import {DisputeView} from "../src/DisputeView.sol";

contract DisputeCardTest is Test {
    CarRegistry registry;
    RentalEscrow escrow;
    DisputeResolver resolver;
    DisputeView reader;
    address owner = makeAddr("owner");
    address renter = makeAddr("renter");
    address arbiter = makeAddr("arbiter");
    address stranger = makeAddr("stranger");

    function setUp() public {
        vm.warp(10 days);
        registry = new CarRegistry();
        escrow = new RentalEscrow(registry);
        resolver = new DisputeResolver(escrow, arbiter);
        escrow.setDisputeResolver(resolver);
        reader = new DisputeView(escrow);
        string[] memory photos = new string[](1);
        photos[0] = "https://example.com/car.jpg";
        CarRegistry.CarDetails memory details = CarRegistry.CarDetails(
            "Toyota",
            2020,
            "TEST123",
            unicode"Иркутск",
            unicode"Автомат",
            unicode"Бензин",
            5,
            unicode"Описание",
            photos
        );
        vm.prank(owner);
        registry.listCarWithDetails("Camry", 1 ether, 3 ether, details);
        vm.deal(renter, 20 ether);
        vm.prank(renter);
        escrow.bookCar{value: 5 ether}(0, 2);
        vm.prank(owner);
        escrow.confirmHandover(0);
        vm.prank(renter);
        escrow.confirmReceipt(0);
    }

    function claim() private pure returns (DisputeResolver.Claim memory) {
        return DisputeResolver.Claim(unicode"Обнаружены повреждения", "", 1 ether, 0);
    }

    function evidence(uint256 count) private pure returns (DisputeResolver.Evidence[] memory result) {
        result = new DisputeResolver.Evidence[](count);
        for (uint256 i = 0; i < count; i++) {
            result[i] = DisputeResolver.Evidence("ipfs://photo", unicode"Фото повреждения");
        }
    }

    function open() private {
        vm.prank(renter);
        escrow.openDisputeWithEvidence(0, claim(), DisputeResolver.Category.Damage, evidence(2));
    }

    function test_FullCardContainsCarPartiesTermsAndHistory() public {
        vm.warp(10 days + 10);
        vm.prank(renter);
        escrow.requestReturn(0);
        open();
        vm.warp(10 days + 20);
        vm.prank(owner);
        resolver.submitResponseWithEvidence(
            0, unicode"Повреждения были до передачи", evidence(2)
        );
        DisputeView.DisputeCard memory card = reader.getDisputeCard(0);
        assertEq(card.car.model, "Camry");
        assertEq(card.carDetails.brand, "Toyota");
        assertEq(card.carDetails.year, 2020);
        assertEq(card.carDetails.photos[0], "https://example.com/car.jpg");
        assertEq(card.rental.owner, owner);
        assertEq(card.rental.renter, renter);
        assertEq(card.rental.daysCount, 2);
        assertEq(card.rental.payment, 2 ether);
        assertEq(card.rental.deposit, 3 ether);
        assertEq(card.bookedAt, 10 days);
        assertEq(card.handoverDeadline, 11 days);
        assertEq(card.startedAt, 10 days);
        assertEq(card.expectedReturnAt, 12 days);
        assertEq(card.returnRequestedAt, 10 days + 10);
        assertEq(card.info.openedAt, 10 days + 10);
        assertEq(card.info.respondedAt, 10 days + 20);
        assertEq(uint256(card.info.category), uint256(DisputeResolver.Category.Damage));
        assertEq(card.info.claimEvidence.length, 2);
        assertEq(card.info.responseEvidence.length, 2);
        assertEq(card.info.claimEvidence[0].description, unicode"Фото повреждения");
        assertEq(card.dispute.openedBy, renter);
        assertEq(card.dispute.claim.requestedRefund, 1 ether);
        assertEq(card.info.decidedBy, address(0));
    }

    function test_ClosedCardRemainsAvailableAfterCarDeactivated() public {
        open();
        vm.prank(owner);
        resolver.submitResponseWithEvidence(0, unicode"Ответ владельца", evidence(1));
        vm.prank(arbiter);
        resolver.resolveDisputeWithAmounts(0, 1 ether, 0.5 ether, unicode"Материалы рассмотрены");
        vm.prank(owner);
        registry.deactivateCar(0);
        DisputeView.DisputeCard memory card = reader.getDisputeCard(0);
        assertFalse(card.car.isActive);
        assertTrue(card.dispute.resolved);
        assertEq(card.info.decidedBy, arbiter);
        assertEq(card.dispute.decision, unicode"Материалы рассмотрены");
        assertEq(uint256(card.rental.status), uint256(RentalEscrow.Status.Completed));
        assertEq(card.info.claimEvidence.length, 2);
        assertEq(escrow.balances(renter), 3.5 ether);
        assertEq(escrow.balances(owner), 1.5 ether);
        vm.prank(owner);
        vm.expectRevert();
        resolver.submitResponseWithEvidence(0, unicode"Новый ответ", evidence(1));
    }

    function test_LegacyCallsKeepTheirEvidence() public {
        DisputeResolver.Claim memory data = claim();
        data.evidenceURI = "ipfs://legacy-claim";
        vm.prank(renter);
        escrow.openDisputeWithDetails(0, data);
        vm.prank(owner);
        resolver.submitResponse(0, unicode"Ответ", "ipfs://legacy-response");
        DisputeResolver.DisputeInfo memory info = resolver.getDisputeInfo(0);
        assertEq(uint256(info.category), uint256(DisputeResolver.Category.Other));
        assertEq(info.claimEvidence[0].uri, data.evidenceURI);
        assertEq(info.responseEvidence[0].uri, "ipfs://legacy-response");
        assertEq(resolver.getDispute(0).responseEvidenceURI, "ipfs://legacy-response");
    }

    function test_TooManyAttachmentsRollBackOpening() public {
        vm.prank(renter);
        vm.expectRevert();
        escrow.openDisputeWithEvidence(0, claim(), DisputeResolver.Category.Other, evidence(6));
        assertEq(resolver.getDispute(0).openedBy, address(0));
        assertEq(resolver.getDisputeInfo(0).openedAt, 0);
        (,,,,,, RentalEscrow.Status status) = escrow.rentals(0);
        assertEq(uint256(status), uint256(RentalEscrow.Status.Active));
        assertTrue(escrow.carBusy(0));
    }

    function test_LegacyLinkCountsTowardsLimit() public {
        DisputeResolver.Claim memory data = claim();
        data.evidenceURI = "ipfs://legacy";
        vm.prank(renter);
        vm.expectRevert();
        escrow.openDisputeWithEvidence(0, data, DisputeResolver.Category.NotAsDescribed, evidence(5));
        vm.prank(renter);
        escrow.openDisputeWithEvidence(0, data, DisputeResolver.Category.NotAsDescribed, evidence(4));
        assertEq(resolver.getDisputeInfo(0).claimEvidence.length, 5);
    }

    function test_InvalidAttachmentDoesNotLeavePartialClaim() public {
        DisputeResolver.Evidence[] memory items = evidence(2);
        for (uint256 i = 0; i < 3; i++) {
            items[1] = DisputeResolver.Evidence("ipfs://photo", "");
            if (i == 0) items[1].uri = "";
            if (i == 1) items[1].uri = string(new bytes(1001));
            if (i == 2) items[1].description = string(new bytes(501));
            vm.prank(renter);
            vm.expectRevert();
            escrow.openDisputeWithEvidence(0, claim(), DisputeResolver.Category.Damage, items);
            assertEq(resolver.getDisputeInfo(0).claimEvidence.length, 0);
        }
    }

    function test_InvalidResponseCanBeCorrectedWithoutPartialData() public {
        open();
        vm.prank(owner);
        vm.expectRevert();
        resolver.submitResponseWithEvidence(0, unicode"Ответ", evidence(6));
        assertFalse(resolver.getDispute(0).responded);
        assertEq(resolver.getDisputeInfo(0).respondedAt, 0);
        assertEq(resolver.getDisputeInfo(0).responseEvidence.length, 0);
        vm.prank(owner);
        resolver.submitResponseWithEvidence(0, unicode"Исправленный ответ", evidence(5));
        assertEq(resolver.getDisputeInfo(0).responseEvidence.length, 5);
        vm.prank(owner);
        vm.expectRevert();
        resolver.submitResponseWithEvidence(0, unicode"Повторный ответ", evidence(0));
    }

    function test_EvidenceRequiresRentalPartyAndValidResponseWindow() public {
        vm.prank(stranger);
        vm.expectRevert();
        escrow.openDisputeWithEvidence(0, claim(), DisputeResolver.Category.Other, evidence(1));
        vm.prank(stranger);
        vm.expectRevert();
        resolver.registerDisputeWithEvidence(0, renter, claim(), DisputeResolver.Category.Other, evidence(1));
        open();
        vm.prank(renter);
        vm.expectRevert();
        resolver.submitResponseWithEvidence(0, unicode"Ответ заявителя", evidence(1));
        vm.prank(stranger);
        vm.expectRevert();
        resolver.submitResponseWithEvidence(0, unicode"Чужой ответ", evidence(1));
        vm.warp(resolver.getDispute(0).responseDeadline);
        vm.prank(owner);
        vm.expectRevert();
        resolver.submitResponseWithEvidence(0, unicode"Поздний ответ", evidence(1));
    }

    function test_EmptyAttachmentsAreAllowedAndBackupIsRecorded() public {
        resolver.setBackupArbiter(stranger);
        vm.prank(owner);
        escrow.openDisputeWithEvidence(0, claim(), DisputeResolver.Category.NotDelivered, evidence(0));
        vm.warp(resolver.getDispute(0).responseDeadline + resolver.REVIEW_PERIOD());
        vm.prank(stranger);
        resolver.resolveDisputeWithAmounts(0, 2 ether, 0, unicode"Полный возврат");
        DisputeView.DisputeCard memory card = reader.getDisputeCard(0);
        assertEq(card.info.decidedBy, stranger);
        assertEq(card.info.claimEvidence.length, 0);
        assertEq(card.info.responseEvidence.length, 0);
    }

    function test_InvalidDecisionRollsBackDecidingArbiter() public {
        open();
        vm.prank(owner);
        resolver.submitResponseWithEvidence(0, unicode"Ответ", evidence(0));
        vm.prank(arbiter);
        vm.expectRevert();
        resolver.resolveDisputeWithAmounts(0, 3 ether, 0, unicode"Решение");
        assertEq(resolver.getDisputeInfo(0).decidedBy, address(0));
        assertFalse(resolver.getDispute(0).resolved);
    }

    function test_UnknownCardIsRejected() public {
        vm.expectRevert();
        reader.getDisputeCard(99);
        vm.expectRevert();
        reader.getDisputeCard(0);
        vm.expectRevert();
        new DisputeView(RentalEscrow(address(0)));
    }
}
