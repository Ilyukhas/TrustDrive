pragma solidity ^0.8.20;

import {Script} from "forge-std/Script.sol";
import {CarRegistry} from "../src/CarRegistry.sol";
import {RentalEscrow} from "../src/RentalEscrow.sol";

contract Deploy is Script {
    function run() external returns (CarRegistry registry, RentalEscrow escrow) {
        vm.startBroadcast();
        registry = new CarRegistry();
        escrow = new RentalEscrow(registry);
        vm.stopBroadcast();
    }
}
