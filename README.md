# TrustDrive

Учебный сервис аренды автомобилей на Solidity и Foundry. Веб-интерфейс пока отсутствует.

## Запуск в VS Code на Windows

1. Установите Git, VS Code и Python 3.
2. Откройте эту папку через File → Open Folder.
3. Выберите Terminal → New Terminal, затем профиль Git Bash.
4. Установите Foundry:

```bash
curl -L https://foundry.paradigm.xyz | bash
source ~/.bashrc
foundryup
forge --version
```

Если команда не найдена, откройте новый терминал Git Bash.
Официальная инструкция: https://getfoundry.sh/introduction/installation/

5. Выполните из корня проекта:

```bash
forge fmt --check
forge build
forge test -vvv
forge coverage --report lcov
python tools/check_coverage.py lcov.info
```

В этой папке forge-std уже присутствует. При отдельном клонировании исходного репозитория используйте `git clone --recurse-submodules https://github.com/Ilyukhas/TrustDrive.git`.

## Локальное развёртывание

В первом терминале:

```bash
anvil
```

Оставьте его работающим. Во втором Git Bash:

```bash
forge script script/Deploy.s.sol:Deploy --rpc-url http://127.0.0.1:8545 --unlocked --sender 0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266 --broadcast
```

Используется первый разблокированный аккаунт стандартного Anvil. Адреса контрактов записываются в `broadcast/Deploy.s.sol/31337/run-latest.json`. После перезапуска Anvil без сохранения состояния повторите развёртывание.

## Бизнес-логика

`CarRegistry.listCar` публикует автомобиль, цену за день и залог в wei.
`RentalEscrow.bookCar(carId, daysCount)` принимает ровно стоимость дней плюс залог. Первый идентификатор аренды — 0.
Владелец вызывает `confirmHandover(rentalId)`, арендатор — `requestReturn(rentalId)`, владелец — `confirmReturn(rentalId)`.
После этого обе стороны отдельно вызывают `withdraw()` со своих адресов: владелец получает оплату, арендатор — залог.

Статусы: `None → Booked → Active → ReturnRequested → Completed`.

На одну машину разрешена одна незавершённая аренда. Цена и залог фиксируются при бронировании. До подтверждения возврата средства находятся в эскроу. При неуспешном выводе право на выплату сохраняется.

Этап не включает отмену, таймаут, споры, календарь бронирований и управление физическим замком. Без подтверждения владельца средства остаются заблокированными. Используйте только локальную тестовую сеть.

## Файлы

- `src/CarRegistry.sol` — реестр машин.
- `src/RentalEscrow.sol` — бронирование, статусы и выплаты.
- `script/Deploy.s.sol` — развёртывание двух контрактов.
- `test/` — полный цикл, запреты, выплаты и fuzz-тест.
- `tools/check_coverage.py` — порог 75% для строк, функций и ветвей исходных контрактов.
- `.github/workflows/test.yml` — форматирование, сборка, тесты и покрытие.

## Перенос в командный репозиторий

История исходного репозитория сохранена. Содержимое `out`, `cache`, `broadcast` и отчёт покрытия исключены из Git. Библиотека `lib/forge-std` подключена как submodule.

В собственном коде проекта комментариев нет. Внешняя библиотека forge-std сохранена без изменений.
