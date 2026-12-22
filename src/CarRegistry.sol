pragma solidity ^0.8.20;

contract CarRegistry {
    struct Car {
        uint256 id;
        address owner;
        string model;
        uint256 pricePerDay;
        uint256 depositAmount;
        bool isActive;
    }

    uint256 public nextCarId;
    mapping(uint256 => Car) public cars;

    event CarListed(uint256 indexed carId, address indexed owner, string model, uint256 pricePerDay);
    event CarDeactivated(uint256 indexed carId);

    function listCar(string memory _model, uint256 _pricePerDay, uint256 _depositAmount) public {
        require(_pricePerDay > 0, unicode"Цена должна быть больше нуля");
        require(_depositAmount > 0, unicode"Залог должен быть больше нуля");

        cars[nextCarId] = Car({
            id: nextCarId,
            owner: msg.sender,
            model: _model,
            pricePerDay: _pricePerDay,
            depositAmount: _depositAmount,
            isActive: true
        });

        emit CarListed(nextCarId, msg.sender, _model, _pricePerDay);
        nextCarId++;
    }

    function deactivateCar(uint256 _carId) external {
        require(
            cars[_carId].isActive,
            unicode"Автомобиль не найден или снят с публикации"
        );
        require(cars[_carId].owner == msg.sender, unicode"Вы не владелец автомобиля");

        cars[_carId].isActive = false;
        emit CarDeactivated(_carId);
    }

    function getCar(uint256 _carId) public view returns (Car memory) {
        require(
            cars[_carId].isActive,
            unicode"Автомобиль не найден или снят с публикации"
        );
        return cars[_carId];
    }
}
