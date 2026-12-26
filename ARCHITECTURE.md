# Архитектура TrustDrive

## Компоненты

```mermaid
flowchart LR
    U[Пользователь] --> C[Веб-клиент React]
    C -- подпись транзакций --> W[MetaMask]
    W --> N[(Anvil)]
    C -- чтение --> N
    C -- загрузка и показ фото --> S[Сервер фотографий]
    S --> D[(frontend/uploads)]
    N --- K[Смарт-контракты]
```

Деньги, статусы, акты и споры хранятся в контрактах. Файлы фотографий лежат на локальном сервере, а в контракт записываются только ссылки. Этот сервер централизован.

## Контракты

```mermaid
classDiagram
    class CarRegistry {
        +listCarWithDetails()
        +deactivateCar()
        +getCar()
        +getCarDetails()
    }
    class RentalEscrow {
        +bookCar()
        +confirmHandover()
        +confirmReceipt()
        +requestReturn()
        +confirmReturn()
        +openDisputeWithEvidence()
        +markCarReturned()
        +withdraw()
    }
    class VehicleCondition {
        +recordCondition()
        +confirmCondition()
        +isConfirmed()
        +getReport()
    }
    class DisputeResolver {
        +submitResponseWithEvidence()
        +previewDecision()
        +resolveDisputeWithAmounts()
        +getDisputePage()
    }
    class DisputeView {
        +getDisputeCard()
    }
    RentalEscrow --> CarRegistry : цена, залог, владелец
    RentalEscrow --> VehicleCondition : проверка актов
    VehicleCondition --> RentalEscrow : участники и статус
    RentalEscrow --> DisputeResolver : регистрация спора
    DisputeResolver --> RentalEscrow : выплата по решению
    DisputeView --> RentalEscrow : чтение
    DisputeView --> CarRegistry : чтение
    DisputeView --> DisputeResolver : чтение
    DisputeView --> VehicleCondition : чтение
```

На схеме показаны основные методы.

## Сущности

```mermaid
erDiagram
    CAR ||--|| CAR_DETAILS : "описывается"
    CAR ||--o{ RENTAL : "сдаётся"
    RENTAL ||--o{ REPORT : "акты передачи и возврата"
    RENTAL ||--o| DISPUTE : "спор"
    DISPUTE ||--|| DISPUTE_INFO : "сведения"
    DISPUTE_INFO ||--o{ EVIDENCE : "доказательства"
    CAR {
        uint256 id
        address owner
        uint256 pricePerDay
        uint256 depositAmount
        bool isActive
    }
    CAR_DETAILS {
        string brand
        uint16 year
        string city
        string photos
    }
    RENTAL {
        uint256 carId
        address owner
        address renter
        uint256 payment
        uint256 deposit
        Status status
    }
    REPORT {
        uint256 mileage
        uint8 fuel
        string damages
        address submittedBy
    }
    DISPUTE {
        address openedBy
        uint256 responseDeadline
        string decision
        bool resolved
    }
    DISPUTE_INFO {
        Category category
        address decidedBy
    }
    EVIDENCE {
        string uri
        string description
    }
```

## Статусы аренды

```mermaid
stateDiagram-v2
    [*] --> Booked : bookCar
    Booked --> AwaitingReceipt : confirmHandover
    Booked --> Cancelled : cancelBooking, rejectBooking, claimHandoverTimeout
    AwaitingReceipt --> Cancelled : claimHandoverTimeout (любая сторона)
    AwaitingReceipt --> Active : confirmReceipt
    Active --> ReturnRequested : requestReturn
    Active --> Completed : forceOverdueReturn
    ReturnRequested --> Completed : confirmReturn, claimReturnTimeout
    Active --> Disputed : openDisputeWithDetails, openDisputeWithEvidence
    ReturnRequested --> Disputed : openDisputeWithDetails, openDisputeWithEvidence
    Disputed --> Completed : решение арбитра
    Cancelled --> [*]
    Completed --> [*]
```

## Обычная аренда

```mermaid
sequenceDiagram
    actor O as Владелец
    actor R as Арендатор
    participant E as RentalEscrow
    participant V as VehicleCondition
    R->>E: bookCar (оплата + залог)
    O->>V: recordCondition (передача)
    R->>V: confirmCondition
    O->>E: confirmHandover
    R->>E: confirmReceipt
    E->>V: isConfirmed
    R->>E: requestReturn
    O->>V: recordCondition (возврат)
    R->>V: confirmCondition
    O->>E: confirmReturn
    E->>V: isConfirmed
    O->>E: withdraw (оплата)
    R->>E: withdraw (залог)
```

Акт может составить любая сторона, подтверждает другая.

## Спор

```mermaid
sequenceDiagram
    actor I as Инициатор
    actor P as Вторая сторона
    actor A as Арбитр
    participant E as RentalEscrow
    participant D as DisputeResolver
    I->>E: openDisputeWithEvidence
    E->>D: registerDisputeWithEvidence
    P->>D: submitResponseWithEvidence (до 24 часов)
    A->>D: previewDecision
    A->>D: resolveDisputeWithAmounts
    D->>E: settleDispute
    I->>E: withdraw
    P->>E: withdraw
```

Основной арбитр решает спор после ответа или истечения срока ответа. Резервный может это сделать через 48 часов после срока ответа. Участник аренды не может решать свой спор.

Выплаты: арендатор получает возврат оплаты и залог минус компенсацию, владелец получает оставшуюся оплату и компенсацию.

## Клиент

```mermaid
flowchart TD
    App --> Catalog[CatalogFilters и карточки машин]
    App --> Listing[ListingForm]
    App --> Rental[RentalCard]
    App --> Arbiter[ArbiterPanel]
    Rental --> Cond[ConditionReport]
    Rental --> Forms[DisputeForms]
    Arbiter --> Decision[DecisionForm]
    App --> Card[DisputeCardDialog]
    Listing --> Photo[PhotoPicker]
    Cond --> Photo
    Forms --> Photo
    App --> Drive[drive.js]
    Drive --> Chain[(Контракты)]
    Photo --> Server[server/uploads.mjs]
```
