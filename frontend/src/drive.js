import { BrowserProvider, Contract, JsonRpcProvider, isAddress } from 'ethers'

export const registryAbi = [
  'function nextCarId() view returns (uint256)',
  'function getCar(uint256) view returns (tuple(uint256 id,address owner,string model,uint256 pricePerDay,uint256 depositAmount,bool isActive))',
  'function cars(uint256) view returns (uint256 id,address owner,string model,uint256 pricePerDay,uint256 depositAmount,bool isActive)',
  'function listCar(string,uint256,uint256)',
]

export const escrowAbi = [
  'function registry() view returns (address)',
  'function nextRentalId() view returns (uint256)',
  'function carBusy(uint256) view returns (bool)',
  'function balances(address) view returns (uint256)',
  'function rentals(uint256) view returns (uint256 carId,address owner,address renter,uint256 daysCount,uint256 payment,uint256 deposit,uint8 status)',
  'function bookCar(uint256,uint256) payable returns (uint256)',
  'function confirmHandover(uint256)',
  'function requestReturn(uint256)',
  'function confirmReturn(uint256)',
  'function withdraw()',
]

export const sameAddress = (a, b) => Boolean(a && b && a.toLowerCase() === b.toLowerCase())

export function errorMessage(error) {
  if (error.code === 4001 || error.code === 'ACTION_REJECTED') return 'Транзакция отменена в кошельке.'
  return error.reason || error.shortMessage || error.message || 'Не удалось выполнить операцию.'
}

export function createClient(config) {
  if (!isAddress(config.registry) || !isAddress(config.escrow)) {
    throw new Error('Сначала разверните контракты и выполните npm run configure в папке frontend.')
  }
  const provider = new JsonRpcProvider(config.rpcUrl, undefined, { cacheTimeout: -1 })
  return {
    config,
    provider,
    registry: new Contract(config.registry, registryAbi, provider),
    escrow: new Contract(config.escrow, escrowAbi, provider),
  }
}

export async function loadSnapshot(client, account) {
  const { config, provider, registry, escrow } = client
  const network = await provider.getNetwork()
  if (network.chainId !== BigInt(config.chainId)) throw new Error('RPC подключён к другой сети.')
  const codes = await Promise.all([provider.getCode(config.registry), provider.getCode(config.escrow)])
  if (codes.some(code => code === '0x')) throw new Error('Контракты не найдены. После перезапуска Anvil повторите развёртывание и npm run configure.')
  if (!sameAddress(await escrow.registry(), config.registry)) throw new Error('RentalEscrow связан с другим реестром автомобилей.')
  const [carCount, rentalCount, balance] = await Promise.all([
    registry.nextCarId(), escrow.nextRentalId(), account ? escrow.balances(account) : 0n,
  ])
  const cars = []
  for (let id = 0n; id < carCount; id++) {
    const [car, busy] = await Promise.all([registry.cars(id), escrow.carBusy(id)])
    if (car.isActive) cars.push({ id, owner: car.owner, model: car.model, price: car.pricePerDay, deposit: car.depositAmount, busy })
  }
  const rentals = []
  for (let id = 0n; id < rentalCount; id++) {
    const rental = await escrow.rentals(id)
    if (sameAddress(rental.owner, account) || sameAddress(rental.renter, account)) {
      rentals.push({ id, carId: rental.carId, owner: rental.owner, renter: rental.renter, days: rental.daysCount, payment: rental.payment, deposit: rental.deposit, status: Number(rental.status) })
    }
  }
  return { cars, rentals, balance }
}

export async function getWriter(client, ethereum, account) {
  if (!ethereum || !account) throw new Error('Подключите MetaMask.')
  const chainId = await ethereum.request({ method: 'eth_chainId' })
  if (BigInt(chainId) !== BigInt(client.config.chainId)) throw new Error('Переключите кошелёк на сеть проекта.')
  const accounts = await ethereum.request({ method: 'eth_accounts' })
  if (!sameAddress(accounts[0], account)) throw new Error('Аккаунт изменился. Повторите действие с текущим аккаунтом.')
  const signer = await new BrowserProvider(ethereum).getSigner(account)
  return { registry: client.registry.connect(signer), escrow: client.escrow.connect(signer) }
}

export function bookingValue(car, days) {
  if (!/^[1-9]\d*$/.test(String(days))) throw new Error('Укажите целое положительное число дней.')
  return car.price * BigInt(days) + car.deposit
}