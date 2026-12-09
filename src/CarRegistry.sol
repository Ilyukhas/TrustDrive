// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

contract CarRegistry {
    
    struct Car {
        uint256 id;
        address owner;
        string model;
        uint256 pricePerDay;   // цена в wei
        uint256 depositAmount; // залог в wei
        bool isActive;
    }

    uint256 public nextCarId;
    mapping(uint256 => Car) public cars;

    event CarListed(uint256 indexed carId, address indexed owner, string model, uint256 pricePerDay);

    function listCar(string memory _model, uint256 _pricePerDay, uint256 _depositAmount) public {
        require(_pricePerDay > 0, "Price must be > 0");
        require(_depositAmount > 0, "Deposit must be > 0");

        cars[nextCarId] = Car({
            id: nextCarId,
            owner: msg.sender, // тот кто вызвал функцию, становится владельцем
            model: _model,
            pricePerDay: _pricePerDay,
            depositAmount: _depositAmount,
            isActive: true
        });

        emit CarListed(nextCarId, msg.sender, _model, _pricePerDay);
        nextCarId++;
    }

    function getCar(uint256 _carId) public view returns (Car memory) {
        require(cars[_carId].isActive, "Car not found or inactive");
        return cars[_carId];
    }
}