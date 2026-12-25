import { BrowserProvider, Contract, JsonRpcProvider, isAddress } from 'ethers'
import { photoUrl } from './carDetails.js'

export const registryAbi = [
  'function nextCarId() view returns (uint256)',
  'function getCar(uint256) view returns (tuple(uint256 id,address owner,string model,uint256 pricePerDay,uint256 depositAmount,bool isActive))',
  'function cars(uint256) view returns (uint256 id,address owner,string model,uint256 pricePerDay,uint256 depositAmount,bool isActive)',
  'function listCar(string,uint256,uint256)',
  'function listCarWithDetails(string,uint256,uint256,(string brand,uint16 year,string plate,string city,string transmission,string fuel,uint8 seats,string description,string[] photos))',
  'function getCarDetails(uint256) view returns (tuple(string brand,uint16 year,string plate,string city,string transmission,string fuel,uint8 seats,string description,string[] photos))',
  'function deactivateCar(uint256)',
]

export const escrowAbi = [
  'function registry() view returns (address)',
  'function nextRentalId() view returns (uint256)',
  'function carBusy(uint256) view returns (bool)',
  'function balances(address) view returns (uint256)',
  'function rentals(uint256) view returns (uint256 carId,address owner,address renter,uint256 daysCount,uint256 payment,uint256 deposit,uint8 status)',
  'function returnRequestedAt(uint256) view returns (uint256)',
  'function bookedAt(uint256) view returns (uint256)',
  'function handoverDeadline(uint256) view returns (uint256)',
  'function startedAt(uint256) view returns (uint256)',
  'function expectedReturnAt(uint256) view returns (uint256)',
  'function bookCar(uint256,uint256) payable returns (uint256)',
  'function cancelBooking(uint256)',
  'function rejectBooking(uint256)',
  'function claimHandoverTimeout(uint256)',
  'function confirmHandover(uint256)',
  'function confirmReceipt(uint256)',
  'function requestReturn(uint256)',
  'function claimReturnTimeout(uint256)',
  'function confirmReturn(uint256)',
  'function forceOverdueReturn(uint256)',
  'function openDispute(uint256)',
  'function openDisputeWithDetails(uint256,(string description,string evidenceURI,uint256 requestedRefund,uint256 requestedCompensation))',
  'function resolveDispute(uint256,uint256)',
  'function withdraw()',
]

export const disputeResolverAbi = [
  'function escrow() view returns (address)',
  'function arbiter() view returns (address)',
  'function backupArbiter() view returns (address)',
  'function REVIEW_PERIOD() view returns (uint256)',
  'function resolveDispute(uint256,uint256)',
  'function resolveDisputeWithAmounts(uint256,uint256,uint256,string)',
  'function submitResponse(uint256,string,string)',
  'function getDispute(uint256) view returns (tuple(address openedBy,uint256 responseDeadline,tuple(string description,string evidenceURI,uint256 requestedRefund,uint256 requestedCompensation) claim,string response,string responseEvidenceURI,bool responded,bool resolved,string decision,uint256 paymentRefund,uint256 ownerCompensation,uint256 resolvedAt))',
]

export const sameAddress = (a, b) => Boolean(a && b && a.toLowerCase() === b.toLowerCase())

export function errorMessage(error) {
  if (error.code === 4001 || error.code === 'ACTION_REJECTED') return 'Транзакция отменена в кошельке.'
  if (error.code === 'INSUFFICIENT_FUNDS') return 'Недостаточно средств для оплаты и комиссии.'
  return 'Не удалось выполнить операцию. Обновите страницу и попробуйте снова.'
}

export function createClient(config) {
  if (!isAddress(config.registry) || !isAddress(config.escrow)) throw new Error()
  const provider = new JsonRpcProvider(config.rpcUrl, undefined, { cacheTimeout: -1 })
  const disputeResolver = isAddress(config.disputeResolver || '')
      ? new Contract(config.disputeResolver, disputeResolverAbi, provider)
      : null
  return {
    config,
    provider,
    registry: new Contract(config.registry, registryAbi, provider),
    escrow: new Contract(config.escrow, escrowAbi, provider),
    disputeResolver,
  }
}

