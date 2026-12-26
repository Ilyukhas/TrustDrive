pragma solidity ^0.8.20;

interface IConditionEscrow {
    function rentals(uint256 id) external view returns (uint256, address, address, uint256, uint256, uint256, uint8);
}

contract VehicleCondition {
    enum Stage {
        Handover,
        Return
    }

    struct Report {
        uint256 mileage;
        uint8 fuel;
        string damages;
        string[] photos;
        address submittedBy;
        uint256 recordedAt;
        uint256 confirmedAt;
        bool ownerConfirmed;
        bool renterConfirmed;
    }

    IConditionEscrow public immutable escrow;
    mapping(uint256 => mapping(Stage => Report)) private reports;

    event ConditionRecorded(uint256 indexed rentalId, Stage indexed stage, address indexed author);
    event ConditionConfirmed(uint256 indexed rentalId, Stage indexed stage, address indexed author);

    constructor(IConditionEscrow escrow_) {
        require(address(escrow_) != address(0));
        escrow = escrow_;
    }

    function recordCondition(
        uint256 id,
        Stage stage,
        uint256 mileage,
        uint8 fuel,
        string calldata damages,
        string[] calldata photos
    ) external {
        (, address owner, address renter,,,, uint8 status) = escrow.rentals(id);
        require(msg.sender == owner || msg.sender == renter);
        require(
            stage == Stage.Handover ? status == 1 || status == 7 : status == 3,
            unicode"В этом статусе нельзя составить акт"
        );
        Report storage report = reports[id][stage];
        require(report.submittedBy == address(0), unicode"Акт уже составлен");
        require(fuel <= 100, unicode"Уровень топлива должен быть от 0 до 100");
        require(
            bytes(damages).length <= 4000,
            unicode"Описание повреждений слишком длинное"
        );
        require(
            photos.length <= 5, unicode"Можно добавить не больше пяти фотографий"
        );
        if (stage == Stage.Return) {
            require(
                mileage >= reports[id][Stage.Handover].mileage,
                unicode"Пробег не может уменьшиться"
            );
        }
        for (uint256 i = 0; i < photos.length; i++) {
            require(
                bytes(photos[i]).length > 0 && bytes(photos[i]).length <= 1000,
                unicode"Проверьте ссылку на фотографию"
            );
        }
        report.mileage = mileage;
        report.fuel = fuel;
        report.damages = damages;
        for (uint256 i = 0; i < photos.length; i++) report.photos.push(photos[i]);
        report.submittedBy = msg.sender;
        report.recordedAt = block.timestamp;
        report.ownerConfirmed = msg.sender == owner;
        report.renterConfirmed = msg.sender == renter;
        emit ConditionRecorded(id, stage, msg.sender);
        emit ConditionConfirmed(id, stage, msg.sender);
    }

    function confirmCondition(uint256 id, Stage stage) external {
        (, address owner, address renter,,,, uint8 status) = escrow.rentals(id);
        require(msg.sender == owner || msg.sender == renter);
        require(
            stage == Stage.Handover ? status == 1 || status == 7 : status == 3,
            unicode"В этом статусе нельзя подтвердить акт"
        );
        Report storage report = reports[id][stage];
        require(report.submittedBy != address(0), unicode"Акт ещё не составлен");
        if (msg.sender == owner) {
            require(!report.ownerConfirmed, unicode"Вы уже подтвердили акт");
            report.ownerConfirmed = true;
        } else {
            require(!report.renterConfirmed, unicode"Вы уже подтвердили акт");
            report.renterConfirmed = true;
        }
        report.confirmedAt = block.timestamp;
        emit ConditionConfirmed(id, stage, msg.sender);
    }

    function isConfirmed(uint256 id, Stage stage) external view returns (bool) {
        Report storage report = reports[id][stage];
        return report.ownerConfirmed && report.renterConfirmed;
    }

    // Заполняется только при подтверждении второй стороной, до этого равно нулю.
    function confirmedAt(uint256 id, Stage stage) external view returns (uint256) {
        return reports[id][stage].confirmedAt;
    }

    function getReport(uint256 id, Stage stage) external view returns (Report memory) {
        return reports[id][stage];
    }
}
