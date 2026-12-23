pragma solidity ^0.8.20;

interface IRentalEscrow {
    function resolveDispute(uint256 rentalId, uint256 renterBps) external;
}

contract DisputeResolver {
    IRentalEscrow public immutable escrow;
    address public immutable arbiter;

    constructor(IRentalEscrow escrow_, address arbiter_) {
        require(address(escrow_) != address(0));
        require(arbiter_ != address(0));
        escrow = escrow_;
        arbiter = arbiter_;
    }

    function resolveDispute(uint256 rentalId, uint256 renterBps) external {
        require(msg.sender == arbiter);
        escrow.resolveDispute(rentalId, renterBps);
    }
}