export async function loadSnapshot(client, account) {
  const { config, provider, registry, escrow } = client
  const network = await provider.getNetwork()
  if (network.chainId !== BigInt(config.chainId)) throw new Error()
  const codes = await Promise.all([provider.getCode(config.registry), provider.getCode(config.escrow)])
  if (codes.some(code => code === '0x')) throw new Error()
  if (!sameAddress(await escrow.registry(), config.registry)) throw new Error()

  const latest = await provider.getBlock('latest')
  if (!latest) throw new Error()
  const chainTimestamp = BigInt(latest.timestamp)

  let arbiterAddr = null
  let backupAddr = null
  let reviewPeriod = 0n
  if (client.disputeResolver) {
    if (!sameAddress(await client.disputeResolver.escrow(), config.escrow)) throw new Error()
    const roles = await Promise.all([
      client.disputeResolver.arbiter(),
      client.disputeResolver.backupArbiter(),
      client.disputeResolver.REVIEW_PERIOD(),
    ])
    arbiterAddr = roles[0]
    backupAddr = roles[1]
    reviewPeriod = roles[2]
  }
  const isArbiter = Boolean(account && arbiterAddr && sameAddress(account, arbiterAddr))
  const isBackupArbiter = Boolean(account && backupAddr && backupAddr !== '0x0000000000000000000000000000000000000000' && sameAddress(account, backupAddr))

  const [carCount, rentalCount, balance] = await Promise.all([
    registry.nextCarId(),
    escrow.nextRentalId(),
    account ? escrow.balances(account) : 0n,
  ])

  const cars = []
  let supportsDetails = true
  try {
    await registry.getCarDetails(0)
  } catch (error) {
    if (error.code === 'CALL_EXCEPTION' && (!error.data || error.data === '0x')) supportsDetails = false
    else throw error
  }
  for (let id = 0n; id < carCount; id++) {
    const [car, busy] = await Promise.all([registry.cars(id), escrow.carBusy(id)])
    if (car.isActive) {
      const details = supportsDetails ? await registry.getCarDetails(id) : null
      cars.push({
        id,
        owner: car.owner,
        model: car.model,
        price: car.pricePerDay,
        deposit: car.depositAmount,
        busy,
        brand: details?.brand || '',
        year: Number(details?.year || 0),
        plate: details?.plate || '',
        city: details?.city || '',
        transmission: details?.transmission || '',
        fuel: details?.fuel || '',
        seats: Number(details?.seats || 0),
        description: details?.description || '',
        photos: details ? Array.from(details.photos).map(photoUrl).filter(Boolean) : [],
      })
    }
  }

  const rentals = []
  const disputes = []
  for (let id = 0n; id < rentalCount; id++) {
    const [rental, booked, handover, started, expected] = await Promise.all([
      escrow.rentals(id),
      escrow.bookedAt(id),
      escrow.handoverDeadline(id),
      escrow.startedAt(id),
      escrow.expectedReturnAt(id),
    ])
    const returnRequestedAt = await escrow.returnRequestedAt(id)
    const isParty = sameAddress(rental.owner, account) || sameAddress(rental.renter, account)

    let dispute = null
    if (client.disputeResolver && (Number(rental.status) === 6 || (Number(rental.status) === 4 && isParty))) {
      const raw = await client.disputeResolver.getDispute(id)
      if (Number(rental.status) === 6 || raw.openedBy !== '0x0000000000000000000000000000000000000000') {
        dispute = {
          openedBy: raw.openedBy,
          responseDeadline: raw.responseDeadline,
          claim: {
            description: raw.claim.description,
            evidenceURI: raw.claim.evidenceURI,
            requestedRefund: raw.claim.requestedRefund,
            requestedCompensation: raw.claim.requestedCompensation,
          },
          response: raw.response,
          responseEvidenceURI: raw.responseEvidenceURI,
          responded: raw.responded,
          resolved: raw.resolved,
          decision: raw.decision,
          paymentRefund: raw.paymentRefund,
          ownerCompensation: raw.ownerCompensation,
          resolvedAt: raw.resolvedAt,
        }
      }
    }

    if (isParty) {
      rentals.push({
        id,
        carId: rental.carId,
        owner: rental.owner,
        renter: rental.renter,
        days: rental.daysCount,
        payment: rental.payment,
        deposit: rental.deposit,
        status: Number(rental.status),
        bookedAt: booked,
        handoverDeadline: handover,
        startedAt: started,
        expectedReturnAt: expected,
        returnRequestedAt,
        dispute,
      })
    }
    if (Number(rental.status) === 6 && (isArbiter || isBackupArbiter)) {
      disputes.push({
        id,
        carId: rental.carId,
        owner: rental.owner,
        renter: rental.renter,
        payment: rental.payment,
        deposit: rental.deposit,
        startedAt: started,
        expectedReturnAt: expected,
        returnRequestedAt,
        dispute,
      })
    }
  }

  return {
    cars,
    rentals,
    balance,
    disputes,
    supportsDetails,
    chainTimestamp,
    isArbiter,
    isBackupArbiter,
    reviewPeriod,
    arbiterAddr,
    backupAddr,
  }
}

export async function getWriter(client, ethereum, account) {
  if (!ethereum || !account) throw new Error('Подключите MetaMask.')
  const chainId = await ethereum.request({ method: 'eth_chainId' })
  if (BigInt(chainId) !== BigInt(client.config.chainId)) throw new Error('Переключите кошелёк на сеть проекта.')
  const accounts = await ethereum.request({ method: 'eth_accounts' })
  if (!sameAddress(accounts[0], account)) throw new Error('Аккаунт изменился. Повторите действие с текущим аккаунтом.')
  const signer = await new BrowserProvider(ethereum, undefined, { cacheTimeout: -1 }).getSigner(account)
  const writer = {
    registry: client.registry.connect(signer),
    escrow: client.escrow.connect(signer),
  }
  if (client.disputeResolver) writer.disputeResolver = client.disputeResolver.connect(signer)
  return writer
}

export function bookingValue(car, days) {
  if (!/^[1-9]\d*$/.test(String(days))) throw new Error('Укажите целое положительное число дней.')
  return car.price * BigInt(days) + car.deposit
}

export function timeoutDeadline(returnRequestedAt) {
  return BigInt(returnRequestedAt) + 24n * 60n * 60n
}
