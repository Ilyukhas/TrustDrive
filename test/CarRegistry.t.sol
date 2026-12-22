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
