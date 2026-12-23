pragma solidity ^0.8.20;

import {Script} from "forge-std/Script.sol";
import {CarRegistry} from "../src/CarRegistry.sol";
import {RentalEscrow} from "../src/RentalEscrow.sol";
import {DisputeResolver} from "../src/DisputeResolver.sol";

contract Deploy is Script {
    function run() external returns (CarRegistry registry, RentalEscrow escrow, DisputeResolver resolver) {
        //по умолчанию арбитр — 3-й аккаунт Anvil
        address arbiter = vm.envOr("ARBITER_ADDRESS", address(0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC));

        vm.startBroadcast();
        registry = new CarRegistry();
        escrow = new RentalEscrow(registry);
        resolver = new DisputeResolver(escrow, arbiter);
        escrow.setDisputeResolver(resolver);
        vm.stopBroadcast();
    }
}
