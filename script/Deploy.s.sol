pragma solidity ^0.8.20;

import {Script} from "forge-std/Script.sol";
import {CarRegistry} from "../src/CarRegistry.sol";
import {RentalEscrow} from "../src/RentalEscrow.sol";
import {DisputeResolver} from "../src/DisputeResolver.sol";
import {DisputeView} from "../src/DisputeView.sol";
import {VehicleCondition, IConditionEscrow} from "../src/VehicleCondition.sol";

contract Deploy is Script {
    function run() external returns (CarRegistry registry, RentalEscrow escrow, DisputeResolver resolver) {
        address arbiter = vm.envOr("ARBITER_ADDRESS", address(0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC));
        address backup = vm.envOr("BACKUP_ARBITER_ADDRESS", address(0x90F79bf6EB2c4f870365E785982E1f101E93b906));

        vm.startBroadcast();
        registry = new CarRegistry();
        escrow = new RentalEscrow(registry);
        resolver = new DisputeResolver(escrow, arbiter);
        escrow.setDisputeResolver(resolver);
        VehicleCondition condition = new VehicleCondition(IConditionEscrow(address(escrow)));
        escrow.setVehicleCondition(condition);
        resolver.setBackupArbiter(backup);
        new DisputeView(escrow);
        vm.stopBroadcast();
    }
}
