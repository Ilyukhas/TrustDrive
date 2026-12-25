pragma solidity ^0.8.20;

import "forge-std/Test.sol";
import "../src/CarRegistry.sol";

contract CarRegistryTest is Test {
    CarRegistry public registry;
    address public owner;

    function setUp() public {
        registry = new CarRegistry();
        owner = makeAddr("owner");
    }

    function test_ListCar() public {
        vm.prank(owner);
        registry.listCar("Toyota Camry", 1 ether, 2 ether);

        assertEq(registry.nextCarId(), 1);

        CarRegistry.Car memory car = registry.getCar(0);
        assertEq(car.owner, owner);
        assertEq(car.model, "Toyota Camry");
        assertEq(car.pricePerDay, 1 ether);
        assertEq(car.depositAmount, 2 ether);
        assertTrue(car.isActive);
    }

    function details() internal pure returns (CarRegistry.CarDetails memory) {
        string[] memory photos = new string[](1);
        photos[0] = "https://example.com/car.jpg";
        return CarRegistry.CarDetails(
            "Toyota",
            2020,
            "TEST123",
            unicode"Иркутск",
            unicode"Автомат",
            unicode"Бензин",
            5,
            unicode"Чистый салон",
            photos
        );
    }

    function test_ListCarWithDetails() public {
        vm.prank(owner);
        registry.listCarWithDetails("Camry", 1 ether, 2 ether, details());
        CarRegistry.CarDetails memory saved = registry.getCarDetails(0);
        assertEq(registry.getCar(0).owner, owner);
        assertEq(saved.brand, "Toyota");
        assertEq(saved.year, 2020);
        assertEq(saved.plate, "TEST123");
        assertEq(saved.city, unicode"Иркутск");
        assertEq(saved.seats, 5);
        assertEq(saved.photos[0], "https://example.com/car.jpg");
    }

    function test_LegacyCarHasEmptyDetails() public {
        registry.listCar("Toyota", 1 ether, 2 ether);
        assertEq(registry.getCarDetails(0).year, 0);
        assertEq(registry.getCarDetails(0).photos.length, 0);
    }

    function test_RejectInvalidDetails() public {
        CarRegistry.CarDetails memory data = details();
        data.brand = "";
        vm.expectRevert();
        registry.listCarWithDetails("Camry", 1 ether, 2 ether, data);
        data = details();
        data.year = 1800;
        vm.expectRevert();
        registry.listCarWithDetails("Camry", 1 ether, 2 ether, data);
        data = details();
        data.plate = "";
        vm.expectRevert();
        registry.listCarWithDetails("Camry", 1 ether, 2 ether, data);
        data = details();
        data.city = "";
        vm.expectRevert();
        registry.listCarWithDetails("Camry", 1 ether, 2 ether, data);
        data = details();
        data.transmission = "";
        vm.expectRevert();
        registry.listCarWithDetails("Camry", 1 ether, 2 ether, data);
        data = details();
        data.fuel = "";
        vm.expectRevert();
        registry.listCarWithDetails("Camry", 1 ether, 2 ether, data);
        data = details();
        data.seats = 10;
        vm.expectRevert();
        registry.listCarWithDetails("Camry", 1 ether, 2 ether, data);
        data = details();
        data.description = string(new bytes(4001));
        vm.expectRevert();
        registry.listCarWithDetails("Camry", 1 ether, 2 ether, data);
        data = details();
        data.photos = new string[](6);
        vm.expectRevert();
        registry.listCarWithDetails("Camry", 1 ether, 2 ether, data);
        data = details();
        data.photos[0] = "";
        vm.expectRevert();
        registry.listCarWithDetails("Camry", 1 ether, 2 ether, data);
        assertEq(registry.nextCarId(), 0);
    }

    function test_RejectEmptyModel() public {
        vm.expectRevert();
        registry.listCar("", 1 ether, 2 ether);
    }

    function test_RevertWhen_PriceIsZero() public {
        vm.prank(owner);
        vm.expectRevert(unicode"Цена должна быть больше нуля");
        registry.listCar("Toyota Camry", 0, 2 ether);
    }

    function test_RevertWhen_DepositIsZero() public {
        vm.prank(owner);
        vm.expectRevert(unicode"Залог должен быть больше нуля");
        registry.listCar("Toyota Camry", 1 ether, 0);
    }

    function test_RevertWhen_CarNotActive() public {
        vm.expectRevert(unicode"Автомобиль не найден или снят с публикации");
        registry.getCar(99);
    }

    function test_DeactivateCar() public {
        vm.startPrank(owner);
        registry.listCar("Toyota Camry", 1 ether, 2 ether);
        registry.deactivateCar(0);
        vm.stopPrank();

        vm.expectRevert(unicode"Автомобиль не найден или снят с публикации");
        registry.getCar(0);
    }

    function test_RevertWhen_DeactivateByStranger() public {
        vm.prank(owner);
        registry.listCar("Toyota Camry", 1 ether, 2 ether);

        vm.prank(makeAddr("stranger"));
        vm.expectRevert(unicode"Вы не владелец автомобиля");
        registry.deactivateCar(0);
    }

    function test_RevertWhen_DeactivateTwice() public {
        vm.startPrank(owner);
        registry.listCar("Toyota Camry", 1 ether, 2 ether);
        registry.deactivateCar(0);
        vm.expectRevert(unicode"Автомобиль не найден или снят с публикации");
        registry.deactivateCar(0);
        vm.stopPrank();
    }
}
