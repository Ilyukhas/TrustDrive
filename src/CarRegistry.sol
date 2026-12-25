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

    struct CarDetails {
        string brand;
        uint16 year;
        string plate;
        string city;
        string transmission;
        string fuel;
        uint8 seats;
        string description;
        string[] photos;
    }

    uint256 public nextCarId;
    mapping(uint256 => Car) public cars;
    mapping(uint256 => CarDetails) private carDetails;

    event CarListed(uint256 indexed carId, address indexed owner, string model, uint256 pricePerDay);
    event CarDeactivated(uint256 indexed carId);

    function listCar(string memory _model, uint256 _pricePerDay, uint256 _depositAmount) public {
        require(
            bytes(_model).length > 0 && bytes(_model).length <= 120,
            unicode"Проверьте название модели"
        );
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

    function listCarWithDetails(
        string memory model,
        uint256 pricePerDay,
        uint256 depositAmount,
        CarDetails calldata details
    ) external {
        require(
            bytes(details.brand).length > 0 && bytes(details.brand).length <= 80, unicode"Укажите марку"
        );
        require(details.year >= 1900 && details.year <= 2100, unicode"Проверьте год выпуска");
        require(
            bytes(details.plate).length > 0 && bytes(details.plate).length <= 40,
            unicode"Укажите номер автомобиля"
        );
        require(bytes(details.city).length > 0 && bytes(details.city).length <= 120, unicode"Укажите город");
        require(
            bytes(details.transmission).length > 0 && bytes(details.transmission).length <= 40,
            unicode"Укажите коробку передач"
        );
        require(
            bytes(details.fuel).length > 0 && bytes(details.fuel).length <= 40,
            unicode"Укажите тип топлива"
        );
        require(
            details.seats > 0 && details.seats <= 9,
            unicode"Количество мест должно быть от 1 до 9"
        );
        require(bytes(details.description).length <= 4000, unicode"Описание слишком длинное");
        require(
            details.photos.length <= 5,
            unicode"Можно добавить не больше пяти фотографий"
        );
        for (uint256 i = 0; i < details.photos.length; i++) {
            require(
                bytes(details.photos[i]).length > 0 && bytes(details.photos[i]).length <= 1000,
                unicode"Проверьте ссылку на фотографию"
            );
        }
        uint256 carId = nextCarId;
        listCar(model, pricePerDay, depositAmount);
        carDetails[carId] = details;
    }

    function getCarDetails(uint256 carId) external view returns (CarDetails memory) {
        return carDetails[carId];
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
